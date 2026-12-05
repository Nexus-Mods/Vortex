import * as path from "path";
import { pathToFileURL } from "url";

import type * as nexusApi from "@nexusmods/nexus-api";
import type { IRevision } from "@nexusmods/nexus-api";
import {
  getErrorMessageOrDefault,
  unknownToError,
  VortexGameId,
  VortexProfileId,
} from "@vortex/shared";
import Bluebird from "bluebird";
import * as _ from "lodash";
import memoize from "memoize-one";
import * as React from "react";
import type * as Redux from "redux";
import { generate as shortid } from "shortid";

import * as actions from "../../actions";
import { installIconSet } from "../../controls/Icon";
import OptionsFilter from "../../controls/table/OptionsFilter";
import { log } from "../../logging";
import trackingReducer from "../../reducers/collectionInstallTracking";
import type { IDialogResult } from "../../types/IDialog";
import type { IExtensionApi, IExtensionContext } from "../../types/IExtensionContext";
import type { INotification } from "../../types/INotification";
import type { IState } from "../../types/IState";
import type { ITableAttribute } from "../../types/ITableAttribute";
import { nxmCollectionOutline } from "../../ui/icon-paths";
import { ProcessCanceled, UserCanceled } from "../../util/CustomErrors";
import Debouncer from "../../util/Debouncer";
import getVortexPath from "../../util/getVortexPath";
import type { TFunction } from "../../util/i18n";
import makeReactive from "../../util/makeReactive";
import * as selectors from "../../util/selectors";
import { getSafe } from "../../util/storeHelper";
import { batchDispatch, toPromise } from "../../util/util";
import type { IDownload } from "../download_management/types/IDownload";
import { isTierZeroManagedGame } from "../gamemode_management/tiered/tierZero";
import { getGame } from "../gamemode_management/util/getGame";
import type { IMod, IModRule } from "../mod_management/types/IMod";
import { findDownloadByRef } from "../mod_management/util/dependencies";
import { findModByRef } from "../mod_management/util/findModByRef";
import renderModName from "../mod_management/util/modName";
import testModReference, {
  isDependencyRule,
  isRequiredRule,
} from "../mod_management/util/testModReference";
import { convertGameIdReverse } from "../nexus_integration/util/convertGameId";
import type { IProfile } from "../profile_management/types/IProfile";
import { clearPendingVote, updateSuccessRate } from "./actions/persistent";
import {
  addCollectionAction,
  addCollectionCondition,
  alreadyIncluded,
  initFromProfile,
  removeCollectionAction,
  removeCollectionCondition,
} from "./collectionCreate";
import {
  DELAY_FIRST_VOTE_REQUEST,
  INSTALLING_NOTIFICATION_ID,
  MOD_TYPE,
  TIME_BEFORE_VOTE,
} from "./constants";
import { onCollectionUpdate } from "./eventHandlers";
import initIniTweaks from "./initweaks";
import { makeInstall } from "./makeInstall";
import { applyCollectionRulesForMod } from "./postprocessCollection";
import persistentReducer from "./reducers/persistent";
import sessionReducer from "./reducers/session";
import settingsReducer from "./reducers/settings";
import { testSupported } from "./testSupported";
import initTools from "./tools";
import type { CollectionPauseTrigger } from "./types/CollectionPauseTrigger";
import type { ICollection } from "./types/ICollection";
import type { IExtendedInterfaceProps } from "./types/IExtendedInterfaceProps";
import { applyCollectionRules } from "./util/apply_collection_rules/applyCollectionRules";
import { waitForPendingPatches } from "./util/binaryPatching";
import { cloneCollection } from "./util/cloneCollection";
import { collectionsByMod } from "./util/collectionsByMod";
import { createCollection } from "./util/createCollection";
import { genDefaultsAction } from "./util/defaults";
import { addExtension } from "./util/extension";
import InstallDriver from "./util/InstallDriver";
import { canLinkProfile, findLinkedCollection, linkProfileToCollection } from "./util/profileLink";
import { removeCollectionDownloads } from "./util/removeCollectionDownloads";
import { makeCollectionModsResolver } from "./util/resolveCollectionMods/resolveCollectionMods";
import { getActiveInstallSession } from "./util/selectors";
import { makeCollectionId } from "./util/transformCollection";
import { bbProm, getUnfulfilledNotificationId } from "./util/util";
import AddModsDialog from "./views/AddModsDialog";
import CollectionsMainPage from "./views/CollectionList";
import CollectionAttributeRenderer from "./views/CollectionModsPageAttributeRenderer";
import type { IPathTools } from "./views/CollectionPageEdit/FileOverrides";
import HealthDownvoteDialog from "./views/CollectionPageView/HealthDownvoteDialog";
import {
  InstallChangelogDialog,
  InstallFinishDialog,
  InstallStartDialog,
} from "./views/InstallDialog";

function isEditableCollection(state: IState, modIds: string[]): boolean {
  const gameMode = selectors.activeGameId(state);
  const mod = state.persistent.mods[gameMode][modIds[0]];
  if (mod === undefined) {
    return false;
  }
  return getSafe(mod.attributes, ["editable"], false);
}

function profileCollectionExists(api: IExtensionApi, profileId: string) {
  const state: IState = api.store.getState();
  const gameMode = selectors.activeGameId(state);
  return (
    findLinkedCollection(selectors.modsForGame(state, gameMode), VortexProfileId(profileId)) !==
    undefined
  );
}

function onlyLocalRules(rule: IModRule) {
  return (
    isDependencyRule(rule) &&
    rule.reference.fileExpression === undefined &&
    rule.reference.fileMD5 === undefined &&
    rule.reference.logicalFileName === undefined &&
    rule.reference.repo === undefined
  );
}

const modsBeingRemoved = new Set<string>();

function makeModKey(gameId: string, modId: string): string {
  return `${gameId}_${modId}`;
}

function makeWillRemoveMods(api: IExtensionApi) {
  return (gameId: string, modIds: string[]) => {
    const state = api.getState();
    const mods = state.persistent.mods[gameId];
    const collections = Object.values(mods).filter((mod) => mod.type === MOD_TYPE);
    collections.forEach((coll) => api.dismissNotification(getUnfulfilledNotificationId(coll.id)));
    modIds.forEach((modId) => modsBeingRemoved.add(makeModKey(gameId, modId)));
    return Promise.resolve();
  };
}

function makeDidRemoveMods() {
  return (gameId: string, modIds: string[]) => {
    modIds.forEach((modId) => modsBeingRemoved.delete(makeModKey(gameId, modId)));
    return Promise.resolve();
  };
}

function makeOnUnfulfilledRules(api: IExtensionApi) {
  const reported = new Set<string>();

  return (profileId: string, modId: string, rules: IModRule[]): Bluebird<boolean> => {
    const state: IState = api.store.getState();

    const profile = selectors.profileById(state, profileId);
    const gameId = profile.gameId;
    if (gameId !== selectors.activeGameId(state)) {
      return Bluebird.resolve(false);
    }

    if (modsBeingRemoved.has(makeModKey(gameId, modId))) {
      return Bluebird.resolve(false);
    }

    const collection: IMod = getSafe(state.persistent.mods, [gameId, modId], undefined);

    if (
      collection !== undefined &&
      !reported.has(modId) &&
      state.persistent.mods[gameId][modId].type === MOD_TYPE &&
      !collection.attributes?.editable
    ) {
      const collectionProfile = Object.keys(state.persistent.profiles).find(
        (iter) => makeCollectionId(iter) === modId,
      );

      const notiActions = [
        {
          title: "Disable",
          action: (dismiss) => {
            dismiss();
            if (profile !== undefined) {
              api.store.dispatch(actions.setModEnabled(profile.id, modId, false));
            }
          },
        },
      ];

      if (collectionProfile !== undefined) {
        // with local collections that we sync with a profile, we wouldn't be able to
        // installing the missing dependencies because the dependencies are referenced via
        // their local id.
        notiActions.unshift({
          title: "Update",
          action: (dismiss) => {
            initFromProfile(api, collectionProfile)
              .then(dismiss)
              .catch((err: unknown) =>
                api.showErrorNotification("Failed to update collection", unknownToError(err)),
              );
          },
        });
      } else if (profile !== undefined) {
        notiActions.unshift({
          title: "Resume",
          action: (dismiss) => {
            driver.start(profile, collection);
            dismiss();
          },
        });
      }

      reported.add(modId);

      api.sendNotification({
        id: getUnfulfilledNotificationId(collection.id),
        type: "info",
        title: "Collection incomplete",
        message: renderModName(collection),
        actions: notiActions,
      });
      return Bluebird.resolve(true);
    } else {
      return Bluebird.resolve(false);
    }
  };
}

let driver: InstallDriver;

async function cloneInstalledCollection(api: IExtensionApi, collectionId: string): Promise<string> {
  const state = api.getState();
  const gameMode = selectors.activeGameId(state);
  const mods = state.persistent.mods[gameMode];

  const result: IDialogResult = await api.showDialog(
    "question",
    'Clone collection "{{collectionName}}"?',
    {
      text:
        "Cloning a collection means you can make edits to the collection in the workshop " +
        "and share your changes with the community.\n" +
        "If this collection is your own, your uploads will be revisions of that existing " +
        "collection, otherwise you will create a new collection associated with your own " +
        "account.",
      parameters: {
        collectionName: renderModName(mods[collectionId]),
      },
    },
    [{ label: "Cancel" }, { label: "Clone" }],
  );

  if (result.action === "Clone") {
    await updateMeta(api, collectionId);
    const id = makeCollectionId(shortid());
    return cloneCollection(api, gameMode, id, collectionId);
  } else {
    return Promise.resolve(undefined);
  }
}

async function createNewCollection(api: IExtensionApi, profile: IProfile, name: string) {
  const id = makeCollectionId(shortid());
  await createCollection(api, VortexGameId(profile.gameId), id, name, []);

  const state = api.store.getState();
  const game = selectors.gameById(state, profile.gameId);
  const userInfo = state.persistent["nexus"]?.userInfo;
  if (userInfo?.userId) {
    api.events.emit("analytics-track-mixpanel-event", {
      eventName: "collection_drafted",
      properties: {
        collection_name: name,
        game_name: game.name,
        creation_method: "empty",
      },
    });
  }

  api.sendNotification({
    type: "success",
    id: "collection-created",
    title: "Collection created",
    message: name,
    actions: [
      {
        title: "Edit",
        action: (dismiss) => {
          api.events.emit("edit-collection", id);
          dismiss();
        },
      },
    ],
  });
}

async function installCollection(api: IExtensionApi, revision: IRevision) {
  return api
    .showDialog(
      "question",
      "Collection not installed",
      {
        text:
          "You can only edit collections that are fully installed in this " +
          "setup. Please ensure you install the collection with all " +
          "optional items, then clone the collection into the Workshop.",
      },
      [{ label: "Cancel" }, { label: "Install" }],
    )
    .then((result) => {
      if (result.action === "Install") {
        const gameId = revision.collection.game.domainName;
        // Populate modInfo.nexus.ids so the persisted download is recognised
        // as a collection by `nexusIdsFromDownloadId`. Without it,
        // CollectionsDownloadCompletedEvent never fires for collections
        // installed via this code path.
        api.events.emit(
          "start-download",
          [
            `nxm://${gameId}/collections/${revision.collection.slug}/revisions/${revision.revisionNumber}`,
          ],
          {
            game: gameId,
            source: "nexus",
            name: revision.collection.name,
            nexus: {
              ids: {
                gameId,
                collectionId: revision.collection.id,
                revisionId: revision.id,
                collectionSlug: revision.collection.slug,
                revisionNumber: revision.revisionNumber,
              },
            },
          },
          undefined,
          (err) => {
            if (err !== null && !(err instanceof UserCanceled)) {
              api.showErrorNotification("Failed to download collection", unknownToError(err));
            }
          },
          undefined,
          { allowInstall: "force" },
        );
      }
    });
}

async function pauseCollection(
  api: IExtensionApi,
  gameId: string,
  modId: string,
  silent?: boolean,
  trigger?: CollectionPauseTrigger,
) {
  const state = api.getState();
  const mods = state.persistent.mods[gameId];
  const downloads = state.persistent.downloads.files;

  const collection = mods[modId];
  if (collection === undefined) {
    return;
  }

  // Log here, the single chokepoint, so every pause path (UI button, logout, game
  // switch, removal) is recorded; trigger says which one.
  log("info", "pause collection", { gameId, modId, trigger });

  (collection?.rules ?? []).forEach((rule) => {
    const dlId = findDownloadByRef(rule.reference, downloads);
    // Only pause downloads still in progress (matches the active-download check in
    // IPCDownloadAdapter.hydrateFromState). A collection paused mid-install has many members already
    // fully downloaded; pausing those is needless and makes the download manager throw "is not
    // paused: status is ...".
    if (dlId !== undefined && ["init", "started"].includes(downloads[dlId]?.state)) {
      api.events.emit("pause-download", dlId);
    }
  });
  await api.emitAndAwait("cancel-dependency-install", modId);

  // Only "remove" (deleting the collection via the overview UI) abandons the install
  // as a terminal cancel. Everything else - user pause, logout, game switch, and the
  // free-user dialog's cancel button - is a resumable pause tracked as a paused event.
  if (trigger === "remove") {
    driver.cancel();
  } else {
    driver.pause(trigger ?? "user");
  }

  api.dismissNotification(INSTALLING_NOTIFICATION_ID + modId);
  if (silent !== true) {
    api.sendNotification({
      id: "collection-pausing",
      type: "success",
      title: "Collection pausing",
      message: "Already queued mod installations will still finish",
      displayMS: 3000,
    });
  }
}

async function removeCollection(
  api: IExtensionApi,
  gameId: string,
  modId: string,
  cancel: boolean,
) {
  const state = api.getState();
  const mods = state.persistent.mods[gameId];

  const t = api.translate;

  const collection = mods[modId];
  if (collection === undefined) {
    return;
  }

  const filter = (rule) =>
    isRequiredRule(rule) &&
    rule["ignored"] !== true &&
    findModByRef(rule.reference, mods) === undefined;

  const incomplete = (collection.rules ?? []).find(filter);

  const message: string =
    cancel && incomplete
      ? "Are you sure you want to cancel the installation?"
      : "Are you sure you want to remove the collection?";

  const confirmButtonText: string =
    cancel && incomplete ? "Cancel installation" : "Remove collection";

  const result = await api.showDialog(
    "question",
    message,
    {
      text:
        "This collection will be removed from Vortex and unlinked from any associated mods. " +
        "You can also choose to uninstall mods related to this collection and delete the " +
        "downloaded archives.\n" +
        "\nPlease note, some mods may be required by multiple collections.\n" +
        '\nAre you sure you want to remove "{{collectionName}}" from your collections?',
      parameters: {
        collectionName: renderModName(collection),
      },
      checkboxes: [
        { id: "delete_mods", text: t("Remove mods"), value: false },
        { id: "delete_archives", text: t("Delete mod archives"), value: false },
      ],
    },
    [{ label: "Close" }, { label: confirmButtonText }],
  );

  // apparently one can't cancel out of the cancellation...
  if (result.action === "Close") {
    return;
  }

  const deleteArchives = result.input.delete_archives;
  const deleteMods = result.input.delete_mods;

  const removalKey = makeModKey(gameId, modId);
  if (modsBeingRemoved.has(removalKey)) return;
  modsBeingRemoved.add(removalKey);

  let progress = 0;
  const notiId = shortid();
  const modName = renderModName(collection);
  const doProgress = (step: string, value: number) => {
    if (value <= progress) {
      return;
    }
    progress = value;
    api.sendNotification({
      id: notiId,
      type: "activity",
      title: "Removing {{name}}",
      message: step,
      progress,
      replace: {
        name: modName,
      },
    });
  };

  try {
    await pauseCollection(api, gameId, modId, true, "remove");
    doProgress("Removing downloads", 0);
    const downloads = api.getState().persistent.downloads.files;
    const reportBusy = (ids: string[]) => {
      api.sendNotification({
        type: "warning",
        title: "Collection archives are in use",
        message:
          "Close any application using these files, then try removing {{name}} again with the same " +
          "removal options.\n{{archives}}",
        replace: {
          name: modName,
          archives: ids.map((id) => downloads[id]?.localPath ?? id).join("\n"),
        },
      });
    };

    // either way, all running downloads are canceled. If selected, so are finished downloads
    const memberDownloads = new Set<string>();
    for (const rule of collection.rules ?? []) {
      const id = findDownloadByRef(rule.reference, downloads);
      if (id === undefined) continue;
      const download = downloads[id];
      if (download !== undefined && (deleteArchives || download.state !== "finished")) {
        memberDownloads.add(id);
      }
    }
    let completed = 0;
    const busyMembers = await removeCollectionDownloads(api, [...memberDownloads], {
      shouldRemove: (id) => {
        const download = api.getState().persistent.downloads.files[id];
        return download !== undefined && (deleteArchives || download.state !== "finished");
      },
      onProcessed: () =>
        doProgress("Removing downloads", 50 * (completed++ / memberDownloads.size)),
    });
    if (busyMembers.length > 0) {
      reportBusy(busyMembers);
      return;
    }

    if (collection.archiveId !== undefined && downloads[collection.archiveId] !== undefined) {
      const busy = await removeCollectionDownloads(api, [collection.archiveId]);
      if (busy.length > 0) {
        reportBusy(busy);
        return;
      }
    }

    doProgress("Removing mods", 50);
    // if selected, remove mods
    if (deleteMods) {
      const removeMods: string[] = (collection.rules ?? [])
        .map((rule) => findModByRef(rule.reference, mods))
        .filter((mod) => mod !== undefined)
        .map((mod) => mod.id);

      await toPromise((cb) =>
        api.events.emit("remove-mods", gameId, removeMods, cb, {
          silent: true,
          reason: "collection_uninstall",
          progressCB: (idx: number, length: number, name: string) => {
            // Progress will still be reported via activity notification
            doProgress(name, 50 + (50 * idx) / length);
          },
        }),
      );
    }

    {
      // finally remove the collection itself
      doProgress("Removing collection", 0.99);
      await toPromise((cb) =>
        api.events.emit("remove-mod", gameId, modId, cb, {
          silent: true,
          incomplete: true,
          reason: "collection_uninstall",
        }),
      );
    }
  } catch (err) {
    if (!(err instanceof UserCanceled)) {
      // possible reason for ProcessCanceled is that (un-)deployment may
      // not be possible atm, we definitively should report that
      api.showErrorNotification("Failed to remove mods", unknownToError(err), {
        message: modName,
        allowReport: !(err instanceof ProcessCanceled),
        warning: err instanceof ProcessCanceled,
      });
    }
  } finally {
    modsBeingRemoved.delete(removalKey);
    api.dismissNotification(notiId);
  }
}

function genAttributeExtractor(api: IExtensionApi) {
  // tslint:disable-next-line:no-shadowed-variable
  return (modInfo: any, modPath: string): Bluebird<{ [key: string]: any }> => {
    const collectionId = modInfo.download?.modInfo?.nexus?.ids?.collectionId;
    const revisionId = modInfo.download?.modInfo?.nexus?.ids?.revisionId;
    const collectionSlug = modInfo.download?.modInfo?.nexus?.ids?.collectionSlug;
    const revisionNumber = modInfo.download?.modInfo?.nexus?.ids?.revisionNumber;
    // the rule being installed names the tag for this collection's copy; the download may have been
    // fetched by another collection and carry its tag first
    const referenceTag = modInfo.modReference?.tag ?? modInfo.download?.modInfo?.referenceTag;

    const result: { [key: string]: any } = {
      collectionId,
      revisionId,
      collectionSlug,
      revisionNumber,
      referenceTag,
    };

    return Bluebird.resolve(result);
  };
}

interface IModTable {
  [modId: string]: IMod;
}

function collectionListEqual(lArgs: IModTable[], rArgs: IModTable[]): boolean {
  const lhs = lArgs[0];
  const rhs = rArgs[0];

  if (lhs === rhs) {
    return true;
  }

  const keys = Object.keys(lhs);

  if (!_.isEqual(keys, Object.keys(rhs))) {
    return false;
  }

  const ruleDiff = keys.find(
    (modId) => lhs[modId].state !== rhs[modId].state || lhs[modId].rules !== rhs[modId].rules,
  );

  return ruleDiff === undefined;
}

// kept for the session so each change of mods only retests the mods that changed
const resolveCollectionMembers = makeCollectionModsResolver();
/** The installed collections each mod belongs to, by mod id (see collectionsByMod). */
const collectionsMapFunc = memoize(
  (mods: { [modId: string]: IMod }) => collectionsByMod(mods, resolveCollectionMembers),
  collectionListEqual,
);

function generateCollectionOptions(mods: {
  [modId: string]: IMod;
}): Array<{ label: string; value: string }> {
  return Object.values(mods)
    .filter((mod) => mod.type === MOD_TYPE)
    .map((mod) => ({ label: renderModName(mod), value: mod.id }));
}

async function updateMeta(api: IExtensionApi, collectionId?: string) {
  const state = api.getState();
  const gameMode = selectors.activeGameId(state);
  const mods = state.persistent.mods[gameMode] ?? {};
  const collections = Object.keys(mods).filter(
    (modId) =>
      mods[modId].type === MOD_TYPE &&
      (collectionId != null ? mods[modId].id === collectionId : true),
  );

  const notiId = shortid();

  const progress = (name: string, idx: number) => {
    api.sendNotification({
      id: notiId,
      type: "activity",
      title: "Updating Collection Information",
      message: name,
      progress: (idx * 100) / collections.length,
    });
  };

  // tslint:disable-next-line:prefer-for-of
  for (let i = 0; i < collections.length; ++i) {
    const modId = collections[i];
    const { revisionId, collectionSlug, revisionNumber } = mods[modId].attributes ?? {};
    try {
      if (revisionId !== undefined || collectionSlug !== undefined) {
        progress(renderModName(mods[modId]), i);

        const info: nexusApi.IRevision = await driver.infoCache.getRevisionInfo(
          revisionId,
          collectionSlug,
          revisionNumber,
          "force",
        );
        if (info) {
          const latestPublishedRev = info.collection.latestPublishedRevision;

          api.store.dispatch(
            actions.setModAttributes(gameMode, modId, {
              permissions: info.collection.permissions,
              collectionSlug: info.collection.slug,
              revisionNumber: info.revisionNumber,
              revisionStatus: info.revisionStatus,
              author: info.collection.user?.name,
              uploader: info.collection.user?.name,
              uploaderAvatar: info.collection.user?.avatar,
              uploaderId: info.collection.user?.memberId,
              pictureUrl: info.collection.tileImage?.url,
              description: info.collection.description,
              shortDescription: info.collection.summary,
              adultContent: info.adultContent,
              newestFileId: latestPublishedRev?.id,
              newestVersion: latestPublishedRev?.revisionNumber?.toString?.(),
              metadata: info.metadata,
              rating: info.rating,
            }),
          );
        }
      }
    } catch (err) {
      api.showErrorNotification("Failed to check collection for update", unknownToError(err));
    }
  }

  localState.ownCollections =
    ((
      await api.emitAndAwait<"get-my-collections">("get-my-collections", gameMode)
    )[0] as IRevision[]) || [];

  api.dismissNotification(notiId);
}

interface ICallbackMap {
  [cbName: string]: (...args: any[]) => void;
}

let collectionChangedCB: () => void;

function onAddSelectionImpl(api: IExtensionApi, collectionId: string, modIds: string[]) {
  const state = api.getState();
  const gameId = selectors.activeGameId(state);
  const collection = state.persistent.mods[gameId][collectionId];

  if (collection !== undefined) {
    modIds.forEach((modId) => {
      if (!alreadyIncluded(collection.rules, modId)) {
        api.store.dispatch(
          actions.addModRule(gameId, collectionId, {
            type: "requires",
            reference: {
              id: modId,
            },
          }),
        );
      }
    });
  } else {
    log("warn", "failed to add mods to collection, collection no longer found", {
      gameId,
      collectionId,
      modIds,
    });
  }
}

const localState = makeReactive<{
  ownCollections: IRevision[];
}>({
  ownCollections: [],
});

function register(context: IExtensionContext, collectionsCB: ICallbackMap) {
  context.registerReducer(["session", "collections"], sessionReducer);
  context.registerReducer(["session", "collections"], trackingReducer);
  context.registerReducer(["settings", "collections"], settingsReducer);
  context.registerReducer(["persistent", "collections"], persistentReducer);

  const onSwitchProfile = (profileId: string) => {
    return new Promise<void>((resolve, reject) => {
      context.api.events.once("profile-did-change", (newProfileId: string) => {
        if (newProfileId === profileId) {
          resolve();
        } else {
          log("warn", `Failed to switch to profile ${profileId}; got ${newProfileId}`);
          const profile = selectors.profileById(context.api.getState(), profileId);
          if (profile === undefined) {
            reject(new Error(`Failed to switch to profile ${profileId}; got ${newProfileId}`));
          }

          // The profile exists - this is a memoization issue, lets just switch to
          //  it rather crashing the app. The installDriver has a fallback mechanism
          //  to ensure it uses the correct profile anyway.
          //
          // P.S. previously the fallback mechanism was being executed in the background
          //  for each switch anyway. (so even if we crash the app, the profile was still
          //  being activated)
          context.api.store.dispatch(actions.setNextProfile(profileId));
          resolve();
        }
      });
      context.api.store.dispatch(actions.setNextProfile(profileId));
    });
  };

  context.registerDialog("collection-install", InstallStartDialog, () => ({
    driver,
    onSwitchProfile,
  }));

  const onClone = (collectionId: string) => cloneInstalledCollection(context.api, collectionId);
  const onCreateCollection = (profile: IProfile, name: string) =>
    createNewCollection(context.api, profile, name);
  const onRemoveCollection = (gameId: string, modId: string, cancel: boolean) =>
    removeCollection(context.api, gameId, modId, cancel);
  const onUpdateMeta = () => updateMeta(context.api);
  const editCollection = (id: string) => collectionsCB.editCollection?.(id);
  const onInstallCollection = (revision: IRevision) => installCollection(context.api, revision);

  context.registerDialog("collection-finish", InstallFinishDialog, () => ({
    api: context.api,
    driver,
    onClone,
    editCollection,
  }));

  context.registerDialog("collection-changelog", InstallChangelogDialog, () => ({}));

  const onAddSelection = (collectionId: string, modIds: string[]) =>
    onAddSelectionImpl(context.api, collectionId, modIds);

  context.registerDialog("add-mod-to-collection", AddModsDialog, () => ({
    onAddSelection,
  }));

  context.registerDialog("collection-health-downvote", HealthDownvoteDialog, () => ({}));

  let resetPageCB: () => void;
  const resetCB = (cb) => (resetPageCB = cb);
  const onAddCallback = (cbName: string, cb: (...args: any[]) => void) => {
    collectionsCB[cbName] = cb;
  };

  context.registerMainPage("collection", "Collections", CollectionsMainPage, {
    priority: 10,
    hotkey: "C",
    group: "per-game",
    visible: () => {
      const state = context.api.getState();
      const activeId = selectors.activeGameId(state);
      return activeId !== undefined && !isTierZeroManagedGame(state, activeId);
    },
    props: () => ({
      driver,
      localState,
      onInstallCollection,
      onAddCallback,
      onRemoveCollection,
      onCloneCollection: onClone,
      onCreateCollection,
      onUpdateMeta,
      resetCB,
      pathTool,
    }),
    onReset: () => resetPageCB?.(),
    menuIcon: { path: nxmCollectionOutline },
  } as any);

  context.registerModType(
    MOD_TYPE,
    200,
    () => true,
    () => undefined,
    () => Bluebird.resolve(false),
    {
      name: "Collection",
      customDependencyManagement: true,
      noConflicts: true,
    },
  );

  const stateFunc: () => IState = () => context.api.store.getState();

  const emptyArray = [];
  const emptyObj = {};

  const collectionsMap = () =>
    collectionsMapFunc(
      stateFunc().persistent.mods[selectors.activeGameId(stateFunc())] ?? emptyObj,
    );
  const collectionOptions = memoize(generateCollectionOptions);

  const collectionChanged = new Debouncer(() => {
    collectionChangedCB?.();
    return null;
  }, 500);

  const collectionAttribute: ITableAttribute<IMod> = {
    id: "collection",
    name: "Collection",
    description: "Collection(s) this mod was installed from (if any)",
    icon: "collection",
    placement: "both",
    customRenderer: (mod: IMod, detailCell: boolean) => {
      const collections = collectionsMap()[mod.id] || emptyArray;
      return React.createElement(
        CollectionAttributeRenderer,
        { modId: mod.id, collections, detailCell },
        [],
      );
    },
    calc: (mod: IMod) => {
      const collections = collectionsMap()[mod.id];
      return collections === undefined ? "" : collections.map((iter) => iter.id);
    },
    externalData: (onChanged: () => void) => {
      collectionChangedCB = onChanged;
    },
    isToggleable: true,
    edit: {},
    filter: new OptionsFilter(
      () => {
        const mods = stateFunc().persistent.mods[selectors.activeGameId(stateFunc())] ?? {};
        return [
          {
            label: `<${context.api.translate("None")}>`,
            value: OptionsFilter.EMPTY,
          },
          ...collectionOptions(mods),
        ];
      },
      false,
      false,
    ),
    isGroupable: true,
    groupName: (modId: string) =>
      renderModName(stateFunc().persistent.mods[selectors.activeGameId(stateFunc())]?.[modId]),
    isDefaultVisible: false,
  };
  context.registerTableAttribute("mods", collectionAttribute);

  context.registerAction(
    "mods-action-icons",
    25,
    "collection-edit",
    {},
    "Edit Collection",
    (modIds: string[]) => {
      context.api.events.emit("show-main-page", "Collections");
      // have to delay this a bit because the callbacks are only set up once the page
      // is first opened
      setTimeout(() => {
        if (collectionsCB !== undefined && collectionsCB.editCollection !== undefined) {
          collectionsCB.editCollection(modIds[0]);
        }
      }, 100);
    },
    (modIds: string[]) => isEditableCollection(context.api.getState(), modIds),
  );

  context.registerAction(
    "mods-action-icons",
    50,
    "conflict",
    {},
    "Apply Collection Rules",
    (modIds: string[]) => void applyCollectionRules(context.api, modIds[0]),
    (modIds: string[]) => {
      const state = context.api.getState();
      const gameId = selectors.activeGameId(state);
      const mod = state.persistent.mods[gameId][modIds[0]];
      return mod?.type === MOD_TYPE;
    },
  );

  context.registerAction(
    "profile-actions",
    150,
    "highlight-lab",
    {},
    "Init Collection",
    (profileIds: string[]) => {
      initFromProfile(context.api, profileIds[0]).catch((err: unknown) =>
        context.api.showErrorNotification("Failed to init collection", unknownToError(err)),
      );
    },
    (profileIds: string[]) => !profileCollectionExists(context.api, profileIds[0]),
  );

  context.registerAction(
    "profile-actions",
    150,
    "highlight-lab",
    {},
    "Update Collection",
    (profileIds: string[]) => {
      initFromProfile(context.api, profileIds[0]).catch((err: unknown) =>
        context.api.showErrorNotification("Failed to update collection", unknownToError(err)),
      );
    },
    (profileIds: string[]) => profileCollectionExists(context.api, profileIds[0]),
  );

  context.registerAction(
    "profile-actions",
    150,
    "highlight-lab",
    {},
    "Link Collection",
    (profileIds: string[]) => {
      linkProfileToCollection(context.api, VortexProfileId(profileIds[0])).catch((err: unknown) =>
        context.api.showErrorNotification("Failed to link collection", unknownToError(err)),
      );
    },
    (profileIds: string[]) =>
      canLinkProfile(context.api.getState(), VortexProfileId(profileIds[0])),
  );

  context.registerAction(
    "mods-action-icons",
    300,
    "collection",
    {},
    "Add to Collection...",
    (instanceIds: string[]) => {
      addCollectionAction(context.api, instanceIds)
        .then(() => collectionChanged.schedule())
        .catch((err: unknown) =>
          context.api.showErrorNotification("failed to add mod to collection", unknownToError(err)),
        );
    },
    (instanceIds: string[]) => addCollectionCondition(context.api, instanceIds),
  );

  context.registerAction(
    "mods-multirow-actions",
    300,
    "collection",
    {},
    "Add to Collection...",
    (instanceIds: string[]) => {
      addCollectionAction(context.api, instanceIds)
        .then(() => collectionChanged.schedule())
        .catch((err: unknown) =>
          context.api.showErrorNotification("failed to add mod to collection", unknownToError(err)),
        );
    },
    (instanceIds: string[]) => addCollectionCondition(context.api, instanceIds),
  );

  context.registerAction(
    "mods-action-icons",
    300,
    "collection",
    {},
    "Remove from Collection...",
    (instanceIds: string[]) => {
      removeCollectionAction(context.api, instanceIds)
        .then(() => collectionChanged.schedule())
        .catch((err: unknown) =>
          context.api.showErrorNotification(
            "failed to remove mod from collection",
            unknownToError(err),
          ),
        );
    },
    (instanceIds: string[]) => removeCollectionCondition(context.api, instanceIds),
  );

  context.registerAction(
    "mods-multirow-actions",
    300,
    "collection",
    {},
    "Remove from Collection...",
    (instanceIds: string[]) => {
      removeCollectionAction(context.api, instanceIds)
        .then(() => collectionChanged.schedule())
        .catch((err: unknown) =>
          context.api.showErrorNotification(
            "failed to remove mod from collection",
            unknownToError(err),
          ),
        );
    },
    (instanceIds: string[]) => removeCollectionCondition(context.api, instanceIds),
  );

  context.registerAttributeExtractor(100, genAttributeExtractor(context.api));

  context.registerInstaller(
    "collection",
    5,
    bbProm(testSupported),
    bbProm(makeInstall(context.api)),
  );

  context.registerAPI(
    "getActiveCollectionInstallSession",
    () => getActiveInstallSession(context.api.getState()),
    { minArguments: 0 },
  );

  context["registerCollectionFeature"] = (
    id: string,
    generate: (gameId: string, includedMods: string[]) => Promise<any>,
    parse: (gameId: string, collection: ICollection) => Promise<void>,
    clone: (gameId: string, collection: ICollection, from: IMod, to: IMod) => Promise<void>,
    title: (t: TFunction) => string,
    condition?: (state: IState, gameId: string) => boolean,
    editComponent?: React.ComponentType<React.PropsWithChildren<IExtendedInterfaceProps>>,
  ) => {
    addExtension({
      id,
      generate,
      parse,
      clone,
      condition,
      title,
      editComponent,
    });
  };

  context.registerActionCheck("ADD_NOTIFICATION", (state: IState, action: Redux.Action) => {
    const notification: INotification = action["payload"];
    const ruleMatches = (rule) => rule.reference.tag === notification.replace?.tag;

    let collection: IMod;
    if (driver?.collection !== undefined && notification.id.startsWith("multiple-plugins-")) {
      // reference tags may be updated during installation, so we need to get the
      // updated collection if necessary
      if (driver.profile !== undefined) {
        collection =
          state.persistent.mods[driver.profile.gameId]?.[driver.collection.id] ?? driver.collection;
      } else {
        collection = driver.collection;
      }
    }

    if ((collection?.rules ?? []).find(ruleMatches) !== undefined) {
      return false;
    }
    return undefined;
  });
}

async function triggerVoteNotification(
  api: IExtensionApi,
  revisionId: number,
  collectionSlug: string,
  revisionNumber: number,
): Promise<void> {
  if (collectionSlug === undefined || revisionNumber === undefined) {
    return Promise.resolve();
  }

  const revInfo = await driver.infoCache.getRevisionInfo(
    revisionId,
    collectionSlug,
    revisionNumber,
  );

  if (!revInfo) {
    // no info about that revision? This might be a temporary network issue but if we don't
    // resolve here and the revision actually doesn't exist any more we'd never get rid of
    // the vote request

    return Promise.resolve();
  }

  const sendRating = async (success: boolean) => {
    const vote = success ? "positive" : "negative";
    const voted = (
      await api.emitAndAwait<"rate-nexus-collection-revision">(
        "rate-nexus-collection-revision",
        revisionId,
        vote,
      )
    )[0];
    if (voted.success) {
      api.store.dispatch(
        updateSuccessRate(revisionId, vote, voted.averageRating.average, voted.averageRating.total),
      );
    }
  };

  return new Promise((resolve, reject) => {
    api.sendNotification({
      type: "info",
      message: revInfo.collection.name,
      title: "Did the Collection work for you?",
      onDismiss: () => {
        api.events.emit("analytics-track-click-event", "Notifications", "Success rating - Dismiss");
        resolve();
      },
      actions: [
        {
          title: "Yes",
          action: (dismiss) => {
            api.events.emit("analytics-track-click-event", "Notifications", "Success rating - Yes");
            sendRating(true);
            resolve();
            dismiss();
          },
        },
        {
          title: "No",
          action: (dismiss) => {
            api.events.emit("analytics-track-click-event", "Notifications", "Success rating - No");
            sendRating(false);
            resolve();
            dismiss();
          },
        },
      ],
    });
  });
}

async function checkVoteRequest(api: IExtensionApi): Promise<number> {
  let elapsed = 0;
  const state = api.getState();
  const pendingVotes = state.persistent["collections"].pendingVotes ?? {};
  const now = Date.now();

  for (const revisionIdRaw of Object.keys(pendingVotes)) {
    const pendingInfo = pendingVotes[revisionIdRaw];
    const revisionId = parseInt(revisionIdRaw, 10);
    if (now - pendingInfo.time >= TIME_BEFORE_VOTE) {
      await triggerVoteNotification(
        api,
        revisionId,
        pendingInfo.collectionSlug,
        pendingInfo.revisionNumber,
      );
      api.store.dispatch(clearPendingVote(revisionId));
    } else {
      elapsed = Math.max(elapsed, now - pendingInfo.time);
    }
  }

  // this doesn't account for the delay caused by the user reacting to the notification so
  // the next check and thereby next notification can take that much longer but I think
  // that's so irrelevant
  return TIME_BEFORE_VOTE - elapsed;
}

function once(api: IExtensionApi, collectionsCB: () => ICallbackMap) {
  const { store } = api;

  const applyCollectionModDefaults = new Debouncer(() => {
    const gameMode = selectors.activeGameId(state());
    const mods = getSafe(state(), ["persistent", "mods", gameMode], {});
    const collectionIds = Object.keys(mods).filter((id) => mods[id]?.type === MOD_TYPE);
    const redActions: Redux.Action[] = collectionIds.reduce((accum, id) => {
      const collection: IMod = mods[id];
      if (collection === undefined || collection.attributes["editable"] !== true) {
        return accum;
      }
      const collMods = (collection.rules ?? [])
        .map((rule) => findModByRef(rule.reference, mods))
        .filter((rule) => rule !== undefined);
      const action = genDefaultsAction(api, id, collMods, gameMode);
      if (action !== undefined) {
        accum.push(action);
      }
      return accum;
    }, []);

    if (redActions.length > 0) {
      batchDispatch(api.store, redActions);
    }
    return null;
  }, 1000);

  driver = new InstallDriver(api);

  driver.onUpdate(() => {
    // currently no UI associated with the start step
    if (driver.step === "start") {
      driver.continue();
    }

    if (driver.step === "review") {
      // this is called a few times so we need to check if collection is undefined or not so we only write timestamp once
      if (driver.collection === undefined) return;

      const gameId = driver.profile.gameId;
      const modId = driver.collection.id;

      api.store.dispatch(actions.setModAttribute(gameId, modId, "installCompleted", Date.now()));
    }
  });

  // Pause collection installation if user becomes unauthenticated
  api.onStateChange(["persistent", "nexus", "userInfo"], (oldValue, newValue) => {
    // Only pause if user logged out (userInfo became undefined), not during re-login
    if (oldValue !== undefined && newValue === undefined) {
      if (!driver.installDone && driver.collection !== undefined) {
        const gameId = driver.profile?.gameId ?? selectors.activeGameId(api.getState());
        const modId = driver.collection.id;
        log("info", "User logged out during collection install, pausing", {
          modId,
        });
        pauseCollection(api, gameId, modId, true, "logout")
          .then(() => {
            api.sendNotification({
              type: "warning",
              title: "Collection paused",
              message: "You have been logged out. Please log in and resume.",
              displayMS: 5000,
            });
          })
          .catch((err: unknown) => {
            log("error", "Failed to pause collection after logout", {
              modId,
              error: getErrorMessageOrDefault(err),
            });
          });
      }
    }
  });

  const doCheckVoteRequest = () => {
    checkVoteRequest(api).then((nextCheck: number) => {
      setTimeout(doCheckVoteRequest, nextCheck);
    });
  };

  setTimeout(doCheckVoteRequest, DELAY_FIRST_VOTE_REQUEST);

  // NOTE: the collections stylesheet is compiled as a core built-in partial
  // (src/stylesheets/collections.scss, registered in StyleManager) now that
  // collections is an in-repo extension, so there is no setStylesheet call here.

  const state: () => IState = () => store.getState();

  interface IModsDict {
    [gameId: string]: { [modId: string]: IMod };
  }

  api.onStateChange(["persistent", "mods"], (prev: IModsDict, cur: IModsDict) => {
    const gameMode = selectors.activeGameId(api.getState());
    const prevG = prev[gameMode] ?? {};
    const curG = cur[gameMode] ?? {};
    const allIds = Array.from(new Set([].concat(Object.keys(prevG), Object.keys(curG))));
    const collections = allIds.filter(
      (id) => prevG[id]?.type === MOD_TYPE || curG[id]?.type === MOD_TYPE,
    );
    const changed = collections.find(
      (modId) =>
        prevG[modId]?.attributes?.customFileName !== curG[modId]?.attributes?.customFileName,
    );
    if (changed !== undefined) {
      collectionChangedCB?.();
    }

    const foundRuleChanges: boolean =
      collections.find((id) => {
        if (prevG[id]?.rules === curG[id]?.rules) {
          return false;
        }
        const added = _.difference(curG[id]?.rules, prevG[id]?.rules);
        const removed = _.difference(prevG[id]?.rules, curG[id]?.rules);
        return removed.length > 0 || added.find((rule) => isDependencyRule(rule)) !== undefined;
      }) !== undefined;

    if (foundRuleChanges) {
      applyCollectionModDefaults.schedule();
      if (changed === undefined) {
        // The collectionChanged callback hasn't been called; yet
        //  the mod entries had been changed - we need to call the CB
        //  in order for the collection column on the mods page to rerender
        collectionChangedCB?.();
      }
    }
  });

  api.events.on("did-dismiss-overlay", (overlayId: string, itemId: string) => {
    const OVERLAY_ID = "collection-instructions-overlay";
    const state = api.getState();
    const { gameId } = driver.profile ?? {};
    const mods = state.persistent.mods[gameId] ?? {};
    // the itemId will be a reference tag if this was from a collection or an archiveId otherwise
    if (
      driver.lastCollection !== undefined &&
      mods[driver.lastCollection.id] !== undefined &&
      itemId !== undefined &&
      state.settings.notifications.suppress[OVERLAY_ID] !== true
    ) {
      // have to update here because the reference tags may have been updated during installation
      const collections = mods[driver.lastCollection.id];
      const match = (collections.rules ?? []).find(
        (rule) => isRequiredRule(rule) && rule.reference.tag === itemId,
      );

      if (match !== undefined) {
        api
          .showDialog(
            "info",
            "Mod instructions",
            {
              text:
                "You can refer back to closed mod instructions at any time in the Instructions tab on " +
                "the Collections page.",
              checkboxes: [
                {
                  id: "dont_show_again",
                  value: false,
                  text: "Don't show again",
                },
              ],
            },
            [{ label: "Take me to instructions" }, { label: "Close" }],
            OVERLAY_ID,
          )
          .then((result: IDialogResult) => {
            if (result.input["dont_show_again"]) {
              api.store.dispatch(actions.suppressNotification(OVERLAY_ID, true));
            }

            if (result.action === "Take me to instructions") {
              api.events.emit("show-main-page", "Collections");
              // have to delay this a bit because the callbacks are only set up once the page
              // is first opened
              setTimeout(() => {
                collectionsCB().viewCollection?.(driver.lastCollection.id);
              }, 100);
            }
          })
          .catch((err: unknown) => {
            log("warn", "failed to show mod instructions suppress dialog", {
              error: getErrorMessageOrDefault(err),
            });
          });
      }
    }
  });

  api.events.on("did-install-mod", async (gameId: string, archiveId: string, modId: string) => {
    // automatically enable collections once they're installed
    // Use the driver's target profile if available, otherwise fall back to last active profile
    const targetProfile = driver.profile;
    const profileId = targetProfile?.id ?? selectors.lastActiveProfileForGame(state(), gameId);
    const profile = targetProfile ?? selectors.profileById(state(), profileId);
    if (profile === undefined) {
      return;
    }
    const mod = getSafe(state().persistent.mods, [gameId, modId], undefined);
    if (mod === undefined) {
      // how ?
      return;
    }
    if (mod.type === MOD_TYPE) {
      if (driver.collection === undefined) {
        const awaitProfileSwitch = api.ext?.awaitProfileSwitch ?? (() => Promise.resolve());
        await awaitProfileSwitch();
        driver.query(profile, mod);
      } else {
        api.sendNotification({
          type: "info",
          message: "Collection can't be installed as another one is being installed already",
        });
      }
    } else {
      // "installed" is recorded on the session by InstallManager (the single lifecycle writer)
      // when the dependency loop installs or reuses the mod; here we only put the collection's
      // mod rules onto the freshly installed mod.
      const vortexGameId = VortexGameId(gameId);

      if (driver.collection !== undefined) {
        // while a collection installs, only its own members are checked: testing every install
        // against every installed collection would be slow on large collections
        const { collection, revisionId } = driver;
        const isMember = (collection.rules ?? []).some(
          (rule) => isDependencyRule(rule) && testModReference(mod, rule.reference),
        );
        if (isMember) {
          const modRules = await driver.infoCache.getCollectionModRules(
            revisionId,
            collection,
            gameId,
          );
          applyCollectionRulesForMod(api, vortexGameId, modRules, modId);
        }
      } else {
        // A member that installs with no collection install running (one that finished after
        // its collection did, after a pause, or from outside the collection) still needs its
        // collections' rules, which the finishing step skipped because it wasn't installed yet.
        // Only collections enabled in the profile count, newest first: a pair that already has a
        // rule is left alone, so where two collections disagree the newer one decides.
        // a collection is listed once per rule that resolves to the mod
        const memberOf = _.uniq(collectionsMapFunc(state().persistent.mods[gameId] ?? {})[modId]);
        const collections = memberOf
          .filter((iter) => profile.modState?.[iter.id]?.enabled === true)
          .sort(
            (lhs, rhs) =>
              new Date(rhs.attributes?.installTime ?? 0).getTime() -
              new Date(lhs.attributes?.installTime ?? 0).getTime(),
          );
        for (const collection of collections) {
          const modRules = await driver.infoCache.readCollectionModRules(collection, gameId);
          applyCollectionRulesForMod(api, vortexGameId, modRules, modId);
        }
      }
    }
  });

  api.onAsync("will-remove-mods", makeWillRemoveMods(api));
  api.onAsync("did-remove-mods", makeDidRemoveMods());

  // binary patches run after a member installs, and nothing else waits for them; a deploy that
  // overtakes one would link or move the unpatched file, so every deploy waits for them first
  api.onAsync("will-deploy", () => waitForPendingPatches());
  api.onAsync("will-deploy-single-mod", () => waitForPendingPatches());

  api.onAsync("unfulfilled-rules", makeOnUnfulfilledRules(api));
  api.events.on("collection-update", onCollectionUpdate(api, driver));

  api.events.on("did-finish-download", (dlId: string, outcome: string) => {
    if (outcome === "finished") {
      const download: IDownload = state().persistent.downloads.files[dlId];
      if (download === undefined) {
        return;
      }
    }
  });

  api.events.on("did-download-collection", async (dlId: string) => {
    try {
      const dlInfo: IDownload = getSafe(state().persistent.downloads.files, [dlId], undefined);
      const profile = selectors.activeProfile(state());
      if (profile === undefined || dlInfo === undefined) {
        return;
      }
      if (!dlInfo.game.includes(profile.gameId)) {
        log("info", "Collection downloaded for a different game than is being managed", {
          gameMode: profile.gameId,
          game: dlInfo.game,
        });
        const expectedGame = getGame(dlInfo.game[0]);
        const actualGame = getGame(profile.gameId);
        api.sendNotification({
          message:
            '"{{collectionName}}" - This collection is intended for {{expectedGame}} ' +
            "and cannot be installed to {{actualGame}}",
          type: "info",
          replace: {
            collectionName: dlInfo.modInfo?.name ?? dlInfo.localPath,
            expectedGame: expectedGame?.name ?? api.translate("an unsupported game"),
            actualGame: actualGame.name,
          },
        });

        // the collection was for a different game, can't install it now
        return;
      } else {
        // once this is complete it will automatically trigger did-install-mod
        // which will then start the ui for the installation process
        await toPromise<string>((cb) =>
          api.events.emit(
            "start-install-download",
            dlId,
            {
              allowAutoEnable: false,
            },
            cb,
          ),
        );
      }
    } catch (err) {
      if (!(err instanceof UserCanceled)) {
        api.showErrorNotification("Failed to add collection", unknownToError(err), {
          allowReport: !(err instanceof ProcessCanceled),
        });
      }
    }
  });

  api.events.on("view-collection", (modId: string, tabId?: string) => {
    api.events.emit("show-main-page", "Collections");
    // have to delay this a bit because the callbacks are only set up once the page
    // is first opened
    setTimeout(() => {
      collectionsCB().viewCollection?.(modId);
      collectionsCB().viewCollectionTab?.(tabId);
    }, 100);
  });

  api.events.on("edit-collection", (modId: string) => {
    api.events.emit("show-main-page", "Collections");
    // have to delay this a bit because the callbacks are only set up once the page
    // is first opened
    setTimeout(() => {
      collectionsCB().editCollection?.(modId);
    }, 100);
  });

  api.events.on("remove-collection", (modId: string) => {
    const gameId = selectors.activeGameId(api.getState());
    removeCollection(api, gameId, modId, true).catch((err) => {
      if (!(err instanceof UserCanceled)) {
        api.showErrorNotification("Failed to remove collection", unknownToError(err), {
          allowReport: !(err instanceof ProcessCanceled),
        });
      }
    });
  });

  api.events.on("resume-collection", (gameId: string, modId: string) => {
    const state = api.getState();

    // Collections need Nexus auth; block resume when logged out. This is the single
    // chokepoint now that the UI routes through here.
    const userInfo = state.persistent["nexus"]?.userInfo;
    if (userInfo == null) {
      void api.showDialog(
        "info",
        "Not logged in",
        { text: "You have to be logged in with Nexus Mods to install collections." },
        [{ label: "Continue" }],
      );
      return;
    }

    const mod = state.persistent.mods[gameId]?.[modId];
    if (mod === undefined) {
      return;
    }

    const profileId = selectors.lastActiveProfileForGame(state, gameId);
    const profile = state.persistent.profiles[profileId];
    log("info", "resume collection", {
      gameId,
      modId,
      archiveId: mod.archiveId,
    });
    driver.start(profile, mod);
  });

  // Keeps the full cleanup path (driver, notification, queued downloads,
  // InstallManager cancel) owned by this extension instead of forcing
  // external callers to chain the pieces.
  api.events.on(
    "pause-collection",
    (gameId: string, modId: string, trigger?: CollectionPauseTrigger) => {
      pauseCollection(api, gameId, modId, true, trigger).catch((err: unknown) => {
        log("error", "failed to pause collection", {
          gameId,
          modId,
          error: getErrorMessageOrDefault(err),
        });
      });
    },
  );

  api.onStateChange(["persistent", "collections", "collections"], (prev, cur) => {
    // tslint:disable-next-line:no-shadowed-variable
    const state = api.getState();
    const changedIds = Object.keys(cur).filter((id) => cur[id].info !== prev[id]?.info);

    const knownGames = selectors.knownGames(state);

    const { mods } = state.persistent;

    changedIds.forEach((collId) => {
      const coll: nexusApi.ICollection = cur[collId].info;
      const gameId = convertGameIdReverse(knownGames, coll.game.domainName);
      const collModId = Object.keys(mods[gameId] ?? {}).find(
        (modId) => mods[gameId][modId].attributes["collectionId"] === coll.id,
      );
      // don't set a "newestVersion" on own collections because we don't allow an update on those
      // anyway
      if (collModId !== undefined && !mods[gameId][collModId].attributes.editable) {
        const latestRevNumber = coll.latestPublishedRevision?.revisionNumber;

        if (latestRevNumber !== undefined) {
          api.store.dispatch(
            actions.setModAttribute(gameId, collModId, "newestVersion", latestRevNumber.toString()),
          );
        }
      }
    });
  });

  installIconSet(
    "collections",
    path.join(getVortexPath("assets"), "fonts", "collections.svg"),
  ).catch((err: unknown) =>
    api.showErrorNotification("failed to install icon set", unknownToError(err)),
  );

  const iconPath = path.join(getVortexPath("assets"), "images", "collectionicon.svg");
  document
    .getElementById("content")
    .style.setProperty("--collection-icon", `url(${pathToFileURL(iconPath).href})`);

  const updateOwnCollectionsCB = (gameId: string) =>
    api.emitAndAwait<"get-my-collections">("get-my-collections", gameId).then((result) => {
      localState.ownCollections = (result[0] as IRevision[]) ?? [];
    });

  const onGameModeChange = (gameMode: string) => {
    if (driver.profile?.gameId && driver.profile.gameId !== gameMode) {
      void pauseCollection(
        api,
        driver.profile?.gameId,
        driver.collection?.id,
        false,
        "gamemode-changed",
      );
    }

    updateOwnCollectionsCB(gameMode);
  };

  api.events.on("gamemode-activated", onGameModeChange);

  api.onStateChange(["persistent", "nexus", "userInfo"], (prev, cur) => {
    const gameMode = selectors.activeGameId(api.getState());
    updateOwnCollectionsCB(gameMode);
    if (prev?.isPremium !== cur?.isPremium) {
      restartDebouncer.schedule();
    }
  });

  const restartDebouncer = new Debouncer(
    async () => {
      if (driver?.collection !== undefined) {
        // user info changed, so we need to update the collection info
        await api.emitAndAwait("reset-dependency-installs");
        const profile = selectors.activeProfile(api.getState());
        await driver.start(profile, driver.collection);
      }
      return Promise.resolve();
    },
    2000,
    true,
    false,
  );

  driver.infoCache.clearCache();
}

const pathTool: IPathTools = {
  relative: path.relative,
};

function init(context: IExtensionContext): boolean {
  const collectionsCB: ICallbackMap = {};

  register(context, collectionsCB);

  initIniTweaks(context);
  initTools(context);

  context.once(() => {
    once(context.api, () => collectionsCB);
  });
  return true;
}

export default init;

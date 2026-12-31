/**
 * Manages profiles
 *
 * New API:
 *  registerProfileFile(gameId: string, filePath: string) - registers a file to be
 *    included in the profile so it gets stored in the profile and switched when the
 *    profile gets changed
 * State:
 *   settings.profiles.activeProfileId: string - currently active profile id
 *   persistent.profiles: { [gameId: string]: { [profileId: string]: IProfile } } -
 *      dictionary of all profiles
 * Actions:
 *   setProfile(gameId: string, profile: IProfile) - adds a new profile or changes an existing one
 *   setNextProfile(gameId: string, profileId: string) - activates a profile
 *   setModEnabled(gameId: string, profileId: string, modId: string, enabled: boolean) -
 *      enables or disables a mod in the current profile
 */

import * as path from "path";

import {
  getErrorMessageOrDefault,
  isEnvironmentalError,
  VortexError,
  VortexGameId,
  VortexProfileId,
} from "@vortex/shared";
import PromiseBB from "bluebird";
import type * as Redux from "redux";
import { generate as shortid } from "shortid";

import type { IDialogResult } from "../../actions/notifications";
import { addNotification, dismissNotification, showDialog } from "../../actions/notifications";
import { clearUIBlocker, setCommandLine, setProgress, setUIBlocker } from "../../actions/session";
import { FlagService } from "../../FlagService";
import { log } from "../../logging";
import type { IExtensionDownloadInfo, IRegisteredExtension } from "../../types/extensions";
import type { IExtensionApi, IExtensionContext, ThunkStore } from "../../types/IExtensionContext";
import type { IGameStored, IState } from "../../types/IState";
import { relaunch } from "../../util/commandLine";
import {
  ProcessCanceled,
  ServiceTemporarilyUnavailable,
  SetupError,
  TemporaryError,
  UserCanceled,
} from "../../util/CustomErrors";
import { withTrackedActivity } from "../../util/errorHandling";
import * as fs from "../../util/fs";
import getVortexPath from "../../util/getVortexPath";
import { showError } from "../../util/message";
import onceCB from "../../util/onceCB";
import {
  discoveryByGame,
  gameById,
  installPathForGame,
  needToDeployForGame,
} from "../../util/selectors";
import { getSafe } from "../../util/storeHelper";
import { truthy } from "../../util/util";
import { queueGameFolderCheck } from "../analytics/gameFolderCheck";
import {
  emitGameActivated,
  emitGameManaged,
  emitGameUnmanaged,
} from "../analytics/mixpanel/gameManageAnalytics";
import { clearGameAddStore } from "../gamemode_management/actions/session";
import { tierZeroGameFor } from "../gamemode_management/tiered/tierZero";
import { tierZeroEntry } from "../gamemode_management/util/detected_games/tierZeroEntry";
import {
  getGame,
  getGameStubDownloadInfo,
  isGameRegistered,
} from "../gamemode_management/util/getGame";
import { ensureStagingDirectory } from "../mod_management/stagingDirectory";
import { purgeMods } from "../mod_management/util/deploy";
import { NoDeployment } from "../mod_management/util/exceptions";
import {
  removeProfile,
  setProfile,
  setProfileActivated,
  willRemoveProfile,
} from "./actions/profiles";
import { clearLastActiveProfile, setCurrentProfile, setNextProfile } from "./actions/settings";
import { PROFILE_SWITCH_FAILED_NOTIFICATION_ID, STUCK_TIMEOUT } from "./constants";
import { profilesReducer } from "./reducers/profiles";
import { settingsReducer } from "./reducers/settings";
import transferSetupReducer from "./reducers/transferSetup";
import {
  activeGameId,
  activeProfile,
  knownGameForName,
  lastActiveProfileForGame,
  profileById,
} from "./selectors";
import { syncFromProfile, syncToProfile } from "./sync";
import { CorruptActiveProfile, ProfileSwitchStep } from "./types/Errors";
import type { IProfile } from "./types/IProfile";
import type { IProfileFeature } from "./types/IProfileFeature";
import { confirmTierZero } from "./util/confirmTierZero";
import { sanitizeProfile } from "./util/sanitizeProfile";
import Connector from "./views/Connector";
import ProfileView from "./views/ProfileView";
import TransferDialog from "./views/TransferDialog";

const profileFiles: {
  [gameId: string]: Array<string | (() => PromiseLike<string[]>)>;
} = {};

const profileFeatures: IProfileFeature[] = [];

function profilePath(profile: IProfile): string {
  return path.join(getVortexPath("userData"), profile.gameId, "profiles", profile.id);
}

function checkProfile(store: Redux.Store<any>, currentProfile: IProfile): PromiseBB<void> {
  return fs.ensureDirAsync(profilePath(currentProfile));
}

function refreshProfile(
  store: Redux.Store<any>,
  profile: IProfile,
  direction: "import" | "export",
): PromiseBB<void> {
  log("debug", "refresh profile", { profile, direction });
  if (profile === undefined || profile?.pendingRemove === true) {
    return PromiseBB.resolve();
  }
  if (profile.gameId === undefined || profile.id === undefined) {
    return PromiseBB.reject(new CorruptActiveProfile(profile));
  }
  return checkProfile(store, profile)
    .then(() => profilePath(profile))
    .then((currentProfilePath: string) => {
      // if this is the first sync, we assume the files on disk belong
      // to the profile that was last active in Vortex. This could only be
      // false if the profile was somehow changed before without a
      // syncFromProfile happening. Of course if the profile was never
      // loaded then it has no copies of the files but that if fine.
      const gameId = profile.gameId;
      if (profileFiles[gameId] === undefined) {
        return PromiseBB.resolve();
      }
      return PromiseBB.all(
        profileFiles[gameId].map((iter) => {
          return typeof iter === "string" ? PromiseBB.resolve([iter]) : iter();
        }),
      )
        .then((fileLists) => [].concat(...fileLists))
        .then((filePaths) => {
          if (direction === "import") {
            return syncToProfile(currentProfilePath, filePaths, (error, detail, allowReport) =>
              showError(store.dispatch, error, detail, { allowReport }),
            );
          } else {
            return syncFromProfile(currentProfilePath, filePaths, (error, detail, allowReport) =>
              showError(store.dispatch, error, detail, { allowReport }),
            );
          }
        });
    })
    .catch((err: Error) => {
      // why are we catching here at all? shouldn't a failure here cancel the
      // entire operation?
      if (err instanceof UserCanceled) {
        return PromiseBB.reject(err);
      }
      showError(store.dispatch, "Failed to set profile", err);
    });
}

/**
 * activate the specified game (using the last active profile for that game).
 * Will ask the user if the game was never active (how would this happen?)
 *
 * @param {string} gameId
 */
function activateGame(store: ThunkStore<IState>, gameId: string): PromiseBB<void> {
  const state: IState = store.getState();
  const gamePath = getSafe(
    state,
    ["settings", "gameMode", "discovered", gameId, "path"],
    undefined,
  );
  if (gamePath === undefined) {
    store.dispatch(
      addNotification({
        type: "warning",
        title: "{{gameId}} not enabled",
        message: "Game no longer discovered",
        replace: {
          gameId,
        },
      }),
    );
    log("info", "unselecting profile because game no longer discovered", {
      gameId,
    });
    store.dispatch(setNextProfile(undefined));
    return PromiseBB.resolve();
  }

  log("info", "activating game", { gameId, gamePath });

  const profileId = getSafe(
    state,
    ["settings", "profiles", "lastActiveProfile", gameId],
    undefined,
  );
  const profile = getSafe(state, ["persistent", "profiles", profileId], undefined);
  if (profileId === undefined || profile === undefined) {
    const profiles = getSafe(state, ["persistent", "profiles"], []);
    const gameProfiles: IProfile[] = Object.keys(profiles)
      .filter((id: string) => profiles[id].gameId === gameId)
      .map((id: string) => profiles[id]);
    return store
      .dispatch(
        showDialog(
          "question",
          "Choose profile",
          {
            text: "Please choose the profile to use with this game",
            choices: gameProfiles.map((iter: IProfile, idx: number) => ({
              id: iter.id,
              text: iter.name,
              value: idx === 0,
            })),
          },
          [{ label: "Activate" }],
        ),
      )
      .then((dialogResult: IDialogResult) => {
        if (dialogResult.action === "Activate") {
          const selectedId = Object.keys(dialogResult.input).find(
            (id: string) => dialogResult.input[id],
          );
          log("info", "user selected profile", { selectedId });
          store.dispatch(setNextProfile(selectedId));
        }
      });
  } else {
    log("info", "using last active profile", { profileId });
    // actually, we have to verify that game is still discovered, otherwise we can't
    // activate it
    const fbProfile = state.persistent.profiles?.[profileId];
    const discovery = state.settings.gameMode.discovered?.[fbProfile?.gameId];
    if (discovery?.path !== undefined) {
      store.dispatch(setNextProfile(profileId));
    } else {
      store.dispatch(setNextProfile(undefined));
    }
    return PromiseBB.resolve();
  }
}

const SWITCH_STEP_LABEL: Record<ProfileSwitchStep, string> = {
  [ProfileSwitchStep.PendingProfile]: "pending profile",
  [ProfileSwitchStep.PreviousProfile]: "previously active profile",
  [ProfileSwitchStep.NextProfile]: "next active profile",
};

const isSwitchDeployFailure = (err: unknown): err is VortexError =>
  err instanceof VortexError && err.data.kind === "profile-switch:deploy-failed";

/** Deploys the profile unless it is its game's last active one with nothing pending. */
function deploy(
  api: IExtensionApi,
  profileId: string | undefined,
  step: ProfileSwitchStep,
): PromiseBB<void> {
  const what = SWITCH_STEP_LABEL[step];
  const state: IState = api.store.getState();
  if (profileId === undefined || state.persistent.profiles[profileId] === undefined) {
    return PromiseBB.resolve();
  }

  const profile = profileById(state, profileId);
  if (
    profileId === lastActiveProfileForGame(state, profile.gameId) &&
    !needToDeployForGame(state, profile.gameId)
  ) {
    return PromiseBB.resolve();
  }

  const gameDiscovery = getSafe(
    state,
    ["settings", "gameMode", "discovered", profile.gameId],
    undefined,
  );
  if (gameDiscovery?.path === undefined) {
    // can't deploy a game that hasn't been discovered
    return PromiseBB.resolve();
  }

  log("info", `will deploy ${what}`, profileId);

  let lastProgress: number = Date.now();

  const watchdog = setInterval(() => {
    if (Date.now() - lastProgress > STUCK_TIMEOUT) {
      api.store.dispatch(
        setProgress(
          "profile",
          "deploying",
          api.translate("Stuck? Please check your vortex.log file."),
          0,
        ),
      );
    }
  }, 1000);

  return new PromiseBB<void>((resolve, reject) => {
    api.events.emit(
      "deploy-mods",
      onceCB((err: Error) => {
        clearInterval(watchdog);
        if (err === null) {
          log("info", `did deploy ${what}`, profileId);
          resolve();
        } else if (err instanceof UserCanceled) {
          reject(err);
        } else {
          const failure = new VortexError(
            `Deploying the ${what} failed`,
            { kind: "profile-switch:deploy-failed", step, profileId: VortexProfileId(profileId) },
            { cause: err },
          );
          if (isEnvironmentalError(err)) {
            // telemetry classifies by this flag, it does not look at the cause
            Object.assign(failure, { allowReport: false });
          }
          reject(failure);
        }
      }),
      profileId,
      (text: string, percent: number) => {
        lastProgress = Date.now();
        api.store.dispatch(setProgress("profile", "deploying", text, percent));
      },
      { failOnError: true },
    );
  });
}

/** Forgets a --game or --profile request that won't activate, so startup stops waiting for it. */
function dropLaunchRequest(api: IExtensionApi) {
  const { commandLine } = (api.store.getState() as IState).session.base;
  if (commandLine.game !== undefined || commandLine.profile !== undefined) {
    api.store.dispatch(setCommandLine({ ...commandLine, game: undefined, profile: undefined }));
  }
}

/* generates a profile change handler.
 * that is: it reacts to the "next profile" being changed, which triggers the
 * "active profile" being updated. "onFinishProfileSwitch" registers a callback
 * which will signal when the active profile has been updated, only then will the
 * next profile switch be allowed.
 */
function genOnProfileChange(
  api: IExtensionApi,
  onFinishProfileSwitch: (callback: () => void) => void,
) {
  let finishProfileSwitchPromise: PromiseBB<void> = PromiseBB.resolve();
  const store = api.store as ThunkStore<IState>;

  let cancelPromise: () => void;

  const invokeCancel = () => {
    if (cancelPromise !== undefined) {
      onFinishProfileSwitch(undefined);
      cancelPromise();
      cancelPromise = undefined;
    }
  };

  const cancelSwitch = () => {
    invokeCancel();
    if (store.getState().settings.profiles.activeProfileId === undefined) {
      // nothing changes, so the state watcher that announces the end of a switch stays silent
      api.events.emit("profile-did-change", undefined);
    } else {
      store.dispatch(setCurrentProfile(undefined, undefined));
    }
    store.dispatch(setNextProfile(undefined));
    // last, so nothing takes the outgoing game for the one startup ended up on
    dropLaunchRequest(api);
  };

  const confirmProfile = (gameId: string, current: string) => {
    const state = store.getState();
    const previousGameId = activeGameId(state);
    // A profile manageGame just created has never been active, and app_game_manage covers it.
    const activatedBefore = state.persistent.profiles[current]?.lastActivated !== undefined;
    store.dispatch(setCurrentProfile(gameId, current));
    if (current !== undefined) {
      store.dispatch(setProfileActivated(current));
    }
    if (gameId !== undefined && gameId !== previousGameId && activatedBefore) {
      emitGameActivated(api, gameId);
    }
    const confirmPromise = cancelPromise;
    setTimeout(() => {
      if (confirmPromise === cancelPromise && cancelPromise !== undefined) {
        log("warn", "active profile switch didn't get confirmed?");
        invokeCancel();
      }
    }, 2000);
  };

  return (prev: string, current: string) => {
    log("debug", "profile change", { from: prev, to: current });
    if (current !== undefined) {
      store.dispatch(dismissNotification(PROFILE_SWITCH_FAILED_NOTIFICATION_ID));
    }
    finishProfileSwitchPromise
      .then(() => {
        const state: IState = store.getState();
        if (state.settings.profiles.nextProfileId !== current) {
          // cancel if there was another profile switch while we waited
          return null;
        }

        if (state.settings.profiles.activeProfileId === current) {
          // also do nothing if we're actually resetting the nextprofile
          return null;
        }

        const profile = state.persistent.profiles[current];
        if (profile === undefined && current !== undefined) {
          return PromiseBB.reject(new Error("Tried to set invalid profile"));
        }

        if (profile !== undefined) {
          if (!isGameRegistered(VortexGameId(profile.gameId))) {
            showError(
              store.dispatch,
              "Game no longer supported, please install the game extension",
              undefined,
              { message: profile.gameId, allowReport: false },
            );
            return PromiseBB.reject(new ProcessCanceled("Game no longer supported"));
          }

          const discovery = state.settings.gameMode.discovered[profile.gameId];
          if (discovery?.path === undefined) {
            showError(
              store.dispatch,
              "Game is no longer discoverable, please go to the games page and scan for, or " +
                "manually select the game folder.",
              profile.gameId,
              { allowReport: false },
            );
            return PromiseBB.reject(new ProcessCanceled("Game no longer discovered"));
          }
        }

        finishProfileSwitchPromise = new PromiseBB<void>((resolve, reject) => {
          cancelPromise = resolve;
          onFinishProfileSwitch(() => {
            cancelPromise = undefined;
            resolve();
          });
        }).catch((err) => {
          showError(store.dispatch, "Profile switch failed", err);
          return PromiseBB.resolve();
        });

        // IMPORTANT: After this point we expect an external signal to tell
        //   us when the active profile has been updated, otherwise we will not
        //   allow the next profile switch
        //   any error handler *has* to cancel this confirmation!

        let queue: PromiseBB<void> = PromiseBB.resolve();
        // emit an event notifying about the impending profile change.
        // every listener can return a cb returning a promise which will be
        // awaited before continuing.
        // It would be fun if we could cancel the profile change if one of
        // these promises is rejected but that would only work if we could roll back
        // changes that happened.
        const enqueue = (cb: () => PromiseBB<void>) => {
          queue = queue.then(cb).catch((err) => {
            const message = getErrorMessageOrDefault(err);
            log("error", "error in profile-will-change handler", message);
            PromiseBB.resolve();
          });
        };

        const oldProfile = state.persistent.profiles[prev];
        // changes to profile files are only saved back to the profile at this point
        queue = queue.then(() => refreshProfile(store, oldProfile, "import"));

        api.events.emit("profile-will-change", current, enqueue);

        if (current === undefined) {
          log("info", "switched to no profile");
          confirmProfile(undefined, undefined);
          return queue;
        }

        sanitizeProfile(store, profile);

        // Cross-game: skip the outgoing profile and a last-active incoming one; deploy the
        // incoming game's pending last-active profile first.
        const switchesGame = oldProfile !== undefined && oldProfile.gameId !== profile.gameId;
        const lastActiveId = lastActiveProfileForGame(state, profile.gameId);
        const pendingId =
          switchesGame && current !== lastActiveId && needToDeployForGame(state, profile.gameId)
            ? lastActiveId
            : undefined;
        const prevId = switchesGame ? undefined : prev;
        const nextId = switchesGame && current === lastActiveId ? undefined : current;

        return PromiseBB.resolve(
          withTrackedActivity(
            "vortex.profile-management",
            "profile.switch",
            {
              "profile.from": prev,
              "profile.to": current,
              "profile.gameId": profile?.gameId,
            },
            () =>
              queue
                .then(() => {
                  if (pendingId === undefined) {
                    return undefined;
                  }
                  return deploy(api, pendingId, ProfileSwitchStep.PendingProfile).then(() =>
                    refreshProfile(store, profileById(api.getState(), pendingId), "import"),
                  );
                })
                .then(() => {
                  log("debug", "starting refresh profile export");
                  return refreshProfile(store, profile, "export");
                })
                // ensure the old profile is synchronised before we switch, otherwise me might
                // revert some changes
                .then(() => deploy(api, prevId, ProfileSwitchStep.PreviousProfile))
                .then(() => deploy(api, nextId, ProfileSwitchStep.NextProfile))
                .then(() => {
                  const prof = profileById(api.store.getState() as IState, current);
                  if (prof === undefined) {
                    return PromiseBB.reject(
                      new ProcessCanceled(
                        "Profile was deleted during deployment. " +
                          "Why would you do something like that???",
                      ),
                    );
                  }

                  api.store.dispatch(setProgress("profile", "deploying", undefined, undefined));
                  const gameId = profile !== undefined ? profile.gameId : undefined;
                  log("info", "switched to profile", { gameId, current });
                  confirmProfile(gameId, current);
                  return null;
                }),
          ),
        );
      })
      .catch((err) => {
        cancelSwitch();
        return PromiseBB.reject(err);
      })
      .catch(isSwitchDeployFailure, (err: VortexError) => {
        // the deployment already reported its own error in detail
        showError(store.dispatch, "Failed to set profile", err.message, {
          id: PROFILE_SWITCH_FAILED_NOTIFICATION_ID,
          allowReport: false,
          actions:
            prev === undefined
              ? []
              : [{ title: "Switch back", action: () => store.dispatch(setNextProfile(prev)) }],
        });
      })
      .catch(ProcessCanceled, (err) => {
        showError(store.dispatch, "Failed to set profile", err.message, {
          allowReport: false,
        });
      })
      .catch(SetupError, (err) => {
        showError(store.dispatch, "Failed to set profile", err.message, {
          allowReport: false,
        });
      })
      .catch(CorruptActiveProfile, (err) => {
        // AFAICT the only way for this error to pop up is when upgrading from
        //  an ancient version of Vortex which probably had a bug in it which we
        //  fixed a long time ago. Corrupt profiles are automatically removed by
        //  our verifiers and the user will just have to create a new profile for
        //  their game - not much we can do to help him with that.
        showError(store.dispatch, "Failed to set profile", err, {
          allowReport: false,
        });
      })
      .catch(UserCanceled, () => null)
      .catch((err) => {
        showError(store.dispatch, "Failed to set profile", err);
      });
  };
}

function manageGameDiscovered(api: IExtensionApi, gameId: VortexGameId) {
  const profileId = shortid();
  // initialize the staging directory.
  // It's not great that this is here, the code would better fit into mod_management
  // but I'm not entirely sure what could happen if it's not initialized right away.
  // Since the dir has to be tagged we can't just sprinkle "ensureDir" anywhere we want
  // to access it.
  return ensureStagingDirectory(api, undefined, gameId)
    .then(() => {
      log("info", "user managing game for the first time", { gameId });
      api.store.dispatch(
        setProfile({
          id: profileId,
          gameId,
          name: "Default",
          modState: {},
          lastActivated: undefined,
        }),
      );
      api.store.dispatch(setNextProfile(profileId));
      // Opens on Browse once the switch lands; not remembered, so other games keep their page.
      api.events.emit("open-game", gameId, { page: "Browse" });
      emitGameManaged(api, gameId);
      queueGameFolderCheck(api, VortexGameId(gameId));
    })
    .catch((err) => {
      const instPath = installPathForGame(api.store.getState(), gameId);
      api.showErrorNotification("The game location doesn't exist or isn't writeable", err, {
        allowReport: false,
        message: instPath,
      });
    });
}

/** The store the user picked this game from, if they picked one while adding it. */
function pickedStore(state: IState, gameId: VortexGameId): string | undefined {
  const picked = state.session.gameMode.gameAddStore;
  return picked?.gameId === gameId ? picked.store : undefined;
}

/**
 * Runs discovery for one game. With a store the user picked the game from, discovery is
 * held to that store, and not finding the game there fails the add rather than leaving
 * it to manage whichever install was found before.
 */
export async function discoverPickedGame(
  api: IExtensionApi,
  gameId: VortexGameId,
  store: string | undefined,
): Promise<void> {
  await api.emitAndAwait("discover-game", gameId, store);

  // A game without its extension isn't discovered at all, and goes on to be offered the
  // extension; there's nothing yet to hold to the store.
  if (store === undefined || !isGameRegistered(gameId)) {
    return;
  }

  const found = api.getState().settings.gameMode.discovered[gameId];
  // A path no store claims is kept by discovery, so it has no store to compare.
  if (found?.path === undefined || (found.store !== undefined && found.store !== store)) {
    throw new VortexError(`"${gameId}" was not found in the game store "${store}"`, {
      kind: "game-not-found",
      gameId,
    });
  }
}

/**
 * Offers to download the extension that provides a game, and restarts into it once it is
 * installed. `store` is the store the user picked the game from, which the restart is held to.
 */
function offerGameExtension(
  api: IExtensionApi,
  extension: IExtensionDownloadInfo,
  store: string | undefined,
): PromiseBB<void> {
  return api
    .showDialog(
      "question",
      "Game support not installed",
      {
        text:
          "Support for this game is provided through an extension. To use it you have to " +
          "download that extension and restart Vortex.",
      },
      [
        { label: "Cancel" },
        {
          label: "Download",
          action: () => {
            api.store.dispatch(
              setUIBlocker(
                "installing-game",
                "download",
                "Installing Game, Vortex will restart upon completion.",
                true,
              ),
            );

            api.ext
              .ensureLoggedIn()
              .then(() => api.emitAndAwait("install-extension", extension))
              .then((results: boolean[]) => {
                if (results.includes(true)) {
                  relaunch(
                    store !== undefined
                      ? ["--game", extension.name, "--game-store", store]
                      : ["--game", extension.name],
                  );
                }
              })
              .finally(() => {
                api.store.dispatch(clearUIBlocker("installing-game"));
              })
              .catch((err) => {
                if (err instanceof UserCanceled) {
                  return PromiseBB.resolve();
                }

                const allowReport =
                  !(err instanceof ProcessCanceled) &&
                  !(err instanceof ServiceTemporarilyUnavailable);
                api.showErrorNotification("Log-in failed", err, {
                  id: "failed-get-nexus-key",
                  allowReport,
                });
              });
          },
        },
      ],
    )
    .then(() => PromiseBB.resolve());
}

function manageGameUndiscovered(api: IExtensionApi, gameId: VortexGameId): PromiseBB<void> {
  let state: IState = api.store.getState();
  // read now: the add that recorded it clears it as soon as this returns, and the
  // download below runs on after that
  const store = pickedStore(state, gameId);
  const knownGames = state.session.gameMode.known;
  const gameStored = knownGames.find((game) => game.id === gameId);

  if (gameStored === undefined) {
    // a game with a stub names the extension that provides it
    const extension = getGameStubDownloadInfo(gameId);
    if (extension === undefined) {
      throw new ProcessCanceled(`Invalid game id "${gameId}"`);
    }

    return offerGameExtension(api, extension, store);
  }

  return api
    .showDialog(
      "question",
      "Game not discovered",
      {
        text:
          '"{{gameName}}" hasn\'t been automatically discovered, you will have to set the game ' +
          "folder manually.",
        parameters: {
          gameName: gameStored.name,
        },
      },
      [{ label: "Continue" }],
    )
    .then(
      () =>
        new PromiseBB((resolve, reject) => {
          api.events.emit("manually-set-game-location", gameId, (err: Error) => {
            if (err !== null) {
              return reject(err);
            }
            return resolve();
          });
        }),
    )
    .then(() => {
      state = api.store.getState();

      const discovered = state.settings.gameMode.discovered[gameId];
      if (discovered?.path === undefined) {
        // this probably means the "manually set location" was canceled
        return PromiseBB.resolve();
      }

      return manageGameDiscovered(api, gameId);
    })
    .catch((err) => {
      if (!(err instanceof UserCanceled) && !(err instanceof ProcessCanceled)) {
        api.showErrorNotification("Failed to manage game", err);
      }
      return;
    });
}

function manageGame(api: IExtensionApi, gameId: VortexGameId): PromiseLike<void> {
  const state = api.store.getState() as IState;
  const profiles = state.persistent.profiles || {};

  // Discovery state outlives the registering extension. If the extension
  // didn't load (missing dependency, exception, disabled, uninstalled with
  // only its stub left) activating would create an orphan profile.
  if (
    state.settings.gameMode?.discovered?.[gameId]?.path !== undefined &&
    isGameRegistered(gameId)
  ) {
    const profile = Object.values(profiles).find((prof) => prof.gameId === gameId);
    if (profile !== undefined) {
      return activateGame(api.store, gameId);
    } else {
      return manageGameDiscovered(api, gameId);
    }
  } else {
    return manageGameUndiscovered(api, gameId);
  }
}

/**
 * What Manage does on the tile of a game: the Tier 0 opt-in for a game nothing provides an
 * extension for, discovery held to the store the user picked it from, then managing it.
 */
function manageTile(api: IExtensionApi, gameId: VortexGameId): Promise<void> {
  // Managing a game nothing provides an extension for is the Tier 0 opt-in; the
  // game has to be registered before discovery, whose path resolution reads the
  // synthesized game's queryArgs. Any other Manage behaves exactly as before.
  const tierZero =
    FlagService.instance?.getFlag("vortex-tier-0-game-support") !== undefined
      ? tierZeroEntry(api.getState(), gameId)
      : undefined;

  const registerStep =
    tierZero !== undefined
      ? confirmTierZero(api).then(() => api.emitAndAwait("register-tier-zero-game", tierZero))
      : Promise.resolve();

  // what the user picked the game from, which discovery is held to
  const store = pickedStore(api.getState(), gameId);

  return registerStep
    .then(() => discoverPickedGame(api, gameId, store))
    .then(() => {
      const state = api.getState();
      // Mirrors the guard in manageGame: discovery can outlive the
      // registering extension.
      const manageFunc =
        state.settings.gameMode.discovered[gameId]?.path !== undefined && isGameRegistered(gameId)
          ? manageGameDiscovered
          : manageGameUndiscovered;

      return Promise.resolve(manageFunc(api, gameId));
    });
}

function removeProfileImpl(api: IExtensionApi, profileId: string) {
  const { store } = api;
  const state = api.getState();
  const { profiles } = state.persistent;
  log("info", "user removing profile", { id: profileId });

  if (profiles[profileId] === undefined) {
    // nothing to do
    return PromiseBB.resolve();
  }

  const currentProfile = activeProfile(state);

  store.dispatch(willRemoveProfile(profileId));
  if (profileId === currentProfile?.id) {
    store.dispatch(setNextProfile(undefined));
  }

  return fs
    .removeAsync(profilePath(profiles[profileId]))
    .catch((err) => (err.code === "ENOENT" ? PromiseBB.resolve() : PromiseBB.reject(err)))
    .then(() => {
      const gameMode = profiles[profileId].gameId;
      const lastProfileId = lastActiveProfileForGame(state, gameMode);
      if (profileId === lastProfileId) {
        store.dispatch(clearLastActiveProfile(gameMode));
      }
      store.dispatch(removeProfile(profileId));
    })
    .catch((err) => {
      api.showErrorNotification("Failed to remove profile", err, {
        allowReport: err.code !== "EPERM",
      });
    });
}

function removeMod(api: IExtensionApi, gameId: string, modId: string): PromiseBB<void> {
  return new PromiseBB((resolve, reject) => {
    api.events.emit(
      "remove-mod",
      gameId,
      modId,
      (err) => {
        if (err) {
          reject(err);
        } else {
          resolve();
        }
      },
      { reason: "stop_managing_game" },
    );
  });
}

function unmanageGame(
  api: IExtensionApi,
  gameId: VortexGameId,
  gameName?: string,
): PromiseBB<void> {
  const state = api.getState();
  const game = getGame(gameId);
  const { mods, profiles } = state.persistent;
  const profileIds = Object.keys(profiles).filter(
    (profileId) => profiles[profileId]?.gameId === gameId,
  );

  let message: string;

  if (profileIds.length > 1 || profiles[profileIds[0]]?.name !== "Default") {
    message = profileIds.map((id) => profiles[id]?.name || id).join("\n");
  }

  return api
    .showDialog(
      "info",
      "Confirm Removal",
      {
        bbcode:
          "This will uninstall all mods managed by vortex and delete all profiles " +
          'for "{{gameName}}", ' +
          "potentially including associated savegames, ini files and everything else Vortex " +
          "stores per-profile." +
          "[br][/br][br][/br]" +
          "[style=dialog-danger-text]This is irreversible and we will not warn again, continue only if " +
          "you're sure this is what you want![/style]",
        message,
        parameters: {
          gameName: game?.name ?? gameName ?? String(api.translate("<Missing game>")),
        },
      },
      [{ label: "Cancel" }, { label: "Delete profiles" }],
    )
    .then((result) => {
      if (result.action === "Delete profiles") {
        return purgeMods(api, gameId, true)
          .then(() =>
            PromiseBB.map(Object.keys(mods[gameId] ?? {}), (modId) =>
              removeMod(api, gameId, modId),
            ),
          )
          .then(() => PromiseBB.map(profileIds, (profileId) => removeProfileImpl(api, profileId)))
          .then(() => {
            emitGameUnmanaged(api, gameId);
            // tear-down runs without the flag: un-managing is the cleanup path,
            // it has to work no matter what the feature flag says
            const tierZeroNumericId = tierZeroGameFor(state, gameId)?.gameId;
            if (tierZeroNumericId !== undefined) {
              void api.emitAndAwait("remove-tier-zero-game", tierZeroNumericId);
            }
          })
          .catch((err) => {
            if (err instanceof UserCanceled) {
              return PromiseBB.resolve();
            }
            throw err;
          })
          .catch((err) => {
            const isSetupError = err instanceof NoDeployment || err instanceof TemporaryError;
            if (isSetupError) {
              api.showDialog(
                "error",
                "Failed to purge",
                {
                  text:
                    "Failed to purge mods deployed for this game. To ensure there are no " +
                    "leftovers before Vortex stops managing the game, please solve any " +
                    "setup problems for the game first.",
                },
                [{ label: "Close" }],
              );
              return;
            } else {
              api.showErrorNotification("Failed to stop managing game", err, {
                allowReport: !(err instanceof ProcessCanceled),
              });
            }
          });
      } else {
        return PromiseBB.resolve();
      }
    });
}

function addDescriptionFeature() {
  profileFeatures.push({
    id: "profile-description",
    type: "text",
    icon: "edit",
    label: "Description",
    description: "Describe your profile",
    supported: () => true,
    namespace: "default",
  });
}

function init(context: IExtensionContext): boolean {
  context.registerReducer(["persistent", "profiles"], profilesReducer);
  context.registerReducer(["settings", "profiles"], settingsReducer);
  context.registerReducer(["session", "profileTransfer"], transferSetupReducer);

  context.registerMainPage("profile", "Profiles", ProfileView, {
    hotkey: "P",
    group: "global",
    isClassicOnly: true,
    visible: () =>
      activeGameId(context.api.store.getState()) !== undefined &&
      context.api.store.getState().settings.interface.profilesVisible,
    props: () => ({ features: profileFeatures }),
  });

  context.registerMainPage("profile", "Profiles", ProfileView, {
    priority: 70,
    id: "game-profiles",
    hotkey: "P",
    group: "per-game",
    isModernOnly: true,
    visible: () =>
      activeGameId(context.api.store.getState()) !== undefined &&
      context.api.store.getState().settings.interface.profilesVisible,
    props: () => ({ features: profileFeatures }),
  });

  context.registerAction(
    "game-unmanaged-buttons",
    50,
    "activate",
    {
      noCollapse: true,
    },
    "Manage",
    (instanceIds: string[]) => {
      const state = context.api.getState();
      // The tile of a game nothing is registered for carries the extension the catalog has for
      // it, recorded when it was clicked. There is no game to manage yet, only the extension.
      const { gameAddExtension } = state.session.gameMode;

      (gameAddExtension !== null
        ? Promise.resolve(
            offerGameExtension(
              context.api,
              gameAddExtension,
              state.session.gameMode.gameAddStore?.store,
            ),
          )
        : manageTile(context.api, VortexGameId(instanceIds[0]))
      )
        .catch((err) => {
          if (!(err instanceof UserCanceled)) {
            // a game missing from the store the user picked isn't a bug to report
            context.api.showErrorNotification("Failed to manage game", err, {
              allowReport: !(err instanceof VortexError && err.data.kind === "game-not-found"),
            });
          }
        })
        .finally(() => {
          context.api.store.dispatch(clearGameAddStore());
        });
    },
  );

  context.registerAction(
    "game-managed-buttons",
    50,
    "activate",
    {
      noCollapse: true,
    },
    "Activate",
    (instanceIds: string[]) => {
      const gameId = instanceIds[0];
      const state = context.api.getState();

      let gameVersion = "";
      let extensionVersion = "";
      let gameProfileCount = 1;

      if (gameId) {
        const game = getGame(gameId);
        extensionVersion = game.version;
        game.getInstalledVersion(discoveryByGame(state, gameId)).then((value) => {
          gameVersion = value;
        });
        gameProfileCount = Object.values(state.persistent.profiles).filter((profile) => {
          return profile.gameId === gameId;
        }).length;
      }

      const profileData = {
        gameId: gameId,
        gameVersion: gameVersion,
        extensionVersion: extensionVersion,
        gameProfileCount: gameProfileCount,
      };

      log("info", "activate profile", profileData);

      activateGame(context.api.store, gameId).catch((err) => {
        if (!(err instanceof UserCanceled)) {
          context.api.showErrorNotification("Failed to activate game", err);
        }
      });
    },
    (instanceIds: string[]) => activeGameId(context.api.getState()) !== instanceIds[0],
  );

  context.registerProfileFile = (
    gameId: string,
    filePath: string | (() => PromiseLike<string[]>),
  ) => {
    if (profileFiles[gameId] === undefined) {
      profileFiles[gameId] = [];
    }
    profileFiles[gameId].push(filePath);
  };

  context.registerAction(
    "game-managed-buttons",
    150,
    "delete",
    {},
    "Stop Managing",
    (instanceIds: string[]) => {
      unmanageGame(context.api, VortexGameId(instanceIds[0]));
    },
  );

  context.registerProfileFeature = (
    featureId: string,
    type: string,
    icon: string,
    label: string,
    description: string,
    supported: () => boolean,
    extPath?: string,
    extInfo?: Partial<IRegisteredExtension>,
  ) => {
    profileFeatures.push({
      id: featureId,
      type,
      icon,
      label,
      description,
      supported,
      namespace: extInfo?.namespace,
    });
  };

  context.registerActionCheck("SET_NEXT_PROFILE", (state: IState, action: any) => {
    const { profileId } = action.payload;
    // Only clear notifications on a real transition between two
    // different profiles. Startup restores SET_NEXT_PROFILE from
    // undefined, and re-activation targets the current profile; both
    // would otherwise wipe warnings the user hasn't yet seen.
    const activeProfileId = state.settings.profiles.activeProfileId;
    if (profileId !== undefined && activeProfileId !== undefined && activeProfileId !== profileId) {
      context.api.dismissAllNotifications();
    }
    if (profileId === undefined) {
      // resetting must always work
      return undefined;
    }

    const profile = state.persistent.profiles[profileId];
    if (profile === undefined) {
      return "Tried to activate unknown profile";
    }

    if (
      getSafe(state, ["settings", "gameMode", "discovered", profile.gameId, "path"], undefined) ===
      undefined
    ) {
      return "Can't enable profile because game wasn't discovered";
    }

    return undefined;
  });

  context.registerAPI(
    "unmanageGame",
    (gameId: string, gameName?: string) =>
      unmanageGame(context.api, VortexGameId(gameId), gameName),
    {},
  );

  // ensure the current profile is always set to a valid value on startup and
  // when changing the game mode
  context.once(() => {
    const store = context.api.store;

    addDescriptionFeature();

    context.api.events.on("activate-game", (gameId: string) => {
      activateGame(store, gameId).catch((err) => {
        if (!(err instanceof UserCanceled)) {
          context.api.showErrorNotification("Failed to activate game", err);
        }
      });
    });

    // promise used to ensure a new profile switch can't be started before the last one
    // is complete
    let finishProfileSwitch: () => void;

    context.api.onStateChange(
      ["settings", "profiles", "nextProfileId"],
      genOnProfileChange(context.api, (callback: () => void) => (finishProfileSwitch = callback)),
    );

    context.api.onStateChange(
      ["settings", "profiles", "activeProfileId"],
      (prev: string, current: string) => {
        context.api.events.emit("profile-did-change", current);
        if (finishProfileSwitch !== undefined) {
          finishProfileSwitch();
        }
      },
    );

    // Handle --profile and --game command line arguments.
    // This runs directly in once() rather than via onStateChange because
    // gamemode_management's once() (which dispatches setKnownGames) runs
    // before profile_management's once(), so the state change would be missed.
    // But the data we need from the state (the known games and the command line arguments)
    // Should be available by the time this runs.
    {
      const state: IState = store.getState();
      const { commandLine } = state.session.base;
      const known: IGameStored[] = state.session.gameMode.known;
      if (commandLine.profile !== undefined) {
        const profile: IProfile = getSafe(
          state,
          ["persistent", "profiles", commandLine.profile],
          undefined,
        );

        if (profile !== undefined) {
          context.api.store.dispatch(setNextProfile(profile.id));
        } else {
          log(
            "warn",
            "profile cmdline argument detected - but profile is missing",
            commandLine.profile,
          );
        }
      } else if (commandLine.game !== undefined && known.length > 0) {
        const game = knownGameForName(state, commandLine.game);

        if (game !== undefined) {
          // Wait for discovery to populate before deciding undiscovered vs
          // discovered; otherwise this races the fire-and-forget
          // startQuickDiscovery in gamemode_management.once() and pops the
          // "Game not discovered" dialog even though discovery would have
          // succeeded.
          const gameId = VortexGameId(game.id);
          discoverPickedGame(context.api, gameId, commandLine.gameStore)
            .then(() => manageGame(context.api, gameId))
            .catch((err) => {
              context.api.showErrorNotification("Failed to manage game", err, {
                allowReport: !(err instanceof VortexError && err.data.kind === "game-not-found"),
              });
            })
            .finally(() => {
              // a cancelled dialog resolves like a started switch does, so ask the state
              const { nextProfileId } = context.api.getState().settings.profiles;
              if (profileById(context.api.getState(), nextProfileId)?.gameId !== gameId) {
                dropLaunchRequest(context.api);
              }
            });
        } else {
          log("warn", "game specified on command line not found", {
            game: commandLine.game,
          });
        }
      }
    }

    context.api.onStateChange(
      ["persistent", "profiles"],
      (prev: { [profileId: string]: IProfile }, current: { [profileId: string]: IProfile }) => {
        Object.keys(current).forEach((profileId) => {
          if (prev[profileId] === current[profileId]) {
            return;
          }

          const profile = current[profileId];

          const prevState = getSafe(prev, [profileId, "modState"], {});
          const currentState = getSafe(current, [profileId, "modState"], {});

          if (prevState !== currentState) {
            const mods = context.api.getState().persistent.mods[profile.gameId];
            Object.keys(currentState).forEach((modId) => {
              const isEnabled = getSafe(currentState, [modId, "enabled"], false);
              const wasEnabled = getSafe(prevState, [modId, "enabled"], false);

              if (isEnabled !== wasEnabled && mods[modId] !== undefined) {
                context.api.events.emit(
                  isEnabled ? "mod-enabled" : "mod-disabled",
                  profileId,
                  modId,
                );
              }
            });
          }
        });
      },
    );
    {
      const state: IState = store.getState();

      const initProfile = activeProfile(state);
      refreshProfile(store, initProfile, "import")
        .then(() => {
          const { commandLine } = state.session.base;
          if (
            initProfile !== undefined &&
            commandLine?.profile === undefined &&
            commandLine?.game === undefined
          ) {
            // Re-read state: gamemode_management's startup discovery pass
            // (startQuickDiscovery → removeDisappearedGames) runs in parallel
            // and may have just cleared the active game's discovery if its
            // folder is no longer on disk. Emitting profile-did-change for a
            // game with no discovery causes downstream handlers to call into
            // path.join(undefined, ...). The manual-switch path already
            // refuses this state in genOnProfileChange; do the same here.
            const currentState: IState = store.getState();
            const discovery = currentState.settings.gameMode.discovered[initProfile.gameId];
            if (discovery?.path === undefined) {
              showError(
                store.dispatch,
                "Game is no longer discoverable, please go to the games page and scan for, or " +
                  "manually select the game folder.",
                initProfile.gameId,
                { allowReport: false },
              );
              store.dispatch(setCurrentProfile(undefined, undefined));
              store.dispatch(setNextProfile(undefined));
              if (finishProfileSwitch !== undefined) {
                finishProfileSwitch();
              }
              return null;
            }
            context.api.events.emit("profile-did-change", initProfile.id);
          }
          return null;
        })
        .catch((err: Error) => {
          if (!(err instanceof UserCanceled)) {
            const allowReport = !(err instanceof CorruptActiveProfile);
            showError(store.dispatch, "Failed to set profile", err, {
              allowReport,
            });
          }
          store.dispatch(setCurrentProfile(undefined, undefined));
          store.dispatch(setNextProfile(undefined));
          if (finishProfileSwitch !== undefined) {
            finishProfileSwitch();
          }
        });

      const { activeProfileId, nextProfileId } = state.settings.profiles;
      if (nextProfileId !== activeProfileId) {
        log("warn", "started with a profile change in progress");

        // ensure the new profile is valid and the corresponding game is
        // discovered
        if (truthy(activeProfileId) && state.persistent.profiles[activeProfileId] !== undefined) {
          const profile = state.persistent.profiles[activeProfileId];
          const discovery = discoveryByGame(state, profile.gameId);
          if (discovery?.path !== undefined) {
            store.dispatch(setNextProfile(activeProfileId));
          } else {
            store.dispatch(setNextProfile(undefined));
          }
        } else {
          store.dispatch(setNextProfile(undefined));
        }
      }

      // it's important we stop managing a game if it's no longer discovered
      // because that can cause problems all over the application
      if (truthy(activeProfileId)) {
        const profile = state.persistent.profiles[activeProfileId];
        const discovery = state.settings.gameMode.discovered[profile?.gameId];
        if (profile !== undefined && discovery?.path === undefined) {
          log("info", "active game no longer discovered, deactivate");
          store.dispatch(setNextProfile(undefined));
        }
      }

      // --profile may have been refused, or overridden by the checks above
      const requestedProfileId = state.session.base.commandLine.profile;
      if (
        requestedProfileId !== undefined &&
        (store.getState() as IState).settings.profiles.nextProfileId !== requestedProfileId
      ) {
        dropLaunchRequest(context.api);
      }
    }
  });

  context.registerDialog("profile-transfer-connector", Connector);
  context.registerDialog("transfer-dialog-settings", TransferDialog);

  return true;
}

export default init;

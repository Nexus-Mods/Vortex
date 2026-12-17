import type * as Redux from "redux";

import * as actions from "../../actions";
import type { IMod } from "../../extensions/mod_management/types/IMod";
import renderModName, { type INameOptions } from "../../extensions/mod_management/util/modName";
import type { IDialogResult } from "../../types/IDialog";
import type { IExtensionApi } from "../../types/IExtensionContext";
import { ProcessCanceled, UserCanceled } from "../../util/CustomErrors";
import * as selectors from "../../util/selectors";
import { getSafe } from "../../util/storeHelper";
import { batchDispatch } from "../../util/util";
import { MOD_TYPE } from "./constants";
import { createCollectionFromProfile } from "./util/createCollectionFromProfile";
import { showQuickCollectionRestrictionsDialog } from "./util/showQuickCollectionRestrictionsDialog";
import { uploadCollection } from "./util/uploadCollection";
import { workshopCollectionRules } from "./util/workshop_collection_rules/workshopCollectionRules";

export async function initFromProfile(api: IExtensionApi, profileId?: string) {
  try {
    let forcedName: string;
    const isQuickCollection = profileId === undefined;
    if (isQuickCollection && selectors.activeProfile(api.getState()) === undefined) {
      // Should never happen - quick collection button shouldn't even appear if there's no active profile
      //  but lets just put this here.
      throw new ProcessCanceled("No active profile");
    } else if (isQuickCollection) {
      profileId = selectors.activeProfile(api.getState()).id;
      await showQuickCollectionRestrictionsDialog(api);
      forcedName = `My mods: ${new Date().toLocaleDateString("en-GB", {
        day: "2-digit",
        month: "short",
        year: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      })}`;
    }

    const { id, name, updated, wantsToUpload } = await createCollectionFromProfile(
      api,
      profileId,
      forcedName,
    );
    if (isQuickCollection) {
      const state = api.getState();
      const activeGameId = selectors.activeGameId(state);
      const mods: { [modId: string]: IMod } = getSafe(
        state,
        ["persistent", "mods", activeGameId],
        {},
      );
      const hasRules = (mods[id]?.rules ?? []).length > 0;
      if (!hasRules) {
        await api.showDialog(
          "error",
          "Collection is empty",
          {
            text:
              "The generated quick collection is empty. Please ensure the Nexus Mods sourced mods you want to include are " +
              "enabled and deployed.",
          },
          [{ label: "Close" }],
        );
        return;
      }
    }

    api.store.dispatch(actions.setModEnabled(profileId, id, true));
    if (wantsToUpload) {
      await uploadCollection(api, profileId, id);
    }
    api.sendNotification({
      type: "success",
      id: "collection-created",
      title: updated ? "Collection updated" : "Collection created",
      message: name,
      // No displayMS: it has an Edit action, so it stays in notifications until the
      // user clicks Edit or dismisses it, even if they were elsewhere during the upload.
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
  } catch (err) {
    if (!(err instanceof UserCanceled)) {
      throw err;
    }
  }
}

export function addCollectionCondition(api: IExtensionApi, instanceIds: string[]) {
  const state = api.getState();
  const gameId = selectors.activeGameId(state);
  const mods = state.persistent.mods[gameId];

  return (
    workshopCollectionRules(mods).find((ruleSet) => {
      // only offer the option if there is at least one mod not assigned to a collection
      return (
        instanceIds.find(
          (modId) => !!mods[modId] && mods[modId].type !== MOD_TYPE && !ruleSet.has(modId),
        ) !== undefined
      );
    }) !== undefined
  );
}

export function removeCollectionCondition(api: IExtensionApi, instanceIds: string[]) {
  const state = api.getState();
  const gameId = selectors.activeGameId(state);
  const mods = state.persistent.mods[gameId];
  return (
    workshopCollectionRules(mods).find((ruleSet) => {
      // only offer the option if there is at least one mod assigned to a collection
      return instanceIds.find((modId) => !!mods[modId] && ruleSet.has(modId)) !== undefined;
    }) !== undefined
  );
}

// a mod without attributes has no name, so show its id instead
function nameOrId(mods: { [modId: string]: IMod }, modId: string, options?: INameOptions): string {
  return renderModName(mods[modId], options) ?? modId;
}

export function alreadyIncluded(rules, modId): boolean {
  return rules?.find?.((rule) => rule.reference.id === modId) !== undefined;
}

export function addCollectionAction(api: IExtensionApi, instanceIdsIn: string[]) {
  const state = api.getState();
  const gameId = selectors.activeGameId(state);

  const mods = state.persistent.mods[gameId];

  // Not sure why this would happen but maybe if the table uses a cache
  const instanceIds = instanceIdsIn.filter((modId) => mods[modId] !== undefined);

  const filtered = instanceIds.filter((modId) => mods[modId].type !== MOD_TYPE);

  const collections = Object.keys(mods).filter((collectionId) => {
    if (mods[collectionId].type !== MOD_TYPE || mods[collectionId].attributes?.editable !== true) {
      return false;
    }

    const rules = mods[collectionId].rules ?? [];

    // only offer the option if there is at least one mod selected that is not
    // already in that collection
    return filtered.find((modId) => !alreadyIncluded(rules, modId)) !== undefined;
  });

  const sortAlphabetically = (modIds: string[]) => {
    const temp = [...modIds];
    temp.sort((a, b) => {
      const modA = nameOrId(mods, a).toLowerCase();
      const modB = nameOrId(mods, b).toLowerCase();
      return modA.localeCompare(modB);
    });
    return temp;
  };
  return api
    .showDialog(
      "question",
      "Add Mods to Collection",
      {
        text: "Choose which collection you want the selected mods to be added",
        message: sortAlphabetically(filtered)
          .map((modId) => nameOrId(mods, modId, { version: true, variant: true }))
          .join("\n"),
        choices: sortAlphabetically(collections).map((modId, idx) => ({
          id: modId,
          text: nameOrId(mods, modId),
          value: idx === 0,
        })),
      },
      [{ label: "Cancel" }, { label: "Add" }],
    )
    .then((result: IDialogResult) => {
      if (result.action === "Add") {
        const collectionId = Object.keys(result.input).find((target) => result.input[target]);
        if (mods[collectionId] === undefined) {
          // not entirely sure how this could happen
          return;
        }
        const rules = mods[collectionId].rules ?? [];
        batchDispatch(
          api.store,
          filtered.reduce((prev: Redux.Action[], modId: string) => {
            if (!alreadyIncluded(rules, modId) && mods[modId].type !== MOD_TYPE) {
              prev.push(
                actions.addModRule(gameId, collectionId, {
                  type: "requires",
                  reference: {
                    id: modId,
                  },
                }),
              );
            }
            return prev;
          }, []),
        );
      }
    });
}

export function removeCollectionAction(api: IExtensionApi, instanceIdsIn: string[]) {
  const state = api.getState();
  const gameId = selectors.activeGameId(state);
  const mods = state.persistent.mods[gameId];

  // a row that's only downloaded has no mod entry
  const instanceIds = instanceIdsIn.filter((modId) => mods[modId] !== undefined);
  const collections = Object.keys(mods).filter((collectionId) => {
    if (mods[collectionId].type !== MOD_TYPE || mods[collectionId].attributes?.editable !== true) {
      return false;
    }

    const rules = mods[collectionId].rules ?? [];

    // only offer the option if there is at least one mod assigned to a collection
    return instanceIds.find((modId) => alreadyIncluded(rules, modId)) !== undefined;
  });

  return api
    .showDialog(
      "question",
      "Remove Mods from Collection",
      {
        text: "Please select the (modifiable) collection to remove the mods from",
        message: instanceIds.map((modId) => nameOrId(mods, modId)).join("\n"),
        choices: collections.map((modId, idx) => ({
          id: modId,
          text: nameOrId(mods, modId),
          value: idx === 0,
        })),
      },
      [{ label: "Cancel" }, { label: "Remove" }],
    )
    .then((result: IDialogResult) => {
      if (result.action === "Remove") {
        const collectionId = Object.keys(result.input).find((target) => result.input[target]);
        if (mods[collectionId] === undefined) {
          return;
        }
        const rules = mods[collectionId].rules ?? [];

        batchDispatch(
          api.store,
          instanceIds.reduce((prev: Redux.Action[], modId: string) => {
            const ruleToRemove = rules.find((rule) => rule.reference.id === modId);
            if (ruleToRemove !== undefined) {
              prev.push(actions.removeModRule(gameId, collectionId, ruleToRemove));
            }
            return prev;
          }, []),
        );
      }
    });
}

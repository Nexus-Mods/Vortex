import type { IExtensionApi } from "../../../../types/IExtensionContext";
import { userInfo } from "../../../nexus_integration/selectors";
import type { IMod } from "../../types/IMod";
import {
  collectionNamesByMod,
  ignorePinnedCollectionRules,
  isOwnCollection,
} from "../collection_membership/collectionMembership";
import { askCollectionUpdate } from "../collection_update_prompt/collectionUpdatePrompt";

// The user's own collections are left out: their curator is the one updating.
const modsToWarnAbout = (api: IExtensionApi, gameId: string): { [modId: string]: IMod } => {
  const state = api.getState();
  const userId = userInfo(state)?.userId;
  return Object.fromEntries(
    Object.entries(state.persistent.mods[gameId] ?? {}).filter(
      ([, mod]) => !isOwnCollection(mod, userId),
    ),
  );
};

const approve = (api: IExtensionApi, gameId: string, modIds: string[]): string[] => {
  ignorePinnedCollectionRules(api, gameId, modIds);
  return modIds;
};

/**
 * Asks the user to confirm updating a mod that belongs to another curator's collections. Resolves
 * true when it belongs to none, or when they choose to update anyway. Either way the update
 * ignores the collections' pins on its version.
 */
export async function confirmCollectionModUpdate(
  api: IExtensionApi,
  gameId: string,
  modId: string,
): Promise<boolean> {
  const collectionNames = collectionNamesByMod(modsToWarnAbout(api, gameId), [modId])[modId];
  const confirmed =
    collectionNames === undefined ||
    (await askCollectionUpdate({ kind: "single", collectionNames })) === "all";
  if (confirmed) {
    approve(api, gameId, [modId]);
  }
  return confirmed;
}

/**
 * Narrows a batch update to what the user is happy to update. A batch with no mods in another
 * curator's collections passes straight through. Otherwise the user chooses between updating
 * everything, only the mods outside those collections, or nothing. Resolves with the ids to
 * update, empty when they cancel. The collections' pins on the versions of those ids are ignored.
 *
 * Collection revision updates never come through here: they run through the collection's own
 * install flow, which the curator controls.
 */
export async function selectModsToUpdate(
  api: IExtensionApi,
  gameId: string,
  modIds: string[],
): Promise<string[]> {
  const memberships = collectionNamesByMod(modsToWarnAbout(api, gameId), modIds);
  if (Object.keys(memberships).length === 0) {
    return approve(api, gameId, modIds);
  }

  const nonCollectionModIds = modIds.filter((modId) => memberships[modId] === undefined);

  const choice = await askCollectionUpdate({
    kind: "batch",
    collectionNames: Array.from(new Set(Object.values(memberships).flat())),
    hasNonCollectionMods: nonCollectionModIds.length > 0,
  });

  switch (choice) {
    case "all":
      return approve(api, gameId, modIds);
    case "non-collection":
      return approve(api, gameId, nonCollectionModIds);
    default:
      return [];
  }
}

import type { VortexGameId } from "@vortex/shared";

import type { IExtensionApi } from "../../../../types/IExtensionContext";
import type { IMod } from "../../types/IMod";
import {
  collectionNamesByMod,
  ignorePinnedCollectionRules,
  ownsCollection,
} from "../collection_membership/collectionMembership";
import { askCollectionUpdate } from "../collection_update_prompt/collectionUpdatePrompt";

// The user's own collections are left out: their curator is the one updating.
const modsToWarnAbout = (api: IExtensionApi, gameId: VortexGameId): { [modId: string]: IMod } => {
  const state = api.getState();
  return Object.fromEntries(
    Object.entries(state.persistent.mods[gameId] ?? {}).filter(
      ([, mod]) => !ownsCollection(state, mod),
    ),
  );
};

const chooseModsToUpdate = async (
  modIds: string[],
  memberships: { [modId: string]: string[] },
): Promise<string[]> => {
  if (Object.keys(memberships).length === 0) {
    return modIds;
  }

  const nonCollectionModIds = modIds.filter((modId) => memberships[modId] === undefined);

  const choice = await askCollectionUpdate({
    kind: "batch",
    collectionNames: Array.from(new Set(Object.values(memberships).flat())),
    hasNonCollectionMods: nonCollectionModIds.length > 0,
  });

  switch (choice) {
    case "all":
      return modIds;
    case "non-collection":
      return nonCollectionModIds;
    default:
      return [];
  }
};

/**
 * Asks the user to confirm updating a mod that belongs to another curator's collections. Resolves
 * true when it belongs to none, or when they choose to update anyway. Either way the update
 * ignores other curators' collections' pins on its version; the user's own pins follow the update
 * once it installs.
 */
export async function confirmCollectionModUpdate(
  api: IExtensionApi,
  gameId: VortexGameId,
  modId: string,
): Promise<boolean> {
  const collectionNames = collectionNamesByMod(modsToWarnAbout(api, gameId), [modId])[modId];
  const confirmed =
    collectionNames === undefined ||
    (await askCollectionUpdate({ kind: "single", collectionNames })) === "all";
  if (confirmed) {
    ignorePinnedCollectionRules(api, gameId, [modId]);
  }
  return confirmed;
}

/**
 * Narrows a batch update to what the user is happy to update. A batch with no mods in another
 * curator's collections passes straight through. Otherwise the user chooses between updating
 * everything, only the mods outside those collections, or nothing. Resolves with the ids to
 * update, empty when they cancel. Other curators' collections' pins on the versions of those ids
 * are ignored; the user's own pins follow the update once it installs.
 *
 * Collection revision updates never come through here: they run through the collection's own
 * install flow, which the curator controls.
 */
export async function selectModsToUpdate(
  api: IExtensionApi,
  gameId: VortexGameId,
  modIds: string[],
): Promise<string[]> {
  const memberships = collectionNamesByMod(modsToWarnAbout(api, gameId), modIds);
  const toUpdate = await chooseModsToUpdate(modIds, memberships);
  ignorePinnedCollectionRules(api, gameId, toUpdate);
  return toUpdate;
}

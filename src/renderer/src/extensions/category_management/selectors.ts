import type { VortexGameId } from "@vortex/shared";

import type { IState } from "@/types/api";

import { activeGameId } from "../../util/selectors";
import type { ICategoryDictionary } from "./types/ICategoryDictionary";

// One shared empty dictionary, so selectors built on `allCategories` keep a stable
// input (and output) for a game with no categories.
const NO_CATEGORIES: ICategoryDictionary = Object.freeze({}) as ICategoryDictionary;

export function allCategories(state: IState): ICategoryDictionary {
  const gameMode = activeGameId(state);
  return state.persistent.categories[gameMode] ?? NO_CATEGORIES;
}

/** The active game's categories; unset until they've been fetched, unlike {@link allCategories}. */
export const knownCategories = (state: IState): ICategoryDictionary | undefined =>
  state.persistent.categories[activeGameId(state)];

/** Whether a game's categories are being fetched from Nexus Mods. */
export const isFetchingCategories = (state: IState, gameId: VortexGameId): boolean =>
  !!state.session.categories?.fetching[gameId];

/** Whether the user hides the top-level categories, as the Interface setting says. */
export const hideTopLevelCategory = (state: IState): boolean =>
  state.settings.interface?.hideTopLevelCategory ?? false;

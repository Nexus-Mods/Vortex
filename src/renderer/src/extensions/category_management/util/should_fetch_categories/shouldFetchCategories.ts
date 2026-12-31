import type { VortexGameId } from "@vortex/shared";

import type { IState } from "@/types/IState";

import { isLoggedIn } from "../../../nexus_integration/selectors";
import { isFetchingCategories } from "../../selectors";

/**
 * Whether to fetch a game's categories from Nexus Mods: none are saved, none are on their way, and
 * the user is logged in, which the fetch needs.
 */
export const shouldFetchCategories = (state: IState, gameId: VortexGameId): boolean =>
  !state.persistent.categories[gameId] && !isFetchingCategories(state, gameId) && isLoggedIn(state);

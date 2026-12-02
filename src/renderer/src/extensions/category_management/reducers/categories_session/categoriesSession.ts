import type { VortexGameId } from "@vortex/shared";

import { actionsToReducerSpec } from "../../../../reducers/builder";
import * as actions from "../../actions/categoriesSession";

/** What's under way with categories this session (session.categories). */
export interface ICategoriesSessionState {
  /** The games whose categories are being fetched from Nexus Mods. */
  fetching: Partial<Record<VortexGameId, true>>;
}

/** Reducer for session.categories. */
export const categoriesSessionReducer = actionsToReducerSpec<
  ICategoriesSessionState,
  typeof actions
>({ fetching: {} }, actions, {
  setCategoriesFetching: (state, { gameId, fetching }) => {
    const { [gameId]: _, ...others } = state.fetching;
    return { ...state, fetching: fetching ? { ...others, [gameId]: true } : others };
  },
});

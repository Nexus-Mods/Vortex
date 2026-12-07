import type { VortexGameId } from "@vortex/shared";

import { actionsToReducerSpec } from "../../../../reducers/builder";
import * as actions from "../../actions/categoriesSession";

/** What's under way with categories this session (session.categories). */
export interface ICategoriesSessionState {
  /** How many fetches of each game's categories from Nexus Mods are under way; none, no key. */
  fetching: Partial<Record<VortexGameId, number>>;
}

declare module "@/types/IState" {
  interface ISessionState {
    categories: ICategoriesSessionState;
  }
}

/** Reducer for session.categories. */
export const categoriesSessionReducer = actionsToReducerSpec<
  ICategoriesSessionState,
  typeof actions
>({ fetching: {} }, actions, {
  setCategoriesFetching: (state, { gameId, fetching }) => {
    const { [gameId]: count = 0, ...others } = state.fetching;
    const next = count + (fetching ? 1 : -1);
    return { ...state, fetching: next > 0 ? { ...others, [gameId]: next } : others };
  },
});

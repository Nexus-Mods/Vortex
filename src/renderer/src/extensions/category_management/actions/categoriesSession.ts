import type { VortexGameId } from "@vortex/shared";
import { createAction } from "redux-act";

/** Marks a game's categories as being fetched from Nexus Mods, or no longer. */
export const setCategoriesFetching = createAction(
  "SET_CATEGORIES_FETCHING",
  (gameId: VortexGameId, fetching: boolean) => ({ gameId, fetching }),
);

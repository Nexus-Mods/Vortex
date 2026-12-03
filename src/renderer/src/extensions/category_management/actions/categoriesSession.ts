import type { VortexGameId } from "@vortex/shared";
import { createAction } from "redux-act";

/** Marks a fetch of a game's categories from Nexus Mods as started, or as ended. */
export const setCategoriesFetching = createAction(
  "SET_CATEGORIES_FETCHING",
  (gameId: VortexGameId, fetching: boolean) => ({ gameId, fetching }),
);

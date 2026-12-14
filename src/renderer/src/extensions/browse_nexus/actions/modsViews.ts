import type { NexusGameDomain } from "@vortex/shared";
import { createAction } from "redux-act";

import type { IBrowseModsView } from "../reducers/mods_views/modsViews";
import type { IModViewChange } from "../util/mod_views/modViews";

/** A view, and the game whose categories a change to it is for. */
export interface IBrowseModsViewOfGame {
  /** The view's id. */
  viewId: string;
  /** The active game; other games' categories are left as they are, and all of them with none. */
  gameDomain: NexusGameDomain | undefined;
}

/**
 * Opens a view of Browse's mods, a preset's or the user's own, by id; a preset's filters go back as
 * they come, the active game's categories alone.
 */
export const selectBrowseModsView = createAction(
  "SELECT_BROWSE_MODS_VIEW",
  (payload: IBrowseModsViewOfGame) => payload,
);

/** Adds a view of the user's own, with its name, sort and filters, and opens it. */
export const addBrowseModsView = createAction(
  "ADD_BROWSE_MODS_VIEW",
  (view: IBrowseModsView) => view,
);

/** Renames a view of the user's own. */
export const renameBrowseModsView = createAction(
  "RENAME_BROWSE_MODS_VIEW",
  (viewId: string, name: string) => ({ viewId, name }),
);

/**
 * Changes how a view sorts or filters the mods: kept as a view of the user's own's unsaved changes
 * until it's updated or they're cleared, or as a preset's changes until a restart.
 */
export const setBrowseModsViewSearch = createAction(
  "SET_BROWSE_MODS_VIEW_SEARCH",
  (viewId: string, change: IModViewChange) => ({ viewId, change }),
);

/** Puts a preset's sort and filters back as they come, the active game's categories alone. */
export const resetBrowseModsView = createAction(
  "RESET_BROWSE_MODS_VIEW",
  (payload: IBrowseModsViewOfGame) => payload,
);

/** Saves a view of the user's own's unsaved changes to it, the active game's categories alone. */
export const updateBrowseModsView = createAction(
  "UPDATE_BROWSE_MODS_VIEW",
  (payload: IBrowseModsViewOfGame) => payload,
);

/** Drops a view of the user's own's unsaved changes, the active game's categories alone. */
export const clearBrowseModsViewChanges = createAction(
  "CLEAR_BROWSE_MODS_VIEW_CHANGES",
  (payload: IBrowseModsViewOfGame) => payload,
);

/** Deletes a view of the user's own. */
export const removeBrowseModsView = createAction(
  "REMOVE_BROWSE_MODS_VIEW",
  (viewId: string) => viewId,
);

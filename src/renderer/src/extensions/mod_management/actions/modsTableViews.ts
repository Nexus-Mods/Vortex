import { createAction } from "redux-act";

import type { ITableSort } from "@/ui/components/table/Table.types";

import type { IModsTableViewChanges } from "../reducers/mods_table_views/modsTableViews";
import type {
  IModsTableFilters,
  ModsTableStoredFilters,
} from "../util/mods_table_filters/modsTableFilters";

/** Opens a view of the new Mods table, by id. */
export const selectModsTableView = createAction(
  "SELECT_MODS_TABLE_VIEW",
  (viewId: string) => viewId,
);

/** Groups a view by a column's id, or "none". */
export const setModsTableViewGrouping = createAction(
  "SET_MODS_TABLE_VIEW_GROUPING",
  (viewId: string, grouping: string) => ({ viewId, grouping }),
);

/** Sorts a view by a column, one way or the other. */
export const setModsTableViewSort = createAction(
  "SET_MODS_TABLE_VIEW_SORT",
  (viewId: string, sort: ITableSort) => ({ viewId, sort }),
);

/** What `setModsTableViewCollapsed` keeps. */
interface ISetModsTableViewCollapsed {
  /** The view the groups were collapsed in. */
  viewId: string;
  /** The collapsed groups' ids, of any grouping the view has had. */
  collapsed: string[];
}

/** Keeps which of a view's groups are collapsed. */
export const setModsTableViewCollapsed = createAction(
  "SET_MODS_TABLE_VIEW_COLLAPSED",
  ({ viewId, collapsed }: ISetModsTableViewCollapsed) => ({ viewId, collapsed }),
);

/** Changes some of a view's filters. */
export const setModsTableViewFilters = createAction(
  "SET_MODS_TABLE_VIEW_FILTERS",
  (viewId: string, filters: Partial<ModsTableStoredFilters>) => ({ viewId, filters }),
);

/** Puts a view's filters back to its defaults: the given ones, or all of them for `undefined`. */
export const resetModsTableViewFilters = createAction(
  "RESET_MODS_TABLE_VIEW_FILTERS",
  (viewId: string, keys: Array<keyof IModsTableFilters> | undefined) => ({ viewId, keys }),
);

/** What `setModsTableViewUnsaved` keeps. */
interface ISetModsTableViewUnsaved {
  /** The view of the user's own the filters are shown in. */
  viewId: string;
  /** The filters it shows but hasn't saved, merged over any it had. */
  filters: Partial<ModsTableStoredFilters>;
}

/** Changes some of the filters a view of the user's own shows but hasn't saved. */
export const setModsTableViewUnsaved = createAction(
  "SET_MODS_TABLE_VIEW_UNSAVED",
  ({ viewId, filters }: ISetModsTableViewUnsaved) => ({ viewId, filters }),
);

/** What `resetModsTableViewUnsaved` drops. */
interface IResetModsTableViewUnsaved {
  /** The view of the user's own. */
  viewId: string;
  /** The filters to drop; `undefined`, all of them. */
  keys: Array<keyof IModsTableFilters> | undefined;
}

/** Drops a view of the user's own's unsaved filters, so it shows them as it saved them. */
export const resetModsTableViewUnsaved = createAction(
  "RESET_MODS_TABLE_VIEW_UNSAVED",
  ({ viewId, keys }: IResetModsTableViewUnsaved) => ({ viewId, keys }),
);

/** Shows or hides a column in a view. */
export const setModsTableViewColumn = createAction(
  "SET_MODS_TABLE_VIEW_COLUMN",
  (viewId: string, columnId: string, visible: boolean) => ({ viewId, columnId, visible }),
);

/** Keeps columns' resized widths in a view, in px by id, forgetting any that are `undefined`. */
export const setModsTableViewColumnWidths = createAction(
  "SET_MODS_TABLE_VIEW_COLUMN_WIDTHS",
  (viewId: string, widths: { [columnId: string]: number | undefined }) => ({ viewId, widths }),
);

/**
 * Puts View options back as a view comes: its grouping and its choice of the given columns, the
 * ones the table has. Its sort, collapsed groups, widths and filters stay, as do its choices of
 * columns another game offers.
 */
export const resetModsTableView = createAction(
  "RESET_MODS_TABLE_VIEW",
  (viewId: string, columnIds: readonly string[]) => ({ viewId, columnIds }),
);

/** Adds a view of the user's own, by id and name, starting with `changes`, and opens it. */
export const addModsTableView = createAction(
  "ADD_MODS_TABLE_VIEW",
  (viewId: string, name: string, changes: IModsTableViewChanges) => ({ viewId, name, changes }),
);

/** Renames a view of the user's own. */
export const renameModsTableView = createAction(
  "RENAME_MODS_TABLE_VIEW",
  (viewId: string, name: string) => ({ viewId, name }),
);

/** Deletes a view of the user's own, with what was changed about it. */
export const removeModsTableView = createAction(
  "REMOVE_MODS_TABLE_VIEW",
  (viewId: string) => viewId,
);

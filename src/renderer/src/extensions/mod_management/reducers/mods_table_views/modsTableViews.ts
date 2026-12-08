import { actionsToReducerSpec } from "@/reducers/builder";
import type { ITableSort } from "@/ui/components/table/Table.types";

import * as actions from "../../actions/modsTableViews";
import type {
  IModsTableFilters,
  ModsTableStoredFilters,
} from "../../util/mods_table_filters/modsTableFilters";

/** What a user changed about a view, over its defaults; unset, it's as its defaults have it. */
export interface IModsTableViewChanges {
  /** The column the mods are sorted by, and which way. */
  sort?: ITableSort;
  /** A column's id, or "none". */
  grouping?: string;
  /** Whether each column the user toggled shows, by id. */
  columns?: { [columnId: string]: boolean };
  /** The filters the user set; unset ones are as the view's defaults have them. A view of the user's own saves its filters here. */
  filters?: Partial<ModsTableStoredFilters>;
  /** A view of the user's own: the filters it shows but hasn't saved; unset ones are as it saved them. */
  unsaved?: Partial<ModsTableStoredFilters>;
  /** The width in px of each column the user resized, by id; a reset keeps them. */
  widths?: { [columnId: string]: number };
  /** The ids of the groups the user collapsed; a reset keeps them. */
  collapsed?: string[];
}

/** A view the user made, which starts from the new view defaults. */
export interface IModsTableCustomView {
  id: string;
  name: string;
}

/** The new Mods table's views: which is open, what's changed about each, and the user's own. */
export interface IModsTableViewsState {
  /** The open view; unset, the first. */
  selected?: string;
  /** By view id, built-in or the user's own. */
  changes: { [viewId: string]: IModsTableViewChanges };
  /** In the order they were made. */
  custom: IModsTableCustomView[];
}

declare module "@/types/IState" {
  interface ISettings {
    modsTableViews: IModsTableViewsState;
  }
}

const defaultState: IModsTableViewsState = {
  changes: {},
  custom: [],
};

const withChanges = (
  state: IModsTableViewsState,
  viewId: string,
  update: (changes: IModsTableViewChanges) => IModsTableViewChanges,
): IModsTableViewsState => ({
  ...state,
  changes: { ...state.changes, [viewId]: update(state.changes[viewId] ?? {}) },
});

/** Where a view keeps filters: those set or saved, or a view of the user's own's unsaved ones. */
type FiltersSlot = "filters" | "unsaved";

interface ISetStoredOptions {
  /** The view's changes. */
  changes: IModsTableViewChanges;
  /** Which of its filters to change. */
  slot: FiltersSlot;
  /** The filters to merge in. */
  filters: Partial<ModsTableStoredFilters>;
}

/** Merges some filters into a slot. */
const setStored = ({ changes, slot, filters }: ISetStoredOptions): IModsTableViewChanges => ({
  ...changes,
  [slot]: { ...changes[slot], ...filters },
});

interface IResetStoredOptions {
  /** The view's changes. */
  changes: IModsTableViewChanges;
  /** Which of its filters to drop. */
  slot: FiltersSlot;
  /** The filters to drop; `undefined`, all of them. */
  keys: Array<keyof IModsTableFilters> | undefined;
}

/** Drops the given filters from a slot, and the slot once it's empty. */
const resetStored = ({ changes, slot, keys }: IResetStoredOptions): IModsTableViewChanges => {
  const { [slot]: stored, ...rest } = changes;
  const kept = Object.fromEntries(
    Object.entries(stored ?? {}).filter(
      ([key]) => !!keys && !keys.includes(key as keyof IModsTableFilters),
    ),
  );
  return Object.keys(kept).length ? { ...rest, [slot]: kept } : rest;
};

export const modsTableViewsReducer = actionsToReducerSpec(defaultState, actions, {
  selectModsTableView: (state, viewId) => ({ ...state, selected: viewId }),
  setModsTableViewGrouping: (state, { viewId, grouping }) =>
    withChanges(state, viewId, (changes) => ({ ...changes, grouping })),
  setModsTableViewSort: (state, { viewId, sort }) =>
    withChanges(state, viewId, (changes) => ({ ...changes, sort })),
  setModsTableViewCollapsed: (state, { viewId, collapsed }) =>
    withChanges(state, viewId, (changes) => ({ ...changes, collapsed })),
  setModsTableViewFilters: (state, { viewId, filters }) =>
    withChanges(state, viewId, (changes) => setStored({ changes, slot: "filters", filters })),
  resetModsTableViewFilters: (state, { viewId, keys }) =>
    withChanges(state, viewId, (changes) => resetStored({ changes, slot: "filters", keys })),
  setModsTableViewUnsaved: (state, { viewId, filters }) =>
    withChanges(state, viewId, (changes) => setStored({ changes, slot: "unsaved", filters })),
  resetModsTableViewUnsaved: (state, { viewId, keys }) =>
    withChanges(state, viewId, (changes) => resetStored({ changes, slot: "unsaved", keys })),
  setModsTableViewColumn: (state, { viewId, columnId, visible }) =>
    withChanges(state, viewId, (changes) => ({
      ...changes,
      columns: { ...changes.columns, [columnId]: visible },
    })),
  setModsTableViewColumnWidths: (state, { viewId, widths }) =>
    withChanges(state, viewId, (changes) => {
      const next = { ...changes.widths };
      for (const [columnId, width] of Object.entries(widths)) {
        if (width === undefined) {
          delete next[columnId];
        } else {
          next[columnId] = width;
        }
      }
      return { ...changes, widths: next };
    }),
  resetModsTableView: (state, { viewId, columnIds }) => {
    const { [viewId]: reset, ...changes } = state.changes;
    const { grouping: _grouping, columns, ...kept }: IModsTableViewChanges = reset ?? {};
    const otherColumns = Object.entries(columns ?? {}).filter(
      ([columnId]) => !columnIds.includes(columnId),
    );
    const next: IModsTableViewChanges = otherColumns.length
      ? { ...kept, columns: Object.fromEntries(otherColumns) }
      : kept;
    return Object.keys(next).length
      ? { ...state, changes: { ...changes, [viewId]: next } }
      : { ...state, changes };
  },
  addModsTableView: (state, { viewId, name, changes }) => ({
    ...state,
    selected: viewId,
    changes: { ...state.changes, [viewId]: changes },
    custom: [...state.custom, { id: viewId, name }],
  }),
  renameModsTableView: (state, { viewId, name }) => ({
    ...state,
    custom: state.custom.map((view) => (view.id === viewId ? { ...view, name } : view)),
  }),
  // Back to the first view if it was open.
  removeModsTableView: (state, viewId) => {
    const { [viewId]: _removed, ...changes } = state.changes;
    return {
      selected: state.selected === viewId ? undefined : state.selected,
      changes,
      custom: state.custom.filter((view) => view.id !== viewId),
    };
  },
});

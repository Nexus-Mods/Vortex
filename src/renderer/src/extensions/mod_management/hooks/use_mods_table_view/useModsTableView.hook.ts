import type { VortexGameId } from "@vortex/shared";
import * as _ from "lodash";
import { useCallback, useMemo } from "react";
import { useDispatch, useSelector } from "react-redux";

import { activeGameId } from "@/extensions/profile_management/selectors";
import type { IState } from "@/types/IState";
import type { ITableSort } from "@/ui/components/table/Table.types";

import {
  addModsTableView,
  removeModsTableView,
  renameModsTableView,
  resetModsTableView,
  selectModsTableView,
  setModsTableViewColumn,
  setModsTableViewCollapsed,
  setModsTableViewColumnWidths,
  setModsTableViewGrouping,
  resetModsTableViewFilters,
  resetModsTableViewUnsaved,
  setModsTableViewFilters,
  setModsTableViewSort,
  setModsTableViewUnsaved,
} from "../../actions/modsTableViews";
import type {
  IModsTableCustomView,
  IModsTableViewChanges,
} from "../../reducers/mods_table_views/modsTableViews";
import type { IModWithState } from "../../types/IModProps";
import {
  changedFilterKeys,
  type IdsByGame,
  type IModsTableFilters,
  type ModsTableStoredFilters,
  PER_GAME_FILTERS,
  type PerGameFilter,
  withoutGame,
} from "../../util/mods_table_filters/modsTableFilters";
import {
  availableViews,
  type IModsTableView,
  type ModsTableGrouping,
  NEW_VIEW_DEFAULTS,
} from "../../util/mods_table_views/modsTableViews";
import {
  type ModsTableViewSource,
  useModsTableAnalytics,
} from "../use_mods_table_analytics/useModsTableAnalytics.hook";

const NO_CUSTOM: IModsTableCustomView[] = [];
const NO_CHANGES: IModsTableViewChanges = {};
const NO_WIDTHS: { [columnId: string]: number } = {};
const NO_COLLAPSED: string[] = [];

const viewsState = (state: IState) => state.settings.modsTableViews;

/** No game's ids ticked, shared so it's stable between renders. */
const NO_STORED_IDS: IdsByGame = {};

interface IResolveFiltersOptions {
  /** The filters the stored ones change. */
  base: IModsTableFilters;
  /** The stored filters, with categories and collections per game. */
  stored: Partial<ModsTableStoredFilters> | undefined;
  /** The active game, whose categories and collections apply. */
  gameId: VortexGameId;
}

/** The filters a view shows: the stored ones over the base, with the active game's ticks. */
const resolveFilters = ({ base, stored, gameId }: IResolveFiltersOptions): IModsTableFilters => {
  const perGame = Object.fromEntries(
    PER_GAME_FILTERS.map((key) => [key, stored?.[key]?.[gameId] ?? base[key]]),
  ) as Pick<IModsTableFilters, PerGameFilter>;

  return { ...base, ..._.omit(stored, PER_GAME_FILTERS), ...perGame };
};

interface IForGameOptions {
  /** The filters to store. */
  change: Partial<IModsTableFilters>;
  /** What's stored already, whose other games' categories and collections stay. */
  stored: Partial<ModsTableStoredFilters> | undefined;
  /** The active game, whose ticks the change holds. */
  gameId: VortexGameId;
}

/** Filters as a view stores them: its categories and collections for the active game alone. */
const forGame = ({ change, stored, gameId }: IForGameOptions): Partial<ModsTableStoredFilters> => {
  const perGame = Object.fromEntries(
    PER_GAME_FILTERS.filter((key) => !!change[key]).map((key) => [
      key,
      { ...(stored?.[key] ?? NO_STORED_IDS), [gameId]: change[key] },
    ]),
  ) as Partial<Pick<ModsTableStoredFilters, PerGameFilter>>;

  return { ..._.omit(change, PER_GAME_FILTERS), ...perGame };
};

interface IOtherGamesOptions {
  /** What's stored. */
  stored: Partial<ModsTableStoredFilters> | undefined;
  /** The active game, whose ticks are left out. */
  gameId: VortexGameId;
  /** The filters being dropped; `undefined`, all of them. */
  keys: Array<keyof IModsTableFilters> | undefined;
}

/** Other games' categories and collections among the dropped filters; undefined if none. */
const otherGames = ({
  stored,
  gameId,
  keys,
}: IOtherGamesOptions): Partial<ModsTableStoredFilters> | undefined => {
  const kept = Object.fromEntries(
    PER_GAME_FILTERS.filter((key) => !keys || keys.includes(key))
      .map((key) => [key, withoutGame(stored?.[key] ?? NO_STORED_IDS, gameId)] as const)
      .filter(([, others]) => !!Object.keys(others).length),
  );

  return Object.keys(kept).length ? kept : undefined;
};

/** How a change to the filters is reported. */
export interface ISetFiltersOptions {
  /** The filters the user chose to change, which alone send analytics; unset, every one changed. */
  track?: Array<keyof IModsTableFilters>;
}

interface IUseModsTableViewOptions {
  /** The game's mods, which decide which built-in views are offered. */
  mods: { [id: string]: IModWithState };
  /** Columns every view shows until the user hides them: extensions' columns shown by default. */
  defaultShown: readonly string[];
  /** The columns the table has, its own and those extensions offer, whose choices a view copies. */
  columnIds: ReadonlySet<string>;
}

/**
 * The new Mods table's views, and the open one as the user left it: its filters, sort, grouping,
 * collapsed groups, columns and their widths, which changing saves to it. A new view starts as
 * the open one is showing, and a built-in view it's made from goes back to its default filters,
 * as on Browse.
 *
 * A built-in view is edited while its filters differ from its defaults, which the bar's reset puts
 * back. One of the user's own is edited while its filters differ from those it saved, which it
 * keeps apart until the user updates the view with them or clears them. Either way, the active
 * game's categories and collections are what's reset, saved or cleared. View options' reset puts
 * back a built-in view's grouping and its choice of the table's columns, keeping its sort,
 * collapsed groups, widths and filters.
 *
 * An open view that's no longer offered, such as Updates once there are none, gives way to the
 * first.
 */
export const useModsTableView = ({ mods, defaultShown, columnIds }: IUseModsTableViewOptions) => {
  const dispatch = useDispatch();
  const analytics = useModsTableAnalytics();
  const state = useSelector(viewsState);
  const gameId = useSelector(activeGameId);
  const custom = state?.custom ?? NO_CUSTOM;

  const views = useMemo<IModsTableView[]>(
    () => [
      ...availableViews(mods),
      ...custom.map(({ id, name }) => ({
        id,
        label: name,
        defaults: NEW_VIEW_DEFAULTS,
        isCustom: true,
      })),
    ],
    [custom, mods],
  );

  const view = views.find(({ id }) => id === state?.selected) ?? views[0];
  const changes = state?.changes[view.id] ?? NO_CHANGES;
  const groupingLocked = !view.isCustom && view.defaults.grouping !== "none";
  const grouping = groupingLocked
    ? view.defaults.grouping
    : (changes.grouping ?? view.defaults.grouping);

  const isShownByDefault = useCallback(
    (columnId: string) =>
      view.defaults.columns.includes(columnId) || defaultShown.includes(columnId),
    [defaultShown, view],
  );

  const isColumnShown = useCallback(
    (columnId: string) => changes.columns?.[columnId] ?? isShownByDefault(columnId),
    [changes, isShownByDefault],
  );

  const columnWidths = changes.widths ?? NO_WIDTHS;
  const sort = changes.sort ?? view.defaults.sort;
  const collapsed = changes.collapsed ?? NO_COLLAPSED;
  /**
   * Where the view keeps the filters the user changes: a built-in view over its defaults, one of
   * the user's own apart from those it saved, until they're updated or cleared.
   */
  const editSlot = view.isCustom ? "unsaved" : "filters";
  const edits = changes[editSlot];
  const savedFilters = useMemo(
    () =>
      view.isCustom
        ? resolveFilters({ base: view.defaults.filters, stored: changes.filters, gameId })
        : view.defaults.filters,
    [changes.filters, gameId, view.defaults.filters, view.isCustom],
  );
  const filters = useMemo<IModsTableFilters>(
    () => resolveFilters({ base: savedFilters, stored: edits, gameId }),
    [edits, gameId, savedFilters],
  );

  /** Edits as the view keeps them: a change to categories or collections, for the active game alone. */
  const toStored = useCallback(
    (change: Partial<IModsTableFilters>): Partial<ModsTableStoredFilters> =>
      forGame({ change, stored: edits, gameId }),
    [edits, gameId],
  );

  /**
   * Drops edits, back to the defaults or the saved filters, keeping other games' categories and
   * collections.
   */
  const resetStored = useCallback(
    (viewId: string, keys: Array<keyof IModsTableFilters> | undefined) => {
      if (editSlot === "unsaved") {
        dispatch(resetModsTableViewUnsaved({ viewId, keys }));
      } else {
        dispatch(resetModsTableViewFilters(viewId, keys));
      }
      const kept = otherGames({ stored: edits, gameId, keys });
      if (!kept) {
        return;
      }
      if (editSlot === "unsaved") {
        dispatch(setModsTableViewUnsaved({ viewId, filters: kept }));
      } else {
        dispatch(setModsTableViewFilters(viewId, kept));
      }
    },
    [dispatch, editSlot, edits, gameId],
  );
  const changedFilters = changedFilterKeys(filters, savedFilters);
  const isEdited = changedFilters.length > 0;

  const canReset =
    !view.isCustom &&
    (grouping !== view.defaults.grouping ||
      Object.entries(changes.columns ?? {}).some(
        ([columnId, shown]) => columnIds.has(columnId) && shown !== isShownByDefault(columnId),
      ));

  const select = useCallback(
    (viewId: string) => {
      const next = views.find(({ id }) => id === viewId);
      if (next !== undefined && next.id !== view.id) {
        analytics.onViewSelected(next);
      }
      dispatch(selectModsTableView(viewId));
    },
    [analytics, dispatch, view.id, views],
  );

  const setGrouping = useCallback(
    (next: ModsTableGrouping) => {
      if (next !== grouping) {
        analytics.onGroupingChanged(next);
      }
      dispatch(setModsTableViewGrouping(view.id, next));
    },
    [analytics, dispatch, grouping, view.id],
  );

  const setColumnVisible = useCallback(
    (columnId: string, visible: boolean) => {
      if (visible !== isColumnShown(columnId)) {
        analytics.onColumnToggled(columnId, visible);
      }
      dispatch(setModsTableViewColumn(view.id, columnId, visible));
    },
    [analytics, dispatch, isColumnShown, view.id],
  );

  const setFilters = useCallback(
    (change: Partial<IModsTableFilters>, options?: ISetFiltersOptions) => {
      const next = { ...filters, ...change };
      const changed = changedFilterKeys(next, filters);
      const tracked = options?.track
        ? changed.filter((key) => options.track?.includes(key))
        : changed;
      tracked.forEach((key) => {
        if (key === "category") {
          analytics.onCategoryFilterChanged(next.category);
          return;
        }

        if (key === "collection") {
          analytics.onCollectionFilterChanged(next.collection);
          return;
        }

        analytics.onFilterChanged(key, key === "update" ? [next.update] : next.status);
      });
      const stored = toStored(change);
      if (editSlot === "unsaved") {
        dispatch(setModsTableViewUnsaved({ viewId: view.id, filters: stored }));
      } else {
        dispatch(setModsTableViewFilters(view.id, stored));
      }
    },
    [analytics, dispatch, editSlot, filters, toStored, view.id],
  );

  const resetFilters = useCallback(
    (source: ModsTableViewSource, keys?: Array<keyof IModsTableFilters>) => {
      if (view.isCustom) {
        analytics.onViewChangesCleared(source);
      } else {
        analytics.onViewChanged("reset", source);
      }
      resetStored(view.id, keys);
    },
    [analytics, resetStored, view.id, view.isCustom],
  );

  const updateView = useCallback(
    (source: ModsTableViewSource) => {
      if (!view.isCustom) {
        return;
      }

      analytics.onViewUpdated(source);
      dispatch(
        setModsTableViewFilters(
          view.id,
          forGame({ change: filters, stored: changes.filters, gameId }),
        ),
      );
      resetStored(view.id, undefined);
    },
    [analytics, changes.filters, dispatch, filters, gameId, resetStored, view.id, view.isCustom],
  );

  const setSort = useCallback(
    (next: ITableSort) => {
      if (next.columnId !== sort.columnId || next.direction !== sort.direction) {
        analytics.onSortChanged(next);
      }
      dispatch(setModsTableViewSort(view.id, next));
    },
    [analytics, dispatch, sort, view.id],
  );

  const setCollapsed = useCallback(
    (next: string[]) => dispatch(setModsTableViewCollapsed({ viewId: view.id, collapsed: next })),
    [dispatch, view.id],
  );

  const setColumnWidths = useCallback(
    (widths: { [columnId: string]: number | undefined }) =>
      dispatch(setModsTableViewColumnWidths(view.id, widths)),
    [dispatch, view.id],
  );

  const reset = useCallback(
    (source: ModsTableViewSource) => {
      analytics.onViewChanged("reset", source);
      dispatch(resetModsTableView(view.id, [...columnIds]));
    },
    [analytics, columnIds, dispatch, view.id],
  );

  const addView = useCallback(
    (name: string, source: ModsTableViewSource) => {
      const id = `custom-${crypto.randomUUID()}`;
      const columns = { ...changes.columns };
      columnIds.forEach((columnId) => {
        columns[columnId] = isColumnShown(columnId);
      });
      const shownStored = view.isCustom
        ? Object.fromEntries(
            PER_GAME_FILTERS.map((key) => [
              key,
              { ...changes.filters?.[key], ...changes.unsaved?.[key] },
            ]),
          )
        : changes.filters;
      analytics.onViewChanged("created", source);
      analytics.onViewSelected({ id, label: name, defaults: NEW_VIEW_DEFAULTS, isCustom: true });
      dispatch(
        addModsTableView(id, name, {
          sort,
          grouping,
          columns,
          widths: columnWidths,
          filters: forGame({ change: filters, stored: shownStored, gameId }),
          collapsed,
        }),
      );
      if (isEdited) {
        resetStored(view.id, undefined);
      }
    },
    [
      analytics,
      changes,
      collapsed,
      columnIds,
      columnWidths,
      dispatch,
      filters,
      gameId,
      grouping,
      isColumnShown,
      isEdited,
      resetStored,
      sort,
      view.id,
      view.isCustom,
    ],
  );

  const renameView = useCallback(
    (viewId: string, name: string) => {
      analytics.onViewChanged("renamed");
      dispatch(renameModsTableView(viewId, name));
    },
    [analytics, dispatch],
  );

  const removeView = useCallback(
    (viewId: string) => {
      analytics.onViewChanged("deleted");
      if (viewId === view.id) {
        analytics.onViewSelected(views[0]);
      }
      dispatch(removeModsTableView(viewId));
    },
    [analytics, dispatch, view.id, views],
  );

  return {
    views,
    view,
    grouping,
    groupingLocked,
    isColumnShown,
    columnWidths,
    sort,
    collapsed,
    filters,
    changedFilters,
    isEdited,
    canReset,
    select,
    setGrouping,
    setSort,
    setCollapsed,
    setFilters,
    resetFilters,
    updateView,
    setColumnVisible,
    setColumnWidths,
    reset,
    addView,
    renameView,
    removeView,
  };
};

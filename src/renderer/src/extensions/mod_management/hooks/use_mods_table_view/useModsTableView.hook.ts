import * as _ from "lodash";
import { useCallback, useMemo, useState } from "react";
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
  setModsTableViewFilters,
  setModsTableViewSort,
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
  NO_MODS_TABLE_FILTERS,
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
 * back. View options' reset puts back its grouping and its choice of the table's columns, keeping
 * its sort, collapsed groups, widths and filters. The user's own views have no defaults to go
 * back to.
 *
 * Filters can be suspended for a visit, as when the table is asked to show a mod they hide: the
 * view shows every mod, unedited, saving nothing, until they change or the open view does. A
 * built-in view that groups keeps to its grouping, which is what it's for. An open view that's no
 * longer offered, such as Updates once there are none, gives way to the first.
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
  const [suspendedViewId, setSuspendedViewId] = useState<string>();

  if (suspendedViewId && suspendedViewId !== view.id) {
    setSuspendedViewId(undefined);
  }

  const isSuspended = suspendedViewId === view.id;
  const storedFilters = changes.filters;
  const filters = useMemo<IModsTableFilters>(() => {
    if (isSuspended) {
      return NO_MODS_TABLE_FILTERS;
    }

    const perGame = Object.fromEntries(
      PER_GAME_FILTERS.map((key) => [
        key,
        storedFilters?.[key]?.[gameId] ?? view.defaults.filters[key],
      ]),
    ) as Pick<IModsTableFilters, PerGameFilter>;

    return { ...view.defaults.filters, ..._.omit(storedFilters, PER_GAME_FILTERS), ...perGame };
  }, [storedFilters, gameId, isSuspended, view.defaults.filters]);

  /** Filters as the view saves them: a change to a per-game filter, for the active game alone. */
  const toStored = useCallback(
    (change: Partial<IModsTableFilters>): Partial<ModsTableStoredFilters> => {
      const perGame = Object.fromEntries(
        PER_GAME_FILTERS.filter((key) => !!change[key]).map((key) => [
          key,
          { ...(storedFilters?.[key] ?? NO_STORED_IDS), [gameId]: change[key] },
        ]),
      ) as Partial<Pick<ModsTableStoredFilters, PerGameFilter>>;

      return { ..._.omit(change, PER_GAME_FILTERS), ...perGame };
    },
    [gameId, storedFilters],
  );

  /** Puts filters back as the view has them, keeping other games' categories and collections. */
  const resetStored = useCallback(
    (viewId: string, keys: Array<keyof IModsTableFilters> | undefined) => {
      dispatch(resetModsTableViewFilters(viewId, keys));
      const kept = Object.fromEntries(
        PER_GAME_FILTERS.filter((key) => !keys || keys.includes(key))
          .map((key) => [key, withoutGame(storedFilters?.[key] ?? NO_STORED_IDS, gameId)] as const)
          .filter(([, others]) => !!Object.keys(others).length),
      );
      if (Object.keys(kept).length) {
        dispatch(setModsTableViewFilters(viewId, kept));
      }
    },
    [dispatch, gameId, storedFilters],
  );
  const changedFilters = view.isCustom ? [] : changedFilterKeys(filters, view.defaults.filters);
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
      setSuspendedViewId(undefined);
      // The reducer merges over the stored filters, which suspended ones would bring back.
      dispatch(setModsTableViewFilters(view.id, toStored(isSuspended ? next : change)));
    },
    [analytics, dispatch, filters, isSuspended, toStored, view.id],
  );

  const resetFilters = useCallback(
    (source: ModsTableViewSource, keys?: Array<keyof IModsTableFilters>) => {
      analytics.onViewChanged("reset", source);
      setSuspendedViewId(undefined);
      resetStored(view.id, keys);
    },
    [analytics, resetStored, view.id],
  );

  const suspendFilters = useCallback(() => setSuspendedViewId(view.id), [view.id]);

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
      analytics.onViewChanged("created", source);
      analytics.onViewSelected({ id, label: name, defaults: NEW_VIEW_DEFAULTS, isCustom: true });
      dispatch(
        addModsTableView(id, name, {
          sort,
          grouping,
          columns,
          widths: columnWidths,
          filters: toStored(filters),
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
      grouping,
      isColumnShown,
      isEdited,
      resetStored,
      sort,
      toStored,
      view.id,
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
    suspendFilters,
    setColumnVisible,
    setColumnWidths,
    reset,
    addView,
    renameView,
    removeView,
  };
};

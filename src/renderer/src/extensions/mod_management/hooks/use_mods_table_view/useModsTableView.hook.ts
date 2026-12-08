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
import { setModsTableUnselectedView } from "../../actions/session";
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
  type IModsTableUnselectedView,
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
const NO_CHANGED_FILTERS: Array<keyof IModsTableFilters> = [];

const viewsState = (state: IState) => state.settings.modsTableViews;
const unselectedViewState = (state: IState) => state.session.mods?.unselectedView;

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

/** What the table is asked to show, leaving no view selected. */
export interface IShowUnselectedOptions {
  /** The filters to show, over none. */
  filters: Partial<IModsTableFilters>;
  /** The filters the user chose, which alone send analytics; unset, none. */
  track?: Array<keyof IModsTableFilters>;
  /** A group to open, if it's collapsed. */
  expand?: string;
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
 * Asked to show a mod or a collection, the table leaves no view selected: it shows what was asked,
 * looking as the open view did, and changes to it are saved to no view. Picking a view, saving a
 * new one or switching game ends it; leaving the page doesn't. Every view stays as the user left it.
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
  const unselectedView = useSelector(unselectedViewState);
  const unselected = unselectedView?.gameId === gameId ? unselectedView : undefined;
  const groupingLocked = !unselected && !view.isCustom && view.defaults.grouping !== "none";
  const viewGrouping = groupingLocked
    ? view.defaults.grouping
    : (changes.grouping ?? view.defaults.grouping);
  const grouping = unselected?.grouping ?? viewGrouping;

  const isShownByDefault = useCallback(
    (columnId: string) =>
      view.defaults.columns.includes(columnId) || defaultShown.includes(columnId),
    [defaultShown, view],
  );

  const isColumnShown = useCallback(
    (columnId: string) => (unselected ?? changes).columns?.[columnId] ?? isShownByDefault(columnId),
    [changes, isShownByDefault, unselected],
  );

  const columnWidths = unselected?.widths ?? changes.widths ?? NO_WIDTHS;
  const sort = unselected?.sort ?? changes.sort ?? view.defaults.sort;
  const collapsed = unselected?.collapsed ?? changes.collapsed ?? NO_COLLAPSED;

  /** Changes what's shown while no view is selected. */
  const changeUnselected = useCallback(
    (shown: IModsTableUnselectedView, change: Partial<IModsTableUnselectedView>) =>
      dispatch(setModsTableUnselectedView({ ...shown, ...change })),
    [dispatch],
  );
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
    () => unselected?.filters ?? resolveFilters({ base: savedFilters, stored: edits, gameId }),
    [edits, gameId, savedFilters, unselected],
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
  const changedFilters = unselected ? NO_CHANGED_FILTERS : changedFilterKeys(filters, savedFilters);
  const isEdited = changedFilters.length > 0;

  const canReset =
    !unselected &&
    !view.isCustom &&
    (grouping !== view.defaults.grouping ||
      Object.entries(changes.columns ?? {}).some(
        ([columnId, shown]) => columnIds.has(columnId) && shown !== isShownByDefault(columnId),
      ));

  const select = useCallback(
    (viewId: string) => {
      const next = views.find(({ id }) => id === viewId);
      if (next !== undefined && (next.id !== view.id || !!unselected)) {
        analytics.onViewSelected(next);
      }
      if (unselected) {
        dispatch(setModsTableUnselectedView(undefined));
      }
      dispatch(selectModsTableView(viewId));
    },
    [analytics, dispatch, unselected, view.id, views],
  );

  const setGrouping = useCallback(
    (next: ModsTableGrouping) => {
      if (next !== grouping) {
        analytics.onGroupingChanged(next);
      }
      if (unselected) {
        changeUnselected(unselected, { grouping: next });
        return;
      }
      dispatch(setModsTableViewGrouping(view.id, next));
    },
    [analytics, changeUnselected, dispatch, grouping, unselected, view.id],
  );

  const setColumnVisible = useCallback(
    (columnId: string, visible: boolean) => {
      if (visible !== isColumnShown(columnId)) {
        analytics.onColumnToggled(columnId, visible);
      }
      if (unselected) {
        changeUnselected(unselected, { columns: { ...unselected.columns, [columnId]: visible } });
        return;
      }
      dispatch(setModsTableViewColumn(view.id, columnId, visible));
    },
    [analytics, changeUnselected, dispatch, isColumnShown, unselected, view.id],
  );

  /** Reports the filters the user chose to change, of those that differ from what's shown. */
  const trackFilters = useCallback(
    (next: IModsTableFilters, track: Array<keyof IModsTableFilters> | undefined) => {
      const changed = changedFilterKeys(next, filters);
      const tracked = track ? changed.filter((key) => track.includes(key)) : changed;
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
    },
    [analytics, filters],
  );

  const setFilters = useCallback(
    (change: Partial<IModsTableFilters>, options?: ISetFiltersOptions) => {
      const next = { ...filters, ...change };
      trackFilters(next, options?.track);
      if (unselected) {
        changeUnselected(unselected, { filters: next });
        return;
      }
      const stored = toStored(change);
      if (editSlot === "unsaved") {
        dispatch(setModsTableViewUnsaved({ viewId: view.id, filters: stored }));
      } else {
        dispatch(setModsTableViewFilters(view.id, stored));
      }
    },
    [changeUnselected, dispatch, editSlot, filters, toStored, trackFilters, unselected, view.id],
  );

  /** Shows what the table's asked to, over no filters, leaving no view selected. */
  const showUnselected = useCallback(
    ({ filters: change, track = [], expand }: IShowUnselectedOptions) => {
      const next = { ...NO_MODS_TABLE_FILTERS, ...change };
      trackFilters(next, track);
      dispatch(
        setModsTableUnselectedView({
          gameId,
          filters: next,
          sort,
          grouping,
          columns: Object.fromEntries([...columnIds].map((id) => [id, isColumnShown(id)])),
          widths: columnWidths,
          collapsed: expand ? collapsed.filter((id) => id !== expand) : collapsed,
        }),
      );
    },
    [
      collapsed,
      columnIds,
      columnWidths,
      dispatch,
      gameId,
      grouping,
      isColumnShown,
      sort,
      trackFilters,
    ],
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
      if (unselected) {
        changeUnselected(unselected, { sort: next });
        return;
      }
      dispatch(setModsTableViewSort(view.id, next));
    },
    [analytics, changeUnselected, dispatch, sort, unselected, view.id],
  );

  const setCollapsed = useCallback(
    (next: string[]) => {
      if (unselected) {
        changeUnselected(unselected, { collapsed: next });
        return;
      }
      dispatch(setModsTableViewCollapsed({ viewId: view.id, collapsed: next }));
    },
    [changeUnselected, dispatch, unselected, view.id],
  );

  const setColumnWidths = useCallback(
    (widths: { [columnId: string]: number | undefined }) => {
      if (unselected) {
        const next = Object.fromEntries(
          Object.entries({ ...unselected.widths, ...widths }).filter(
            (entry): entry is [string, number] => entry[1] !== undefined,
          ),
        );
        changeUnselected(unselected, { widths: next });
        return;
      }
      dispatch(setModsTableViewColumnWidths(view.id, widths));
    },
    [changeUnselected, dispatch, unselected, view.id],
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
      const columns = { ...(unselected ? undefined : changes.columns) };
      columnIds.forEach((columnId) => {
        columns[columnId] = isColumnShown(columnId);
      });
      /** The stored filters behind what's shown, whose other games' ticks the new view keeps. */
      const shownStored = () => {
        if (unselected) {
          return undefined;
        }
        if (!view.isCustom) {
          return changes.filters;
        }
        return Object.fromEntries(
          PER_GAME_FILTERS.map((key) => [
            key,
            { ...changes.filters?.[key], ...changes.unsaved?.[key] },
          ]),
        );
      };
      analytics.onViewChanged("created", source);
      analytics.onViewSelected({ id, label: name, defaults: NEW_VIEW_DEFAULTS, isCustom: true });
      dispatch(
        addModsTableView(id, name, {
          sort,
          grouping,
          columns,
          widths: columnWidths,
          filters: forGame({ change: filters, stored: shownStored(), gameId }),
          collapsed,
        }),
      );
      if (unselected) {
        dispatch(setModsTableUnselectedView(undefined));
        return;
      }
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
      unselected,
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
    /** The selected view's id; unset while none is. */
    selectedViewId: unselected ? undefined : view.id,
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
    showUnselected,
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

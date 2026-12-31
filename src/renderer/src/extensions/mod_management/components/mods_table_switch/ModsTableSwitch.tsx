import React, {
  type CSSProperties,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { useDispatch, useSelector } from "react-redux";

import ErrorBoundary from "@/controls/ErrorBoundary";
import type { ITableRowAction } from "@/controls/Table";
import { knownCategories } from "@/extensions/category_management/selectors";
import type { IState } from "@/types/IState";
import { useDisplayOptionsAction } from "@/ui/components/display_options/useDisplayOptionsAction.hook";
import { DropdownBlock } from "@/ui/components/dropdown/DropdownBlock";
import { DropdownDivider } from "@/ui/components/dropdown/DropdownDivider";
import { Switch } from "@/ui/components/form/switch/Switch";
import { Image } from "@/ui/components/image/Image";
import { NoResults } from "@/ui/components/no_results/NoResults";
import { Table } from "@/ui/components/table/Table";
import { TableSelectionBar } from "@/ui/components/table/table_selection_bar/TableSelectionBar";
import { Toolbar } from "@/ui/components/toolbar/Toolbar";
import type { IToolbarAnalytics } from "@/ui/components/toolbar/Toolbar.context";
import { ToolbarGroup } from "@/ui/components/toolbar/ToolbarGroup";
import type { IToolbarAction } from "@/ui/components/toolbar/ToolbarGroup";
import { ToolbarMenu } from "@/ui/components/toolbar/ToolbarMenu";
import { useToolbarAnalytics } from "@/ui/components/toolbar/useToolbarAnalytics.hook";
import { LegacyTitleTooltips } from "@/ui/components/tooltip/legacy_title_tooltips/LegacyTitleTooltips";
import { Tooltip } from "@/ui/components/tooltip/Tooltip";
import { Typography } from "@/ui/components/typography/Typography";
import { joinClasses } from "@/ui/utils/joinClasses";

import { setModsTablePropertiesOpen } from "../../actions/settings";
import {
  isAssignCategoryPinnedToRows,
  useAssignCategoryAction,
} from "../../hooks/use_assign_category_action/useAssignCategoryAction.hook";
import { useCollectionGroupActions } from "../../hooks/use_collection_group_actions/useCollectionGroupActions.hook";
import { useGroupEnabled } from "../../hooks/use_group_enabled/useGroupEnabled.hook";
import { useInstallMods } from "../../hooks/use_install_mods/useInstallMods.hook";
import {
  DETAILS_SECTION,
  MOD_ROW_PINNING_ID,
  MOD_SELECTION_PINNING_ID,
  SECTIONS_AFTER_DETAILS,
  useModRowActions,
  useModSelectionActions,
} from "../../hooks/use_mod_actions/useModActions.hook";
import { useModsEnabled } from "../../hooks/use_mods_enabled/useModsEnabled.hook";
import {
  MODS_TABLE_TOOLBARS,
  modsTableGroupToolbar,
  type PropertiesOpenedVia,
  useModsTableAnalytics,
} from "../../hooks/use_mods_table_analytics/useModsTableAnalytics.hook";
import { useModsTableCollectionRequest } from "../../hooks/use_mods_table_collection_request/useModsTableCollectionRequest.hook";
import {
  type IModsTableColumn,
  useModsTableColumns,
} from "../../hooks/use_mods_table_columns/useModsTableColumns.hook";
import { useModsTableDataColumns } from "../../hooks/use_mods_table_data_columns/useModsTableDataColumns.hook";
import { useModsTableFocusRequest } from "../../hooks/use_mods_table_focus_request/useModsTableFocusRequest.hook";
import {
  useCollectionMemberships,
  useModsTableGroups,
} from "../../hooks/use_mods_table_groups/useModsTableGroups.hook";
import { useModsTableNameFilter } from "../../hooks/use_mods_table_name_filter/useModsTableNameFilter.hook";
import { useModsTableSearch } from "../../hooks/use_mods_table_search/useModsTableSearch.hook";
import { useModsTableView } from "../../hooks/use_mods_table_view/useModsTableView.hook";
import {
  RegisteredModsInputsProvider,
  useRegisteredModsColumns,
  useRegisteredValuesRevision,
} from "../../hooks/use_registered_mods_columns/useRegisteredModsColumns.hook";
import { useRemoveMods } from "../../hooks/use_remove_mods/useRemoveMods.hook";
import type { IModWithState } from "../../types/IModProps";
import { filterMods, isFilteringMods } from "../../util/mods_table_filters/modsTableFilters";
import {
  allModRows,
  BY_NAME,
  filterGroups,
  type IModGroup,
  type IModRow,
  makeModRowCache,
} from "../../util/mods_table_views/modsTableViews";
import { CollectionHoverCard } from "../collection_hover_card/CollectionHoverCard";
import { CollectionRevision } from "../collection_revision/CollectionRevision";
import { DisableSharedModsModal } from "../disable_shared_mods_modal/DisableSharedModsModal";
import { ModHoverCard } from "../mod_hover_card/ModHoverCard";
import { ModPropertiesPanel } from "../mod_properties_panel/ModPropertiesPanel";
import { actionsWidth, PINNED_ACTION_WIDTH } from "../mod_row_actions/ModRowActions";
import {
  MOD_VERSION_GROUPS,
  ModVersion,
  modVersionGroup,
  modVersionGroupName,
  modVersionText,
} from "../mod_version/ModVersion";
import { ModsTableColumnToggles } from "../mods_table_column_toggles/ModsTableColumnToggles";
import { ModsTableGroupBy } from "../mods_table_group_by/ModsTableGroupBy";
import {
  ModsTableRowActions,
  ModsTableRowActionsContext,
} from "../mods_table_row_actions/ModsTableRowActions";
import { ModsTableToolbar } from "../mods_table_toolbar/ModsTableToolbar";

interface IModsTableSwitchProps {
  /** The mods, collections among them: the collections head their groups, never rows. */
  mods: { [id: string]: IModWithState };
  /** The table shown unless the user has switched to the beta view. */
  legacy: ReactNode;
  /** Enables or disables mods, installing any that are only downloaded first; settles once done. */
  onSetModsEnabled: (modIds: string[], enabled: boolean) => void | PromiseLike<unknown>;
  /** The legacy table's row actions, offered in each row's menu with the extensions' own. */
  rowActions?: ITableRowAction[];
  /** Each listed mod's installed versions and variants, itself included, by its id. */
  alternatives?: { [modId: string]: IModWithState[] };
  /** Switches from a mod to another of its versions or variants, by id. */
  onSelectVersion?: (modId: string, alternativeId: string) => void;
}

const betaTable = (state: IState) => state.settings.mods?.betaTable === true;

const propertiesOpen = (state: IState) => state.settings.mods?.propertiesOpen === true;

/** The Properties panel's width, its rule down its left included; the toolbar reaches over it. */
const PROPERTIES_WIDTH = "26.5rem" as const;

/** Name's floor, dragged or not: room for the row's checkbox and a group's collapse button. */
const NAME_MIN_WIDTH = 280;

/**
 * A menu's actions with those about managing what's known about the mods (Assign category,
 * Properties) in a section of their own, ahead of its maintenance; at the end if there's none.
 */
const withDetails = (actions: IToolbarAction[], details: Array<IToolbarAction | undefined>) => {
  const after = actions.findIndex(({ section }) => SECTIONS_AFTER_DETAILS.has(section ?? ""));
  const at = after === -1 ? actions.length : after;
  const shown = details.filter((action): action is IToolbarAction => action !== undefined);
  return [...actions.slice(0, at), ...shown, ...actions.slice(at)];
};

/**
 * The mods, kept as the same array while each is the same object as before, so what's drawn for
 * them, such as an extension's field in the panel, isn't drawn again when another mod changes.
 */
const useStableMods = (mods: IModWithState[]) => {
  const previous = useRef(mods);
  const kept = previous.current;
  const same = kept.length === mods.length && kept.every((mod, index) => mod === mods[index]);
  if (!same) {
    previous.current = mods;
  }
  return previous.current;
};

/** The groups the Status column puts rows in, in order; ids, not names. */
const STATUS_GROUPS = [
  "never-installed",
  "uninstalled",
  "installing",
  "enabled",
  "disabled",
] as const;

type StatusGroup = (typeof STATUS_GROUPS)[number];

/** Each group's name, by its key; one per group, so a group added without one won't build. */
const STATUS_GROUP_NAMES: Record<StatusGroup, string> = {
  "never-installed": "modsTable::groups::neverInstalled",
  uninstalled: "modsTable::groups::uninstalled",
  installing: "modsTable::groups::installing",
  enabled: "modsTable::groups::enabled",
  disabled: "modsTable::groups::disabled",
};

const isStatusGroup = (value: string): value is StatusGroup =>
  (STATUS_GROUPS as readonly string[]).includes(value);

const NO_ROW_ACTIONS: ITableRowAction[] = [];
const NO_ALTERNATIVES: { [modId: string]: IModWithState[] } = {};
const NO_MODS: { [id: string]: IModWithState } = {};
const nop = () => undefined;

/**
 * The Mods page's table: the classic one, or the new one while the user has the beta view on.
 *
 * The new table is asked to show a group or a mod; see useModsTableFocusRequest. A selected mod
 * the filters hide is deselected while rendering, however it comes to be hidden, so nothing acts on
 * a mod out of sight. With no rows to show, it says the search found nothing only when the filters
 * left some for it, and otherwise that nothing matches the filters.
 *
 * The Properties panel is the new table's aside, pinned over its right edge; the columns scroll
 * sideways clear of it when both don't fit. One title tooltip serves extension controls in both.
 */
export const ModsTableSwitch = ({
  mods,
  legacy,
  onSetModsEnabled,
  rowActions = NO_ROW_ACTIONS,
  alternatives = NO_ALTERNATIVES,
  onSelectVersion = nop,
}: IModsTableSwitchProps) => {
  const { t } = useTranslation("mod_management");
  const newTable = useSelector(betaTable);
  const showProperties = useSelector(propertiesOpen);
  const categories = useSelector(knownCategories);
  // Whether the panel's content is drawn: while it's open, and as it slides shut.
  const [panelMounted, setPanelMounted] = useState(showProperties);
  useEffect(() => {
    if (showProperties) {
      setPanelMounted(true);
    }
  }, [showProperties]);
  const dispatch = useDispatch();

  // The legacy table builds its own rows and groups, so build none for it.
  const tableMods = newTable ? mods : NO_MODS;
  const memberships = useCollectionMemberships(mods);
  const { changing, setEnabled, isEnabled } = useModsEnabled(onSetModsEnabled);

  const enableInstalled = useCallback((ids: string[]) => setEnabled(ids, true), [setEnabled]);
  const installMods = useInstallMods(enableInstalled);
  const install = useCallback((modId: string) => void installMods([modId]), [installMods]);
  // Through the table's own Remove, as the row menu's, so a version can't be removed twice: a
  // second click while it's being removed does nothing. The picker doesn't show it as removing,
  // as a version that isn't in use has no row of its own.
  const removeMods = useRemoveMods();
  const removeVersion = useCallback(
    (alternativeId: string) => void removeMods([alternativeId]),
    [removeMods],
  );

  // The groups as a group's switch is clicked, which are worked out after the columns it's in.
  const currentGroups = useRef<IModGroup[] | undefined>(undefined);
  const groupsNow = useCallback(() => currentGroups.current, []);
  const {
    setGroupEnabled,
    pending: pendingDisable,
    disablePending,
    cancelPending,
  } = useGroupEnabled({ memberships, groups: groupsNow, setEnabled });

  const dataColumns = useModsTableDataColumns(memberships);

  const { actionsFor, pinnedCount } = useModRowActions(rowActions);
  const analytics = useModsTableAnalytics();
  const rowTracking = useToolbarAnalytics(MODS_TABLE_TOOLBARS.row);
  const selectionTracking = useToolbarAnalytics(MODS_TABLE_TOOLBARS.selection);

  const collectionActions = useCollectionGroupActions(actionsFor);

  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set());
  // Those still listed, as a removed mod can't be acted on.
  const selectedIds = useMemo(
    () => [...selected].filter((id) => mods[id] !== undefined),
    [mods, selected],
  );
  const selectionActions = useModSelectionActions(rowActions, selectedIds);

  // Where the table's header row starts, under its toolbar: the panel starts level with it.
  const [headerOffset, setHeaderOffset] = useState(0);

  const selectedMods = useStableMods(
    useMemo(() => selectedIds.map((id) => mods[id]), [mods, selectedIds]),
  );
  const setPropertiesOpen = useCallback(
    (open: boolean) => dispatch(setModsTablePropertiesOpen(open)),
    [dispatch],
  );
  // Every way of opening the panel counts as one event, sent only when it wasn't open already.
  const openProperties = useCallback(
    (via: PropertiesOpenedVia) => {
      if (!showProperties) {
        analytics.onPropertiesOpened(via);
      }
      setPropertiesOpen(true);
    },
    [analytics, setPropertiesOpen, showProperties],
  );
  const toggleProperties = useCallback(
    (via: PropertiesOpenedVia) => (showProperties ? setPropertiesOpen(false) : openProperties(via)),
    [openProperties, setPropertiesOpen, showProperties],
  );
  const togglePropertiesFromToolbar = useCallback(
    () => toggleProperties("toolbar"),
    [toggleProperties],
  );
  // With Assign category, as both manage what's known about the mods; not pinnable, as it's no
  // row action, so it has no id to pin it by. Without an id the menu doesn't count it, so it's
  // counted with the panel's other opens instead.
  const propertiesActionFor = useCallback(
    (via: PropertiesOpenedVia): IToolbarAction => ({
      label: t("modsTable::properties::open"),
      icon: { name: "dock_to_left", filled: false },
      section: DETAILS_SECTION,
      onClick: () => openProperties(via),
    }),
    [openProperties, t],
  );
  const rowPropertiesAction = useMemo(() => propertiesActionFor("row_menu"), [propertiesActionFor]);
  const selectionPropertiesAction = useMemo(
    () => propertiesActionFor("selection_menu"),
    [propertiesActionFor],
  );
  const assignCategory = useAssignCategoryAction();
  // One for the selected mods' menu and their bar, pinnable on the bar.
  const selectionCategoryAction = useMemo(
    () => assignCategory(selectedMods, "selection"),
    [assignCategory, selectedMods],
  );
  const barActions = useMemo(
    () => withDetails(selectionActions, [selectionCategoryAction]),
    [selectionActions, selectionCategoryAction],
  );
  const selectedEnabled = selectedIds.filter((id) => isEnabled(mods[id])).length;

  // A row's own actions with Assign category, so the user can pin it to the rows, where it's a
  // button on every row. Each row's are kept as the same array while its mod and its own actions
  // are, as rows re-render on each frame of a scroll.
  const rowActionsFor = useMemo(() => {
    const kept = new WeakMap<IToolbarAction[], { mod: IModWithState; actions: IToolbarAction[] }>();
    return (mod: IModWithState): IToolbarAction[] => {
      const own = actionsFor(mod.id);
      const cached = kept.get(own);
      if (cached?.mod === mod) {
        return cached.actions;
      }
      const actions = withDetails(own, [assignCategory([mod], "row")]);
      kept.set(own, { mod, actions });
      return actions;
    };
  }, [actionsFor, assignCategory]);
  const categoryPinnedToRows = useSelector(isAssignCategoryPinnedToRows);

  // A row's actions are for its own mod, which would read as for every selected one.
  const multiSelected = selectedIds.length > 1;
  const shownPins = multiSelected ? 0 : pinnedCount + (categoryPinnedToRows ? 1 : 0);

  // Apart from the columns, which a toggle rebuilds, as only the language changes these.
  const groupNames = useMemo(
    () => ({
      status: (value: string) => (isStatusGroup(value) ? t(STATUS_GROUP_NAMES[value]) : value),
      version: (value: string) => modVersionGroupName(value, t),
    }),
    [t],
  );

  const columns = useMemo<IModsTableColumn[]>(
    () => [
      {
        id: "name",
        header: t("modsTable::columns::name"),
        width: `minmax(${NAME_MIN_WIDTH}px, 1fr)`,
        minWidth: NAME_MIN_WIDTH,
        sort: (a, b) => a.name.localeCompare(b.name),
        searchText: ({ name }) => name,
        cell: ({ mod, name }) => (
          <>
            <ModHoverCard className="ml-2 h-5 rounded-sm" mod={mod} name={name} />

            <span className="ml-2 truncate">{name}</span>
          </>
        ),
        groupCell: ({ avatar, collection, label, rows }) => (
          <>
            {!!avatar && (
              <Image
                alt=""
                className="ml-3.5 h-6 rounded-full"
                fallbackIcon={{ name: "person", filled: true }}
                fit="cover"
                imageType="avatar"
                src={avatar.src}
              />
            )}

            {!!collection && (
              <CollectionHoverCard className="ml-3 h-8 rounded-xs" collection={collection} />
            )}

            <span className="ml-2 truncate">{label}</span>

            <span className="ml-2 font-normal text-translucent-moderate">{rows.length}</span>
          </>
        ),
      },
      {
        id: "status",
        header: t("modsTable::columns::actions"),
        groupLabel: t("modsTable::columns::status"),
        width: actionsWidth(0),
        resizable: false,
        revealWidth: shownPins ? `${PINNED_ACTION_WIDTH * shownPins}px` : undefined,
        sticky: "end",
        groupBy: ({ mod, enabled }) => {
          if (mod.state === "downloaded") {
            return mod.attributes?.wasInstalled ? "uninstalled" : "never-installed";
          }
          if (mod.state === "installing") {
            return "installing";
          }
          return enabled ? "enabled" : "disabled";
        },
        groupOrder: STATUS_GROUPS,
        groupValueLabel: groupNames.status,
        cell: ({ mod, name, enabled, changing: isChanging }) => (
          <ModsTableRowActions
            enabled={enabled}
            installLabel={t("modsTable::rowActions::installMod", { name })}
            isLoading={isChanging}
            label={t("modsTable::rowActions::enabled", { name })}
            mod={mod}
            modId={mod.id}
            modState={mod.state}
            switchOnly={multiSelected}
            width={actionsWidth(shownPins)}
            onInstall={mod.state === "downloaded" ? install : undefined}
            onSetEnabled={setEnabled}
          />
        ),
        /**
         * Part on while only some of its mods are, as after keeping the shared ones; right-aligned
         * before the "…" the table puts at the cell's end, so it lines up with its rows'
         * switches.
         */
        groupCell: (group) => {
          const enabledCount = group.rows.filter((row) => row.enabled).length;
          const allEnabled = group.rows.length > 0 && enabledCount === group.rows.length;

          return (
            <div className="flex min-w-0 flex-1 items-center justify-end">
              <Tooltip
                closeOnPress={false}
                content={t(
                  allEnabled
                    ? "modsTable::rowActions::disableGroup"
                    : "modsTable::rowActions::enableGroup",
                )}
              >
                <Switch
                  aria-label={t("modsTable::rowActions::enabled", { name: group.label })}
                  checked={allEnabled}
                  indeterminate={enabledCount > 0 && enabledCount < group.rows.length}
                  isLoading={group.rows.some((row) => row.changing)}
                  onChange={(checked) => setGroupEnabled(group, checked)}
                />
              </Tooltip>
            </div>
          );
        },
      },
      // The legacy table's, sharing its choice to show it and its place.
      {
        id: "version",
        header: t("modsTable::columns::version"),
        width: "160px",
        // Measured: 3 letters of the versions dropdown, then the changelog and update buttons.
        minWidth: 110,
        isToggleable: true,
        position: 40,
        searchText: ({ mod, alternatives: versions }) => modVersionText(mod, versions, t),
        groupBy: ({ mod }) => modVersionGroup(mod),
        groupOrder: MOD_VERSION_GROUPS,
        groupValueLabel: groupNames.version,
        cell: ({ mod, alternatives: versions }) => (
          <ModVersion
            alternatives={versions}
            mod={mod}
            onRemove={removeVersion}
            onSelect={onSelectVersion}
          />
        ),
        // A collection's group shows its revision, as the collection's own row does.
        groupCell: ({ collection }) =>
          collection === undefined ? null : <CollectionRevision collection={collection} />,
      },
      ...dataColumns,
    ],
    [
      dataColumns,
      groupNames,
      install,
      multiSelected,
      onSelectVersion,
      removeVersion,
      setEnabled,
      setGroupEnabled,
      shownPins,
      t,
    ],
  );

  // By the ids alone, as the columns change with the mods, so the registered ones needn't.
  const ownIdList = columns.map(({ id }) => id).join("\n");
  const ownIds = useMemo(() => new Set(ownIdList.split("\n")), [ownIdList]);
  const registered = useRegisteredModsColumns(ownIds, tableMods, newTable);
  const registeredDetails = useMemo(
    () => ({
      attributes: registered.details,
      detailsOnly: registered.detailsOnly,
      values: registered.textChanges,
    }),
    [registered.details, registered.detailsOnly, registered.textChanges],
  );
  const allColumns = useMemo(
    () => [...columns, ...registered.columns],
    [columns, registered.columns],
  );
  const columnIds = useMemo(
    () => new Set([...ownIds, ...registered.columns.map(({ id }) => id)]),
    [ownIds, registered.columns],
  );

  const {
    views,
    selectedViewId,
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
    select: selectView,
    setGrouping,
    setSort,
    setCollapsed,
    setFilters,
    showUnselected,
    resetFilters,
    updateView,
    setColumnVisible,
    setColumnWidths,
    reset: resetView,
    addView,
    renameView,
    removeView,
  } = useModsTableView({
    mods,
    defaultShown: registered.defaultShown,
    columnIds,
  });

  const { visibleColumns, toggles, groupable } = useModsTableColumns(allColumns, isColumnShown);

  // A sort or grouping by a column gone or hidden, as with another game, falls back unsaved.
  const shownSort = visibleColumns.some(({ id, sort: by }) => id === sort.columnId && !!by)
    ? sort
    : BY_NAME;
  const shownGrouping = groupable.some(({ id }) => id === grouping) ? grouping : "none";

  const groupTracking = useToolbarAnalytics(modsTableGroupToolbar(shownGrouping));

  const orderedByRegistered = registered.columns
    .filter(({ id }) => id === shownSort.columnId || id === shownGrouping)
    .map(({ id }) => id);
  const valuesRevision = useRegisteredValuesRevision(registered.textChanges, orderedByRegistered);

  const filteredMods = useMemo(
    () => filterMods({ mods: tableMods, filters, isEnabled, categories, memberships }),
    [categories, filters, isEnabled, memberships, tableMods],
  );
  const [rowCache] = useState(makeModRowCache);
  // oxlint-disable react/exhaustive-deps -- anew as sorted or grouped-by values change
  const rowFor = useCallback(
    (mod: IModWithState) =>
      rowCache(mod, {
        enabled: isEnabled(mod),
        changing: changing.has(mod.id),
        alternatives: alternatives[mod.id],
      }),
    [alternatives, changing, isEnabled, rowCache, valuesRevision],
  );
  // oxlint-enable react/exhaustive-deps
  const rowActionsLookup = useMemo(() => ({ actionsFor: rowActionsFor }), [rowActionsFor]);
  const allRows = useMemo(() => allModRows(tableMods, rowFor), [tableMods, rowFor]);
  useEffect(() => rowCache.forget(tableMods), [rowCache, tableMods]);
  const isFiltering = isFilteringMods(filters);
  const rows = useMemo(
    () => (isFiltering ? allModRows(filteredMods, rowFor) : allRows),
    [allRows, filteredMods, isFiltering, rowFor],
  );

  if ([...selected].some((id) => !!tableMods[id] && !filteredMods[id])) {
    setSelected(new Set([...selected].filter((id) => !tableMods[id] || !!filteredMods[id])));
  }

  const allGroups = useModsTableGroups(
    filteredMods,
    shownGrouping,
    groupable,
    memberships,
    t,
    rowFor,
  );
  currentGroups.current = shownGrouping === "collection" ? undefined : allGroups;
  const groups = useMemo(
    () => filterGroups({ groups: allGroups, grouping: shownGrouping, filters }),
    [allGroups, filters, shownGrouping],
  );

  const { search, setSearch, changeSearch, isSearching, shownRows, shownGroups } =
    useModsTableSearch({
      rows,
      groups,
      visibleColumns,
      selected,
      setSelected,
      onSearchStarted: analytics.onSearchStarted,
      textChanges: registered.textChanges,
    });

  const { focusModId, onModFocused } = useModsTableFocusRequest({
    rows: allRows,
    search,
    setSearch,
    isFilteredOut: useCallback((modId: string) => !filteredMods[modId], [filteredMods]),
    clearFilters: useCallback(() => showUnselected({ filters: {} }), [showUnselected]),
  });
  useModsTableNameFilter(setSearch, newTable);
  useModsTableCollectionRequest({ showUnselected, setSearch });

  const displayOptions = useDisplayOptionsAction({
    label: t("modsTable::toolbar::viewOptions"),
    canReset,
    children: (
      <>
        <ModsTableGroupBy
          columns={groupable}
          disabled={groupingLocked}
          grouping={shownGrouping}
          onChange={setGrouping}
        />

        <ModsTableColumnToggles toggles={toggles} onToggle={setColumnVisible} />
      </>
    ),
    onReset: () => resetView("panel"),
  });

  if (!newTable) {
    return <>{legacy}</>;
  }

  const footer = multiSelected && (
    <TableSelectionBar count={selectedIds.length} onClear={() => setSelected(new Set())}>
      <Toolbar
        className="min-w-0 flex-1 justify-end"
        pinningId={MOD_SELECTION_PINNING_ID}
        tracking={selectionTracking}
      >
        {/* Always on the bar, ahead of the menu: the one action that can't be unpinned. */}
        <ToolbarGroup
          actions={barActions}
          beforeOverflow={
            <Switch
              aria-label={t("modsTable::selection::enabled")}
              checked={selectedEnabled === selectedIds.length}
              indeterminate={selectedEnabled > 0 && selectedEnabled < selectedIds.length}
              isLoading={selectedIds.some((id) => changing.has(id))}
              onChange={(checked) => setEnabled(selectedIds, checked)}
            />
          }
        />
      </Toolbar>
    </TableSelectionBar>
  );

  /** What shows in place of rows: why the filters or the search left none, or nothing. */
  const emptyState = () => {
    if (isSearching && rows.length > 0) {
      return <NoResults icon="search" title={t("modsTable::noResults")} />;
    }

    if (isFiltering) {
      return <NoResults icon="filter_list" title={t("modsTable::filters::noResults")} />;
    }

    return isSearching && <NoResults icon="search" title={t("modsTable::noResults")} />;
  };

  const tableProps = {
    focusRowId: focusModId,
    onRowFocused: onModFocused,
    className: "min-w-0 flex-1 [--nxm-table-end-padding:--spacing(2)]",
    toolbar: (
      <ModsTableToolbar
        changedFilters={changedFilters}
        displayOptions={displayOptions}
        filters={filters}
        isEdited={isEdited}
        memberships={memberships}
        mods={tableMods}
        search={search}
        selectedView={selectedViewId}
        views={views}
        onAddView={addView}
        onFiltersChange={setFilters}
        onRemoveView={removeView}
        onRenameView={renameView}
        onResetFilters={resetFilters}
        onUpdateView={updateView}
        propertiesOpen={showProperties}
        onSearchChange={changeSearch}
        onSelectView={selectView}
        onToggleProperties={togglePropertiesFromToolbar}
      />
    ),
    columns: visibleColumns,
    columnWidths,
    onColumnWidthsChange: setColumnWidths,
    getRowId: ({ mod }: IModRow) => mod.id,
    getRowClassName: (row: IModRow) => registered.rowClassName(row, isColumnShown),
    isRowMuted: ({ mod, enabled }: IModRow) =>
      mod.state === "downloaded" || (mod.state === "installed" && !enabled),
    label: t("modsTable::label"),
    selectable: true,
    getRowLabel: ({ name }: IModRow) => name,
    selectedIds: selected,
    onSelectedIdsChange: setSelected,
    // Toggles the panel from any row, like the classic table; that row is selected alone first.
    onRowDoubleClick: () => toggleProperties("double_click"),
    onHeaderOffsetChange: setHeaderOffset,
    asideWidth: showProperties ? PROPERTIES_WIDTH : undefined,
    rowMenu: ({ mod, name }: IModRow, close: () => void) =>
      multiSelected ? (
        <>
          <DropdownBlock>
            <Typography appearance="subdued" typographyType="body-sm">
              {t("modsTable::selection::count", { count: selectedIds.length })}
            </Typography>
          </DropdownBlock>

          <DropdownDivider />

          <ToolbarMenu
            actions={withDetails(selectionActions, [
              selectionCategoryAction,
              selectionPropertiesAction,
            ])}
            label={t("modsTable::selection::actions")}
            tracking={selectionTracking}
            onSelect={close}
          />
        </>
      ) : (
        <ToolbarMenu
          actions={withDetails(actionsFor(mod.id), [
            assignCategory([mod], "row"),
            rowPropertiesAction,
          ])}
          label={t("modsTable::rowActions::menu", { name })}
          pinningId={MOD_ROW_PINNING_ID}
          pinTarget="row"
          tracking={rowTracking}
          onSelect={close}
        />
      ),
    groupMenu: ({ collection }: IModGroup) => {
      if (!collection) {
        return [];
      }
      return collectionActions(collection);
    },
    groupTracking,
    onMenuOpen: analytics.onMenuOpen,
    sort: shownSort,
    onSortChange: setSort,
    collapsed,
    onCollapsedChange: setCollapsed,
    footer,
    empty: emptyState(),
  };

  // A table takes rows or groups, never both; typed, so neither gains the other as undefined.
  const data: { groups: IModGroup[] } | { rows: IModRow[] } = shownGroups
    ? { groups: shownGroups }
    : { rows: shownRows };

  return (
    <>
      <div
        className="flex flex-1 items-stretch"
        style={
          {
            "--properties-top": `${headerOffset}px`,
            "--properties-width": PROPERTIES_WIDTH,
          } as CSSProperties
        }
      >
        <RegisteredModsInputsProvider value={registered.inputs}>
          <LegacyTitleTooltips>
            <ModsTableRowActionsContext.Provider value={rowActionsLookup}>
              <Table
                {...tableProps}
                {...data}
                aside={
                  <div
                    className={joinClasses([
                      "absolute top-(--properties-top) right-0 h-[calc(100cqb-var(--properties-top))]",
                      "pointer-events-auto overflow-x-clip bg-surface-low transition-[width]",
                      "before:absolute before:inset-y-0 before:left-0 before:w-px",
                      "before:bg-[linear-gradient(to_bottom,transparent,var(--color-stroke-weak)_3rem)]",
                      showProperties ? "w-(--properties-width)" : "w-0",
                    ])}
                    data-testid="mod-properties-slot"
                    onTransitionEnd={(event) => {
                      if (event.target === event.currentTarget && !showProperties) {
                        setPanelMounted(false);
                      }
                    }}
                  >
                    {(showProperties || panelMounted) && (
                      <ErrorBoundary
                        className="w-(--properties-width)"
                        resetKey={selectedIds.join("\n")}
                        visible
                        onHide={() => setPropertiesOpen(false)}
                      >
                        <ModPropertiesPanel
                          className="max-h-[calc(100%-0.5rem)] w-(--properties-width)"
                          memberships={memberships}
                          mods={selectedMods}
                          registered={registeredDetails}
                        />
                      </ErrorBoundary>
                    )}
                  </div>
                }
              />
            </ModsTableRowActionsContext.Provider>
          </LegacyTitleTooltips>
        </RegisteredModsInputsProvider>
      </div>

      <DisableSharedModsModal
        collections={pendingDisable?.shared.collections ?? []}
        groups={pendingDisable?.inOtherGroups.groups ?? []}
        inGroupsCount={pendingDisable?.inOtherGroups.rows.length ?? 0}
        isOpen={pendingDisable !== undefined}
        sharedCount={pendingDisable?.shared.rows.length ?? 0}
        onClose={cancelPending}
        onDisableAll={() => disablePending(false)}
        onKeepShared={() => disablePending(true)}
      />
    </>
  );
};

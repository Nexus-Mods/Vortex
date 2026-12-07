import React, { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useSelector } from "react-redux";

import { knownCategories } from "@/extensions/category_management/selectors";
import { EditedViewStrip } from "@/ui/components/edited_view_strip/EditedViewStrip";
import {
  FilterChips,
  type IFilterChipsItem,
} from "@/ui/components/filters/filter_chips/FilterChips";
import { FilterMenu } from "@/ui/components/filters/filter_menu/FilterMenu";
import { SearchChip } from "@/ui/components/filters/search_chip/SearchChip";
import { Toolbar } from "@/ui/components/toolbar/Toolbar";
import { ToolbarSearch } from "@/ui/components/toolbar/toolbar_search/ToolbarSearch";
import type { IToolbarAction } from "@/ui/components/toolbar/ToolbarGroup";
import { ToolbarGroup } from "@/ui/components/toolbar/ToolbarGroup";
import type { IToolbarPanelHandle } from "@/ui/components/toolbar/ToolbarPanelButton";
import { useToolbarAnalytics } from "@/ui/components/toolbar/useToolbarAnalytics.hook";
import { DeleteViewModal } from "@/ui/components/view_picker/delete_view_modal/DeleteViewModal";
import { ViewNameModal } from "@/ui/components/view_picker/view_name_modal/ViewNameModal";
import { type IViewPickerView, ViewPicker } from "@/ui/components/view_picker/ViewPicker";
import { nxmCollectionOutline } from "@/ui/icon-paths";
import { useSplitRoom } from "@/ui/utils/split_room/useSplitRoom.hook";

import {
  MODS_TABLE_TOOLBARS,
  type ModsTableViewSource,
} from "../../hooks/use_mods_table_analytics/useModsTableAnalytics.hook";
import type { IModWithState } from "../../types/IModProps";
import {
  type CollectionMemberships,
  type IModsTableFilters,
  NO_CATEGORY,
  NO_COLLECTION,
} from "../../util/mods_table_filters/modsTableFilters";
import {
  displayName,
  hasCollections,
  type IModsTableView,
} from "../../util/mods_table_views/modsTableViews";
import { ModsTableCategoryMenu } from "../mods_table_category_menu/ModsTableCategoryMenu";
import { ModsTableCollectionMenu } from "../mods_table_collection_menu/ModsTableCollectionMenu";
import { ModsTableStatusMenu } from "../mods_table_filters/ModsTableStatusMenu";
import { ModsTableUpdateMenu } from "../mods_table_update_menu/ModsTableUpdateMenu";

/** Where the new Mods table's users tell us what they think of it, while it's in beta. */
export const MODS_TABLE_FEEDBACK_URL =
  "https://docs.google.com/forms/d/e/1FAIpQLSeQgFzQQjWgVGwsFOC22JL2KZpKcKltN6_narrxyxUYydChxQ/viewform";

interface IModsTableToolbarProps {
  /** The views to offer: the built-in ones, then the user's own. */
  views: IModsTableView[];
  /** The open view's id. */
  selectedView: string;
  /** Opens a view, by id. */
  onSelectView: (viewId: string) => void;
  /** Makes a view of the user's own from what's showing, by name, and opens it, from `source`. */
  onAddView: (name: string, source: ModsTableViewSource) => void;
  /** Renames a view of the user's own, by id. */
  onRenameView: (viewId: string, name: string) => void;
  /** Deletes a view of the user's own, by id. */
  onRemoveView: (viewId: string) => void;
  /** The game's mods before any filter, which the Category and Collection menus count. */
  mods: { [id: string]: IModWithState };
  /** The collections each mod belongs to. */
  memberships: CollectionMemberships;
  /** Which mods the open view shows. */
  filters: IModsTableFilters;
  /** Which of its filters differ from the view's defaults; none on the user's own. */
  changedFilters: Array<keyof IModsTableFilters>;
  /** Whether the open view's filters differ from its defaults; only a built-in one's can. */
  isEdited: boolean;
  /** Changes some of the open view's filters. */
  onFiltersChange: (change: Partial<IModsTableFilters>) => void;
  /** Puts the given filters, or all of them, back as the open view has them; `source` says how. */
  onResetFilters: (
    source: ModsTableViewSource,
    keys: Array<keyof IModsTableFilters> | undefined,
  ) => void;
  /** The view options' toolbar action, opening its panel. */
  displayOptions: IToolbarAction;
  /** The text the rows are filtered by. */
  search: string;
  /** Filters the rows by what's typed into the search. */
  onSearchChange: (search: string) => void;
  /** Whether the Properties panel is open beside the table. */
  propertiesOpen: boolean;
  /** Opens or closes the Properties panel. */
  onToggleProperties: () => void;
}

/**
 * The new Mods table's sticky head: its views, sharing the row with the search and filter chips,
 * the toolbar, and while a built-in view's filters are changed, the bar to reset or save it.
 */
export const ModsTableToolbar = ({
  views,
  selectedView,
  onSelectView,
  onAddView,
  onRenameView,
  onRemoveView,
  mods,
  memberships,
  filters,
  changedFilters,
  isEdited,
  onFiltersChange,
  onResetFilters,
  displayOptions,
  search,
  onSearchChange,
  propertiesOpen,
  onToggleProperties,
}: IModsTableToolbarProps) => {
  const { t } = useTranslation("mod_management");
  const [naming, setNaming] = useState<IModsTableView | ModsTableViewSource>();
  const [deleting, setDeleting] = useState<IModsTableView>();
  const optionsPanelRef = useRef<IToolbarPanelHandle>(null);
  const tracking = useToolbarAnalytics(MODS_TABLE_TOOLBARS.head);
  const [optionsFor, setOptionsFor] = useState<string>();
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const split = useSplitRoom();
  const categories = useSelector(knownCategories);
  const searchButtonRef = useRef<HTMLButtonElement>(null);

  /** Closes the search, dropping one of only spaces, which has no chip to show or clear it. */
  const closeSearch = () => {
    if (search && !search.trim()) {
      onSearchChange("");
    }

    setIsSearchOpen(false);
  };

  const open = views.find((view) => view.id === selectedView);
  const changedCount = changedFilters.length;

  /** The Status choices, with a reset only from the Filter menu, as Browse's chips have none. */
  const statusMenu = (onSelect: () => void, fromFilterMenu?: { onClose: () => void }) => (
    <ModsTableStatusMenu
      status={filters.status}
      onChange={(status) => onFiltersChange({ status })}
      onClose={fromFilterMenu?.onClose}
      onReset={
        fromFilterMenu && changedFilters.includes("status")
          ? () => onResetFilters("filter_menu", ["status"])
          : undefined
      }
      onSelect={onSelect}
    />
  );

  /** The Update status choices, with a reset only from the Filter menu, as for Status. */
  const updateMenu = (onSelect: () => void, fromFilterMenu?: { onClose: () => void }) => (
    <ModsTableUpdateMenu
      update={filters.update}
      onChange={(update) => onFiltersChange({ update })}
      onClose={fromFilterMenu?.onClose}
      onReset={
        fromFilterMenu && changedFilters.includes("update")
          ? () => onResetFilters("filter_menu", ["update"])
          : undefined
      }
      onSelect={onSelect}
    />
  );

  /** The Category choices, with a reset only from the Filter menu, as for Status. */
  const categoryMenu = (onSelect: () => void, fromFilterMenu?: { onClose: () => void }) => (
    <ModsTableCategoryMenu
      category={filters.category}
      mods={mods}
      onChange={(category) => onFiltersChange({ category })}
      onClose={fromFilterMenu?.onClose}
      onReset={
        fromFilterMenu && changedFilters.includes("category")
          ? () => onResetFilters("filter_menu", ["category"])
          : undefined
      }
      onSelect={onSelect}
    />
  );

  /** The Collection choices, with a reset only from the Filter menu, as for Status. */
  const collectionMenu = (onSelect: () => void, fromFilterMenu?: { onClose: () => void }) => (
    <ModsTableCollectionMenu
      collection={filters.collection}
      memberships={memberships}
      mods={mods}
      onChange={(collection) => onFiltersChange({ collection })}
      onClose={fromFilterMenu?.onClose}
      onReset={
        fromFilterMenu && changedFilters.includes("collection")
          ? () => onResetFilters("filter_menu", ["collection"])
          : undefined
      }
      onSelect={onSelect}
    />
  );

  const actions: IToolbarAction[] = [
    {
      id: "feedback",
      label: t("modsTable::toolbar::giveFeedback"),
      testId: "mods-table-feedback",
      icon: "rate_review",
      onClick: () => window.api.shell.openUrl(MODS_TABLE_FEEDBACK_URL),
    },
    {
      id: "filter",
      label: t("modsTable::filters::filter"),
      icon: "filter_list",
      testId: "mods-table-filter",
      panelRole: "menu",
      panelSize: "md",
      panel: ({ dismiss }) => (
        <FilterMenu
          comingSoon={t("modsTable::filters::comingSoon")}
          items={[
            {
              id: "status",
              label: t("modsTable::filters::status"),
              icon: "toggle_on",
              testId: "mods-table-filter-status",
              panel: ({ close, dismiss: dismissAll }) => statusMenu(dismissAll, { onClose: close }),
            },
            {
              id: "update",
              label: t("modsTable::filters::update::label"),
              icon: "download",
              testId: "mods-table-filter-update",
              panel: ({ close, dismiss: dismissAll }) => updateMenu(dismissAll, { onClose: close }),
            },
            {
              id: "category",
              label: t("modsTable::filters::category::label"),
              icon: "label",
              testId: "mods-table-filter-category",
              panel: ({ close, dismiss: dismissAll }) =>
                categoryMenu(dismissAll, { onClose: close }),
            },
            ...(hasCollections(mods)
              ? [
                  {
                    id: "collection",
                    label: t("modsTable::filters::collection::label"),
                    icon: { path: nxmCollectionOutline },
                    testId: "mods-table-filter-collection",
                    panel: ({ close, dismiss: dismissAll }) =>
                      collectionMenu(dismissAll, { onClose: close }),
                  },
                ]
              : []),
          ]}
          label={t("modsTable::filters::filter")}
          resetLabel={t("modsTable::filters::resetCount", { count: changedCount })}
          onReset={changedCount ? () => onResetFilters("filter_menu", undefined) : undefined}
          onSelect={dismiss}
        />
      ),
    },
    {
      ...displayOptions,
      id: "view-options",
      testId: "mods-table-view-options",
      panelHandle: optionsPanelRef,
    },
  ];

  // After the search, at the edge the panel opens from.
  const panelActions = useMemo<IToolbarAction[]>(
    () => [
      {
        id: "properties",
        label: t("modsTable::properties::toggle"),
        testId: "mod-properties-toggle",
        // Filled while the panel is open, as the toggle's on.
        icon: { name: "dock_to_left", filled: propertiesOpen },
        active: propertiesOpen,
        trackingProperties: { opened: !propertiesOpen },
        onClick: onToggleProperties,
      },
    ],
    [onToggleProperties, propertiesOpen, t],
  );

  useEffect(() => {
    if (optionsFor !== undefined && optionsFor === selectedView) {
      optionsPanelRef.current?.open();
      setOptionsFor(undefined);
    }
  }, [optionsFor, selectedView]);

  const editOptions = (viewId: string) => {
    onSelectView(viewId);
    setOptionsFor(viewId);
  };

  const pickerViews = views.map((view): IViewPickerView => {
    if (!view.isCustom) {
      return { id: view.id, label: t(view.label) };
    }

    return {
      id: view.id,
      label: view.label,
      // Rename and delete as Browse's views and the shared modals word them, from common.
      actions: [
        [
          {
            label: t("Rename view", { ns: "common" }),
            icon: "edit",
            onClick: () => setNaming(view),
          },
          {
            label: t("modsTable::toolbar::editViewOptions"),
            icon: "tune",
            onClick: () => editOptions(view.id),
          },
          {
            label: t("Delete view", { ns: "common" }),
            icon: "delete",
            onClick: () => setDeleting(view),
          },
        ],
      ],
    };
  });

  const statusChipLabel =
    filters.status.length === 1
      ? t(`modsTable::filters::${filters.status[0]}`)
      : t("modsTable::filters::statusCount", { count: filters.status.length });

  /** A ticked category's own name, not its path; unknown once the game's categories lack it. */
  const categoryLabel = (id: string) => {
    if (id === NO_CATEGORY) {
      return t("modsTable::filters::category::noCategory");
    }

    const label = categories?.[id]?.name;

    if (label || !categories) {
      return label;
    }

    return t("modsTable::filters::category::unknown");
  };

  const categoryChipLabel =
    (filters.category.length === 1 && categoryLabel(filters.category[0])) ||
    t("modsTable::filters::category::count", { count: filters.category.length });

  /** A ticked collection's name, or unknown once it's no longer there. */
  const collectionLabel = (id: string) => {
    if (id === NO_COLLECTION) {
      return t("modsTable::filters::collection::noCollection");
    }

    const collection = mods[id];

    if (!collection) {
      return t("modsTable::filters::collection::unknown");
    }

    return displayName(collection);
  };

  const collectionChipLabel =
    filters.collection.length === 1
      ? collectionLabel(filters.collection[0])
      : t("modsTable::filters::collection::count", { count: filters.collection.length });

  const hasSearchChip = !isSearchOpen && !!search.trim();
  const filterChips: IFilterChipsItem[] = [];

  if (filters.status.length) {
    filterChips.push({
      id: "status",
      name: t("modsTable::filters::status"),
      icon: "toggle_on",
      label: statusChipLabel,
      removeLabel: t("modsTable::filters::clearStatus"),
      panel: ({ close }) => statusMenu(close),
      onRemove: () => onFiltersChange({ status: [] }),
    });
  }

  if (filters.update !== "all") {
    filterChips.push({
      id: "update",
      name: t("modsTable::filters::update::label"),
      icon: "download",
      label:
        filters.update === "available"
          ? t("modsTable::filters::update::chip::available")
          : t("modsTable::filters::update::chip::current"),
      removeLabel: t("modsTable::filters::update::clear"),
      panel: ({ close }) => updateMenu(close),
      onRemove: () => onFiltersChange({ update: "all" }),
    });
  }

  if (filters.category.length) {
    filterChips.push({
      id: "category",
      name: t("modsTable::filters::category::label"),
      icon: "label",
      label: categoryChipLabel,
      removeLabel: t("modsTable::filters::category::clear"),
      panelSize: "md",
      panel: ({ close }) => categoryMenu(close),
      onRemove: () => onFiltersChange({ category: [] }),
    });
  }

  if (filters.collection.length) {
    filterChips.push({
      id: "collection",
      name: t("modsTable::filters::collection::label"),
      icon: { path: nxmCollectionOutline },
      label: collectionChipLabel,
      removeLabel: t("modsTable::filters::collection::clear"),
      panelSize: "md",
      panel: ({ close }) => collectionMenu(close),
      onRemove: () => onFiltersChange({ collection: [] }),
    });
  }

  return (
    <>
      <div className="flex min-w-0 flex-1 flex-col gap-y-2">
        <div className="flex min-w-0 items-start justify-between gap-x-8" ref={split.rowRef}>
          <ViewPicker
            label={t("modsTable::toolbar::views")}
            selectedView={selectedView}
            views={pickerViews}
            onAddView={() => setNaming("picker")}
            onMeasure={split.onFirstMeasure}
            onSelectView={onSelectView}
          />

          {(hasSearchChip || !!filterChips.length) && (
            <FilterChips
              width={split.secondWidth}
              onMeasure={split.onSecondMeasure}
              leadingKey={hasSearchChip ? search : ""}
              moreLabel={(count) => t("modsTable::filters::more", { count })}
              moreMenuLabel={t("modsTable::filters::moreMenu")}
              moreRemoveLabel={(count) => t("modsTable::filters::clearMore", { count })}
              chips={filterChips}
              leading={
                hasSearchChip && (
                  <SearchChip
                    editLabel={t("modsTable::toolbar::editSearch", { term: search })}
                    removeLabel={t("modsTable::toolbar::clearSearch")}
                    term={search}
                    testId="mods-table-search-chip"
                    onEdit={() => setIsSearchOpen(true)}
                    onRemove={() => {
                      onSearchChange("");
                      searchButtonRef.current?.focus();
                    }}
                  />
                )
              }
              onRemoveMany={(ids) =>
                onFiltersChange({
                  ...(ids.includes("status") && { status: [] }),
                  ...(ids.includes("update") && { update: "all" }),
                  ...(ids.includes("category") && { category: [] }),
                  ...(ids.includes("collection") && { collection: [] }),
                })
              }
            />
          )}

          <Toolbar className="shrink-0 justify-end" tracking={tracking}>
            <ToolbarGroup actions={actions} />

            <ToolbarSearch
              isOpen={isSearchOpen}
              label={t("modsTable::toolbar::search")}
              ref={searchButtonRef}
              testId="mods-table-search"
              value={search}
              onBlur={closeSearch}
              onChange={onSearchChange}
              onOpenChange={setIsSearchOpen}
              onSubmit={closeSearch}
            />

            <ToolbarGroup actions={panelActions} />
          </Toolbar>
        </div>

        {isEdited && !!open && (
          <div className="rounded-sm bg-surface-mid px-3 py-2">
            <EditedViewStrip
              resetHint={t("modsTable::editedView::resetHint")}
              saveHint={t("modsTable::editedView::saveHint")}
              viewLabel={t(open.label)}
              onReset={() => onResetFilters("edited_strip", undefined)}
              onSave={() => setNaming("edited_strip")}
            />
          </div>
        )}
      </div>

      <DeleteViewModal
        description={t("modsTable::deleteView::body", { name: deleting?.label })}
        name={deleting?.label}
        onClose={() => setDeleting(undefined)}
        onDelete={() => {
          if (deleting !== undefined) {
            onRemoveView(deleting.id);
          }
          setDeleting(undefined);
        }}
      />

      <ViewNameModal
        createDescription={t("modsTable::viewName::createIntro")}
        isOpen={naming !== undefined}
        placeholder={t("modsTable::viewName::placeholder")}
        renameDescription={t("modsTable::viewName::renameIntro")}
        renaming={typeof naming === "object" ? naming.label : undefined}
        onClose={() => setNaming(undefined)}
        onSubmit={(name) => {
          if (typeof naming === "object") {
            onRenameView(naming.id, name);
          } else if (naming !== undefined) {
            onAddView(name, naming);
          }
          setNaming(undefined);
        }}
      />
    </>
  );
};

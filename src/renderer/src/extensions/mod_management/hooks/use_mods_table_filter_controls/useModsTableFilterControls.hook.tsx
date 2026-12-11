import type { ReactNode } from "react";
import React from "react";
import { useTranslation } from "react-i18next";
import { useSelector } from "react-redux";

import { knownCategories } from "@/extensions/category_management/selectors";
import type { IFilterChipsItem } from "@/ui/components/filters/filter_chips/FilterChips";
import type { IFilterMenuItem } from "@/ui/components/filters/filter_menu/FilterMenu";
import type { IIconProp } from "@/ui/components/icon/Icon";
import type { IDropdownSize } from "@/ui/components/popover/popoverPanelClass";
import { nxmCollectionOutline } from "@/ui/icon-paths";

import { ModsTableCategoryMenu } from "../../components/mods_table_category_menu/ModsTableCategoryMenu";
import { ModsTableCollectionMenu } from "../../components/mods_table_collection_menu/ModsTableCollectionMenu";
import { ModsTableStatusMenu } from "../../components/mods_table_filters/ModsTableStatusMenu";
import { ModsTableUpdateMenu } from "../../components/mods_table_update_menu/ModsTableUpdateMenu";
import type { IModWithState } from "../../types/IModProps";
import {
  type CollectionMemberships,
  type IModsTableFilters,
  NO_CATEGORY,
  NO_COLLECTION,
  NO_MODS_TABLE_FILTERS,
} from "../../util/mods_table_filters/modsTableFilters";
import { displayName, hasCollections } from "../../util/mods_table_views/modsTableViews";
import type { ModsTableViewSource } from "../use_mods_table_analytics/useModsTableAnalytics.hook";

type FilterKey = keyof IModsTableFilters;

/** How a filter's choices were opened. */
interface IFilterPanelOptions {
  /** Dismisses the choices. */
  onSelect: () => void;
  /** Goes back to the Filter menu; set only when opened from it, which alone offers a reset. */
  onClose?: () => void;
}

/** A filter's choices' props, as they were opened. */
interface IPanelPropsOptions extends IFilterPanelOptions {
  /** The filter's key. */
  key: FilterKey;
}

/** A filter's choices. */
type FilterPanel = (options: IFilterPanelOptions) => ReactNode;

/** One filter, as the Filter menu offers it and its chip shows it. */
interface IFilterControl {
  /** The filter's key, which is also its menu item's and chip's id. */
  id: FilterKey;
  /** Its name. */
  label: string;
  /** Its icon. */
  icon: IIconProp;
  /** Whether the Filter menu offers it. */
  isOffered: boolean;
  /** Its chip's label and remove label while it narrows the mods; undefined while it doesn't. */
  chip: { label: string; removeLabel: string } | undefined;
  /** Its chip's panel size, where its choices need more room. */
  panelSize?: IDropdownSize;
  /** Its choices. */
  panel: FilterPanel;
}

interface IUseModsTableFilterControlsOptions {
  /** The game's mods before any filter, which the Category and Collection menus count. */
  mods: { [id: string]: IModWithState };
  /** The collections each mod belongs to. */
  memberships: CollectionMemberships;
  /** Which mods the open view shows. */
  filters: IModsTableFilters;
  /** Which of its filters differ from the view's defaults, or on the user's own, from those it saved. */
  changedFilters: FilterKey[];
  /** Changes some of the open view's filters. */
  onFiltersChange: (change: Partial<IModsTableFilters>) => void;
  /** Puts the given filters, or all of them, back as the open view has them; `source` says how. */
  onResetFilters: (source: ModsTableViewSource, keys: FilterKey[] | undefined) => void;
  /** Whether the open view is the user's own, whose resets clear changes since its last save. */
  isOwnView: boolean;
}

/**
 * The Mods table's filters as the toolbar shows them: the Filter menu's items, a chip for each
 * filter narrowing the mods, and clearing some of them at once. A filter's choices reset only
 * from the Filter menu, as Browse's chips have none.
 */
export const useModsTableFilterControls = ({
  mods,
  memberships,
  filters,
  changedFilters,
  onFiltersChange,
  onResetFilters,
  isOwnView,
}: IUseModsTableFilterControlsOptions) => {
  const { t } = useTranslation("mod_management");
  const categories = useSelector(knownCategories);

  /** Each filter's reset: back to the defaults, or on the user's own view, to its last save. */
  const resetLabels: Record<FilterKey, string> = isOwnView
    ? {
        status: t("modsTable::filters::clearStatusChanges"),
        update: t("modsTable::filters::update::clearChanges"),
        category: t("modsTable::filters::category::clearChanges"),
        collection: t("modsTable::filters::collection::clearChanges"),
      }
    : {
        status: t("modsTable::filters::resetStatus"),
        update: t("modsTable::filters::update::reset"),
        category: t("modsTable::filters::category::reset"),
        collection: t("modsTable::filters::collection::reset"),
      };

  /** A filter's choices' props: from the Filter menu, a way back and, while it's changed, a reset. */
  const panelProps = ({ key, onSelect, onClose }: IPanelPropsOptions) => ({
    onClose,
    reset:
      onClose && changedFilters.includes(key)
        ? { label: resetLabels[key], onReset: () => onResetFilters("filter_menu", [key]) }
        : undefined,
    onSelect,
  });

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

  const controls: IFilterControl[] = [
    {
      id: "status",
      label: t("modsTable::filters::status"),
      icon: "toggle_on",
      isOffered: true,
      chip: filters.status.length
        ? {
            label:
              filters.status.length === 1
                ? t(`modsTable::filters::${filters.status[0]}`)
                : t("modsTable::filters::statusCount", { count: filters.status.length }),
            removeLabel: t("modsTable::filters::clearStatus"),
          }
        : undefined,
      panel: (options) => (
        <ModsTableStatusMenu
          status={filters.status}
          onChange={(status) => onFiltersChange({ status })}
          {...panelProps({ key: "status", ...options })}
        />
      ),
    },
    {
      id: "update",
      label: t("modsTable::filters::update::label"),
      icon: "download",
      isOffered: true,
      chip:
        filters.update !== "all"
          ? {
              label:
                filters.update === "available"
                  ? t("modsTable::filters::update::chip::available")
                  : t("modsTable::filters::update::chip::current"),
              removeLabel: t("modsTable::filters::update::clear"),
            }
          : undefined,
      panel: (options) => (
        <ModsTableUpdateMenu
          update={filters.update}
          onChange={(update) => onFiltersChange({ update })}
          {...panelProps({ key: "update", ...options })}
        />
      ),
    },
    {
      id: "category",
      label: t("modsTable::filters::category::label"),
      icon: "label",
      isOffered: true,
      chip: filters.category.length
        ? {
            label:
              (filters.category.length === 1 && categoryLabel(filters.category[0])) ||
              t("modsTable::filters::category::count", { count: filters.category.length }),
            removeLabel: t("modsTable::filters::category::clear"),
          }
        : undefined,
      panelSize: "md",
      panel: (options) => (
        <ModsTableCategoryMenu
          category={filters.category}
          mods={mods}
          onChange={(category) => onFiltersChange({ category })}
          {...panelProps({ key: "category", ...options })}
        />
      ),
    },
    {
      id: "collection",
      label: t("modsTable::filters::collection::label"),
      icon: { path: nxmCollectionOutline },
      isOffered: hasCollections(mods),
      chip: filters.collection.length
        ? {
            label:
              filters.collection.length === 1
                ? collectionLabel(filters.collection[0])
                : t("modsTable::filters::collection::count", {
                    count: filters.collection.length,
                  }),
            removeLabel: t("modsTable::filters::collection::clear"),
          }
        : undefined,
      panelSize: "md",
      panel: (options) => (
        <ModsTableCollectionMenu
          collection={filters.collection}
          memberships={memberships}
          mods={mods}
          onChange={(collection) => onFiltersChange({ collection })}
          {...panelProps({ key: "collection", ...options })}
        />
      ),
    },
  ];

  /** Clears the filters with these ids, as the view has none. */
  const clearFilters = (ids: string[]) =>
    onFiltersChange(
      Object.fromEntries(
        controls
          .filter(({ id }) => ids.includes(id))
          .map(({ id }) => [id, NO_MODS_TABLE_FILTERS[id]]),
      ),
    );

  const menuItems: IFilterMenuItem[] = controls
    .filter(({ isOffered }) => isOffered)
    .map(({ id, label, icon, panel }) => ({
      id,
      label,
      icon,
      testId: `mods-table-filter-${id}`,
      panel: ({ close, dismiss }) => panel({ onSelect: dismiss, onClose: close }),
    }));

  const chips: IFilterChipsItem[] = controls.flatMap(
    ({ id, label, icon, chip, panelSize, panel }) =>
      chip
        ? [
            {
              id,
              name: label,
              icon,
              label: chip.label,
              removeLabel: chip.removeLabel,
              panelSize,
              panel: ({ close }) => panel({ onSelect: close }),
              onRemove: () => clearFilters([id]),
            },
          ]
        : [],
  );

  return { menuItems, chips, clearFilters };
};

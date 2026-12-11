import React from "react";
import { useTranslation } from "react-i18next";

import { FilterMenu } from "@/ui/components/filters/filter_menu/FilterMenu";

import type { IModCategories } from "../../../hooks/use_mod_search/useModSearch.hook";
import { MOD_FILTERS } from "../../../util/mod_filters/modFilterList";
import type { IModFilters } from "../../../util/mod_views/modViews";
import { ModFilterPanel } from "./ModFilterPanel";

interface IModFiltersProps {
  /** Which mods the open view shows. */
  filters: IModFilters;
  /** Which of them differ from the view's own, which the resets put back. */
  changedFilters: Array<keyof IModFilters>;
  /** Whether the user's content preferences show adult content. */
  canSeeAdult: boolean;
  /** Whether the user is logged in. */
  isLoggedIn: boolean;
  /** The game's categories, for the category filter. */
  categories: IModCategories;
  /** Changes some of them. */
  onChange: (change: Partial<IModFilters>) => void;
  /** Puts one back as the view has it. */
  onResetFilter: (key: keyof IModFilters) => void;
  /** Puts them all back as the view has them. */
  onReset: () => void;
  /** Whether the open view is the user's own, whose resets clear changes since its last save. */
  isOwnView: boolean;
  /** Dismisses the filters once one's been picked. */
  onSelect: () => void;
}

/**
 * The filter button's menu for Browse's mods: a row for each filter, opening its submenu; a note
 * that more are coming; and, while any differs from the view's own, a reset that puts them back.
 */
export const ModFilters = ({
  filters,
  changedFilters,
  canSeeAdult,
  isLoggedIn,
  categories,
  onChange,
  onResetFilter,
  onReset,
  onSelect,
  isOwnView,
}: IModFiltersProps) => {
  const { t } = useTranslation();
  const changedCount = changedFilters.length;

  /** The reset for all of them: back to the defaults, or on the user's own view, to its last save. */
  const resetLabel = () => {
    if (isOwnView) {
      return changedCount === 1
        ? t("Clear 1 unsaved filter")
        : t("Clear {{count}} unsaved filters", { count: changedCount });
    }

    return changedCount === 1
      ? t("Reset 1 filter to default")
      : t("Reset {{count}} filters to default", { count: changedCount });
  };

  return (
    <FilterMenu
      comingSoon={t("More filters coming soon...")}
      items={MOD_FILTERS.map((filter) => ({
        id: filter.key,
        label: filter.label(t),
        icon: filter.icon,
        panel: ({ close, dismiss }) => (
          <ModFilterPanel
            canSeeAdult={canSeeAdult}
            categories={categories}
            filter={filter}
            filters={filters}
            isLoggedIn={isLoggedIn}
            reset={
              changedFilters.includes(filter.key)
                ? {
                    label: isOwnView ? filter.clearChangesLabel(t) : filter.resetLabel(t),
                    onReset: () => onResetFilter(filter.key),
                  }
                : undefined
            }
            onChange={onChange}
            onClose={close}
            onSelect={dismiss}
          />
        ),
      }))}
      label={t("Filters")}
      resetLabel={resetLabel()}
      onReset={changedCount ? onReset : undefined}
      onSelect={onSelect}
    />
  );
};

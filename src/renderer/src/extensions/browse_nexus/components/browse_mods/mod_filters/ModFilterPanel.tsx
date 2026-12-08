import React from "react";

import type { IFilterChoicesReset } from "@/ui/components/filters/filter_choices_menu/FilterChoicesMenu";

import type { IModCategories } from "../../../hooks/use_mod_search/useModSearch.hook";
import type { IAdultContentAccess, IModFilter } from "../../../util/mod_filters/modFilter.types";
import type { IModFilters } from "../../../util/mod_views/modViews";
import { ModCategoryMenu } from "./mod_category_menu/ModCategoryMenu";
import { ModFilterMenu } from "./ModFilterMenu";

interface IModFilterPanelProps extends IAdultContentAccess {
  /** The filter it's for. */
  filter: IModFilter;
  /** Which mods the open view shows, as the user sees them. */
  filters: IModFilters;
  /** The game's categories, for the category filter. */
  categories: IModCategories;
  /** Changes the filter. */
  onChange: (change: Partial<IModFilters>) => void;
  /** Puts the filter back as the view has it, and what that says; offered while it differs. */
  reset?: IFilterChoicesReset;
  /** Goes back to the menu this one opened from, for a submenu. */
  onClose?: () => void;
  /** Dismisses the menu once a choice has been picked. */
  onSelect: () => void;
}

/**
 * A filter's menu, as its kind has it: the game's categories for the category filter, its choices
 * for the rest. Its submenu in the Filter menu, and the menu its chip opens.
 */
export const ModFilterPanel = ({
  filter,
  categories,
  onChange,
  ...props
}: IModFilterPanelProps) => {
  if (filter.kind === "categories") {
    return (
      <ModCategoryMenu
        categories={categories}
        names={props.filters.categories}
        reset={props.reset}
        onChange={(names) => onChange({ categories: names })}
        onClose={props.onClose}
        onSelect={props.onSelect}
      />
    );
  }

  return <ModFilterMenu {...props} filter={filter} onChange={onChange} />;
};

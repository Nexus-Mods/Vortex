import { createSelector } from "reselect";

import { allCategories, hideTopLevelCategory } from "../../selectors";
import { byCategoryOrder } from "../by_category_order/byCategoryOrder";
import { categoryPathIn } from "../retrieveCategoryPath";

/** A category to pick: its id, and its path as the user reads it. */
export interface ICategoryChoice {
  /** Its id, as a mod's `category` attribute keeps it. */
  value: string;
  /** Its path, e.g. "Armour > Heavy". */
  label: string;
}

/**
 * The active game's categories to pick from, in the order the user arranged them. Built again only
 * once the categories, or whether their top level is shown, change.
 */
export const categoryChoices = createSelector(
  [allCategories, hideTopLevelCategory],
  (categories, hideTopLevel): ICategoryChoice[] =>
    Object.keys(categories)
      .sort(byCategoryOrder(categories))
      .map((id) => ({ value: id, label: categoryPathIn(categories, id, hideTopLevel) })),
);

/**
 * Whether the new Mods table leaves the top level out of category paths: while the game's own, as
 * Nexus Mods sends every game's categories under it, is the only one, as it then says nothing. Once
 * the user has top levels of their own, paths are kept whole so theirs can be told apart.
 */
export const hidesSoleTopLevel = createSelector(
  [allCategories],
  (categories): boolean =>
    Object.values(categories).filter((category) => !category.parentCategory).length <= 1,
);

/**
 * The active game's categories to pick from, as {@link categoryChoices} gives them but leaving the
 * top level out by {@link hidesSoleTopLevel}, not the setting, and parted by ➤. One whose parent
 * is gone, as deleting a category leaves its children, goes by its own name.
 */
export const categoryChoicesBelowSoleTopLevel = createSelector(
  [allCategories, hidesSoleTopLevel],
  (categories, hideTopLevel): ICategoryChoice[] =>
    Object.keys(categories)
      .sort(byCategoryOrder(categories))
      .map((id) => ({
        value: id,
        label: categoryPathIn(categories, id, hideTopLevel, " ➤ ") ?? categories[id].name,
      })),
);

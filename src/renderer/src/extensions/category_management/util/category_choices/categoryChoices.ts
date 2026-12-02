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
 * The active game's categories to pick from, as {@link categoryChoices} gives them but with the
 * top level always left out of a path, whatever the setting: in the new Mods table's filter and
 * Properties panel every category is under the game's own, so it says nothing.
 */
export const categoryChoicesBelowTopLevel = createSelector(
  [allCategories],
  (categories): ICategoryChoice[] =>
    Object.keys(categories)
      .sort(byCategoryOrder(categories))
      .map((id) => ({ value: id, label: categoryPathIn(categories, id, true) })),
);

import type { ICategoryDictionary } from "../../types/ICategoryDictionary";
import { byCategoryOrder } from "../by_category_order/byCategoryOrder";

/**
 * Whether following a category's parents leads back to it: it's its own parent, or one of a loop
 * (A → B → A), as an extension's `setCategory` or older saved categories can leave it.
 */
const isInParentLoop = (categories: ICategoryDictionary, id: string): boolean => {
  const visited = new Set<string>();
  let parent = categories[id].parentCategory;
  while (parent !== undefined && categories[parent] !== undefined && !visited.has(parent)) {
    if (parent === id) {
      return true;
    }
    visited.add(parent);
    parent = categories[parent].parentCategory;
  }
  return false;
};

/**
 * The categories under each category, in the order the user arranged them, "" holding the top
 * level's. One whose parent has gone, or one of a loop of parents, is at the top level, as
 * nothing would reach it from there otherwise, so it can still be picked.
 */
export const categoryChildren = (categories: ICategoryDictionary): Map<string, string[]> => {
  const children = new Map<string, string[]>();
  Object.keys(categories)
    .sort(byCategoryOrder(categories))
    .forEach((id) => {
      const parent = categories[id].parentCategory;
      const key =
        parent !== undefined && categories[parent] !== undefined && !isInParentLoop(categories, id)
          ? parent
          : "";
      children.set(key, [...(children.get(key) ?? []), id]);
    });
  return children;
};

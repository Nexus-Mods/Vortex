import type { ICategoryDictionary } from "../../types/ICategoryDictionary";

const orderOf = (categories: ICategoryDictionary, id: string) => {
  const { order } = categories[id];
  return typeof order === "number" && Number.isFinite(order) ? order : 0;
};

/**
 * Sorts category ids into the order the user arranged them. One without a numeric `order`, as an
 * extension's `setCategory` can leave it, counts as 0, and ties go by id, so the order is stable.
 */
export const byCategoryOrder =
  (categories: ICategoryDictionary) =>
  (lhs: string, rhs: string): number =>
    orderOf(categories, lhs) - orderOf(categories, rhs) ||
    lhs.localeCompare(rhs, undefined, { numeric: true });

import type { IModCategoryFilter } from "../modFilter.types";

/** The most category names the API takes in one search. */
export const MAX_CATEGORIES = 100;

/**
 * The category filter: mods in any of the game's categories ticked, by name, each covering the
 * categories under it, as the API matches them.
 */
export const categoryFilter: IModCategoryFilter = {
  kind: "categories",
  key: "categories",
  label: (t) => t("Category"),
  icon: "label",
  chipLabel: (t, names) =>
    names.length === 1 ? names[0] : t("{{count}} category", { count: names.length }),
  resetLabel: (t) => t("Reset category to default"),
  clearChangesLabel: (t) => t("Clear unsaved category"),
  removeLabel: (t) => t("Remove category filter"),
  toSearch: (filters) => {
    if (!filters.categories.length) {
      return {};
    }

    return { categories: filters.categories };
  },
  eventProps: (filters) => ({ categories: filters.categories }),
  track: (tracker, { view, filters, previous, source }) =>
    tracker.trackCategoryFilterChanged({
      view,
      categories: filters.categories,
      previous_categories: previous.categories,
      source,
    }),
};

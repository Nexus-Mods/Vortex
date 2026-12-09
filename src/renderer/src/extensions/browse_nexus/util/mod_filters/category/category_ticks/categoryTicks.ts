import type { ModCategory } from "@/extensions/nexus_integration/queries/mod_categories/modCategories.query";

/** A game's categories, and the names ticked. */
interface ICategoryTicksOptions {
  /** The game's categories. */
  categories: readonly ModCategory[];
  /** The names ticked, each covering what's under it. */
  names: readonly string[];
}

/** A category to tick or untick, among the game's. */
interface IToggleCategoryOptions extends ICategoryTicksOptions {
  /** The category's id. */
  id: string;
}

/** Each category by its id. */
const byId = (categories: readonly ModCategory[]) =>
  new Map(categories.map((category) => [category.id, category]));

/** A category among the game's, by id. */
interface ILineageOptions {
  /** The game's categories, by id. */
  byIds: Map<string, ModCategory>;
  /** The category's id. */
  id: string;
}

/** A category and those it sits under, itself first, up to its top level. */
const lineage = ({ byIds, id }: ILineageOptions): ModCategory[] => {
  const chain: ModCategory[] = [];
  let category = byIds.get(id);

  while (category && !chain.includes(category)) {
    chain.push(category);

    if (!category.parent_id) {
      break;
    }

    category = byIds.get(category.parent_id);
  }

  return chain;
};

/** Every category under one, however deep, each once even where parents loop. */
const descendants = ({
  categories,
  id,
}: Pick<IToggleCategoryOptions, "categories" | "id">): ModCategory[] => {
  const found = new Set<ModCategory>();
  const visit = (parentId: string) =>
    categories
      .filter((category) => category.parent_id === parentId && !found.has(category))
      .forEach((child) => {
        found.add(child);
        visit(child.id);
      });

  visit(id);
  return [...found].filter((category) => category.id !== id);
};

/**
 * The ids that show ticked: those whose name is ticked, and everything under them. Ticks go by name,
 * as the search does, so categories sharing a name in one game tick together.
 */
export const tickedCategoryIds = ({ categories, names }: ICategoryTicksOptions): string[] => {
  const byIds = byId(categories);

  return categories
    .filter((category) =>
      lineage({ byIds, id: category.id }).some((each) => names.includes(each.name)),
    )
    .map(({ id }) => id);
};

/**
 * The names ticked once a category is toggled, the fewest that cover the same: ticking one covers
 * everything under it, so their names go; unticking one under a ticked category unticks that
 * category and ticks the rest under it instead.
 */
export const toggleCategory = ({ categories, names, id }: IToggleCategoryOptions): string[] => {
  const byIds = byId(categories);
  const chain = lineage({ byIds, id });
  const [category] = chain;

  if (!category) {
    return [...names];
  }

  const under = new Set(descendants({ categories, id }).map(({ name }) => name));
  const top = chain.findLastIndex((each) => names.includes(each.name));

  if (top === -1) {
    return [...names.filter((name) => !under.has(name)), category.name];
  }

  const path = chain.slice(0, top + 1);
  const unticked = new Set([...path.map(({ name }) => name), ...under]);
  const siblings = path
    .slice(1)
    .flatMap((parent, index) =>
      categories
        .filter((each) => each.parent_id === parent.id && each.id !== path[index].id)
        .map(({ name }) => name),
    );

  return [...new Set([...names.filter((name) => !unticked.has(name)), ...siblings])];
};

/** A game's categories, the names ticked, and the most a search takes. */
interface ICategoriesOverLimitOptions extends ICategoryTicksOptions {
  /** The most names a search takes. */
  limit: number;
}

/**
 * The ids whose toggle would leave more names ticked than a search takes, and more than now:
 * unticked ones at the limit, and ones under a ticked parent whose untick swaps it for too many.
 */
export const categoriesOverLimit = ({
  categories,
  names,
  limit,
}: ICategoriesOverLimitOptions): Set<string> =>
  new Set(
    categories
      .filter(({ id }) => {
        const next = toggleCategory({ categories, names, id }).length;
        return next > limit && next > names.length;
      })
      .map(({ id }) => id),
  );

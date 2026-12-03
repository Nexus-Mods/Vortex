import type { VortexGameId } from "@vortex/shared";

import type { ICategoryDictionary } from "../../../category_management/types/ICategoryDictionary";
import { MOD_TYPE as COLLECTION_TYPE } from "../../../collections/constants";
import type { IModWithState } from "../../types/IModProps";
import { modCategory } from "../mod_category/modCategory";
import { modHasUpdate } from "../mod_has_update/modHasUpdate";

/** A status the Mods table can be filtered to. */
export type ModsTableStatus = "enabled" | "disabled" | "uninstalled";

/** The statuses, in the Status submenu's order. */
export const MODS_TABLE_STATUSES: readonly ModsTableStatus[] = [
  "enabled",
  "disabled",
  "uninstalled",
];

/**
 * Which mods the Update status filter shows: every one, ones with an update out, or ones
 * without.
 */
export type ModsTableUpdateStatus = "all" | "available" | "current";

/** The update statuses, in the Update status submenu's order. */
export const MODS_TABLE_UPDATE_STATUSES: readonly ModsTableUpdateStatus[] = [
  "all",
  "available",
  "current",
];

/**
 * The Category filter's id for mods with no category, starting with a colon, as category ids,
 * Nexus Mods' numbers and the ids Vortex gives the user's own, never do.
 */
export const NO_CATEGORY = ":no_category";

/** What a view filters the mods by. */
export interface IModsTableFilters {
  /** The statuses to show; none ticked shows every mod. */
  status: ModsTableStatus[];
  /** The update status to show; `"all"` shows every mod. */
  update: ModsTableUpdateStatus;
  /** The active game's category ids to show, with {@link NO_CATEGORY}; none ticked shows every mod. */
  category: string[];
}

/** Each game's ticked category ids. */
export type CategoriesByGame = Partial<Record<VortexGameId, string[]>>;

/**
 * The filters as a view saves them: its ticked categories per game, as each game numbers its own
 * categories and views are kept across games.
 */
export type ModsTableStoredFilters = Omit<IModsTableFilters, "category"> & {
  /** Each game's ticked category ids. */
  category: CategoriesByGame;
};

/** Each game's ticked categories but one game's. */
export const withoutGame = (category: CategoriesByGame, gameId: VortexGameId): CategoriesByGame =>
  Object.fromEntries(Object.entries(category).filter(([id]) => id !== gameId));

/** No filter narrowing the mods: every view's default. */
export const NO_MODS_TABLE_FILTERS: IModsTableFilters = { status: [], update: "all", category: [] };

/** Whether two lists hold the same values, in any order. */
const sameValues = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((value) => b.includes(value));

/** Which filters differ between two sets, a filter's values compared in any order. */
export const changedFilterKeys = (
  filters: IModsTableFilters,
  from: IModsTableFilters,
): Array<keyof IModsTableFilters> => {
  return [
    ...(sameValues(filters.status, from.status) ? [] : (["status"] as const)),
    ...(filters.update === from.update ? [] : (["update"] as const)),
    ...(sameValues(filters.category, from.category) ? [] : (["category"] as const)),
  ];
};

/** Whether any filter narrows the mods. */
export const isFilteringMods = (filters: IModsTableFilters): boolean =>
  changedFilterKeys(filters, NO_MODS_TABLE_FILTERS).length > 0;

/** A mod's status for the filter; one installing has none, as no filter hides it. */
const statusOf = (
  mod: IModWithState,
  isEnabled: (mod: IModWithState) => boolean,
): ModsTableStatus => {
  if (mod.state === "downloaded") {
    return "uninstalled";
  }

  return isEnabled(mod) ? "enabled" : "disabled";
};

/**
 * Whether a mod shows under an update status. A mod that's only downloaded counts too, as its
 * Version cell offers the update and the Version grouping puts it under "Update available".
 */
const showsUnderUpdate = (mod: IModWithState, update: ModsTableUpdateStatus): boolean =>
  update === "all" || modHasUpdate(mod) === (update === "available");

/**
 * A mod's category id for the Category filter: its first, as its column shows it, or
 * {@link NO_CATEGORY} when it has none, or one the game's categories don't have. Before they're
 * known, an id is kept as it is, as there's no telling it's unknown.
 */
export const categoryIdOf = (
  mod: IModWithState,
  categories: ICategoryDictionary | undefined,
): string => {
  const id = modCategory(mod);

  if (!id || (categories && !categories[id])) {
    return NO_CATEGORY;
  }

  return id;
};

/** The mods to filter, and what by. */
export interface IFilterModsOptions {
  /** The game's mods. */
  mods: { [id: string]: IModWithState };
  /** The filters to apply. */
  filters: IModsTableFilters;
  /** Whether a mod is enabled in the active profile. */
  isEnabled: (mod: IModWithState) => boolean;
  /** The active game's categories; unset while they aren't known. */
  categories: ICategoryDictionary | undefined;
}

/**
 * The mods every filter keeps, the same mods while none narrows them. Installing mods and
 * collections, whose groups head their members, always stay.
 */
export const filterMods = ({
  mods,
  filters,
  isEnabled,
  categories,
}: IFilterModsOptions): { [id: string]: IModWithState } => {
  if (!isFilteringMods(filters)) {
    return mods;
  }

  return Object.fromEntries(
    Object.entries(mods).filter(([, mod]) => {
      if (mod.type === COLLECTION_TYPE || mod.state === "installing") {
        return true;
      }

      const keptByStatus =
        !filters.status.length || filters.status.includes(statusOf(mod, isEnabled));
      const keptByCategory =
        !filters.category.length || filters.category.includes(categoryIdOf(mod, categories));

      return keptByStatus && keptByCategory && showsUnderUpdate(mod, filters.update);
    }),
  );
};

/**
 * How many of the mods count under each category id and {@link NO_CATEGORY}. Collections and
 * installing mods don't, as every filter keeps them.
 */
export const countModsByCategory = (
  mods: { [id: string]: IModWithState },
  categories: ICategoryDictionary | undefined,
): Map<string, number> => {
  const counts = new Map<string, number>();

  Object.values(mods).forEach((mod) => {
    if (mod.type === COLLECTION_TYPE || mod.state === "installing") {
      return;
    }

    const id = categoryIdOf(mod, categories);
    counts.set(id, (counts.get(id) ?? 0) + 1);
  });

  return counts;
};

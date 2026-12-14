import type { VortexGameId } from "@vortex/shared";

import type { ICategoryDictionary } from "../../../category_management/types/ICategoryDictionary";
import { MOD_TYPE as COLLECTION_TYPE } from "../../../collections/constants";
import type { IMod } from "../../types/IMod";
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

/** The Collection filter's id for mods in no collection; a colon starts no mod id. */
export const NO_COLLECTION = ":no_collection";

/** The collections each mod belongs to, by mod id. */
export type CollectionMemberships = { [modId: string]: IMod[] };

/** What a view filters the mods by. */
export interface IModsTableFilters {
  /** The statuses to show; none ticked shows every mod. */
  status: ModsTableStatus[];
  /** The update status to show; `"all"` shows every mod. */
  update: ModsTableUpdateStatus;
  /** The active game's category ids to show, with {@link NO_CATEGORY}; none ticked shows every mod. */
  category: string[];
  /** The active game's collection mod ids to show, with {@link NO_COLLECTION}; none ticked shows every mod. */
  collection: string[];
}

/** The filters whose ticked ids belong to one game, and are kept per game. */
export const PER_GAME_FILTERS = ["category", "collection"] as const;

/** A filter whose ticked ids belong to one game. */
export type PerGameFilter = (typeof PER_GAME_FILTERS)[number];

/** Each game's ticked ids. */
export type IdsByGame = Partial<Record<VortexGameId, string[]>>;

/**
 * The filters as a view saves them: its ticked categories and collections per game, as each game
 * has its own and views are kept across games.
 */
export type ModsTableStoredFilters = Omit<IModsTableFilters, PerGameFilter> &
  Record<PerGameFilter, IdsByGame>;

/** Each game's ticked ids but one game's. */
export const withoutGame = (ids: IdsByGame, gameId: VortexGameId): IdsByGame =>
  Object.fromEntries(Object.entries(ids).filter(([id]) => id !== gameId));

/** No filter narrowing the mods: every view's default. */
export const NO_MODS_TABLE_FILTERS: IModsTableFilters = {
  status: [],
  update: "all",
  category: [],
  collection: [],
};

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
    ...(sameValues(filters.collection, from.collection) ? [] : (["collection"] as const)),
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

/** Whether every filter keeps a mod: collections, whose groups head their members, and installing mods. */
const isAlwaysKept = (mod: IModWithState): boolean =>
  mod.type === COLLECTION_TYPE || mod.state === "installing";

/** A mod, and the collections each mod belongs to. */
interface ICollectionIdsOfOptions {
  /** The mod. */
  mod: IModWithState;
  /** The collections each mod belongs to. */
  memberships: CollectionMemberships;
}

/** The ids of the collections a mod is in, each once, or {@link NO_COLLECTION} alone for none. */
const collectionIdsOf = ({ mod, memberships }: ICollectionIdsOfOptions): string[] => {
  const collections = memberships[mod.id] ?? [];

  if (!collections.length) {
    return [NO_COLLECTION];
  }

  return [...new Set(collections.map((coll) => coll.id))];
};

/** A mod, and the collections to look for it in. */
interface IIsInCollectionOptions {
  /** The mod. */
  mod: IModWithState;
  /** The collection ids ticked, with {@link NO_COLLECTION}. */
  collection: string[];
  /** The collections each mod belongs to. */
  memberships: CollectionMemberships;
}

/**
 * Whether a mod is in any of the collection ids, or in none when they hold
 * {@link NO_COLLECTION}.
 */
const isInCollection = ({ mod, collection, memberships }: IIsInCollectionOptions): boolean =>
  collectionIdsOf({ mod, memberships }).some((id) => collection.includes(id));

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
  /** The collections each mod belongs to. */
  memberships: CollectionMemberships;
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
  memberships,
}: IFilterModsOptions): { [id: string]: IModWithState } => {
  if (!isFilteringMods(filters)) {
    return mods;
  }

  return Object.fromEntries(
    Object.entries(mods).filter(([, mod]) => {
      if (isAlwaysKept(mod)) {
        return true;
      }

      const keptByStatus =
        !filters.status.length || filters.status.includes(statusOf(mod, isEnabled));
      const keptByCategory =
        !filters.category.length || filters.category.includes(categoryIdOf(mod, categories));

      const keptByCollection =
        !filters.collection.length ||
        isInCollection({ mod, collection: filters.collection, memberships });

      return (
        keptByStatus && keptByCategory && keptByCollection && showsUnderUpdate(mod, filters.update)
      );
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
    if (isAlwaysKept(mod)) {
      return;
    }

    const id = categoryIdOf(mod, categories);
    counts.set(id, (counts.get(id) ?? 0) + 1);
  });

  return counts;
};

/** The mods to count, and the collections each belongs to. */
export interface ICountModsByCollectionOptions {
  /** The game's mods. */
  mods: { [id: string]: IModWithState };
  /** The collections each mod belongs to. */
  memberships: CollectionMemberships;
}

/**
 * How many of the mods count under each collection they're in, and {@link NO_COLLECTION} for
 * those in none. Collections and installing mods don't, as every filter keeps them.
 */
export const countModsByCollection = ({
  mods,
  memberships,
}: ICountModsByCollectionOptions): Map<string, number> => {
  const counts = new Map<string, number>();
  const add = (id: string) => counts.set(id, (counts.get(id) ?? 0) + 1);

  Object.values(mods).forEach((mod) => {
    if (isAlwaysKept(mod)) {
      return;
    }

    collectionIdsOf({ mod, memberships }).forEach(add);
  });

  return counts;
};

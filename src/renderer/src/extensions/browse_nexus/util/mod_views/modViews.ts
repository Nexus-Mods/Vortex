import type { NexusGameDomain } from "@vortex/shared";

import type { ModsSearchRequest } from "@/extensions/nexus_integration/queries/mod_search/modSearch.query";
import { sameValues } from "@/util/same_values/sameValues";

import type { IBrowseModsView } from "../../reducers/mods_views/modsViews";

/** Browse's view presets, each with a sort and filters of its own. */
export const ModPreset = {
  trending: "trending",
  popular: "popular",
  new: "new",
} as const;

export type ModPreset = (typeof ModPreset)[keyof typeof ModPreset];

/** Whether a view's id is a preset's, rather than a view of the user's own. */
export const isPreset = (view: string | undefined): view is ModPreset =>
  Object.values(ModPreset).some((preset) => preset === view);

/** A view as analytics names it: its preset, or `custom` for the user's own, never their name. */
export type TrackedView = ModPreset | "custom";

/** A view's analytics name, from its id. */
export const trackedViewOf = (viewId: string): TrackedView =>
  isPreset(viewId) ? viewId : "custom";

/** What the mods can be sorted by. */
export type ModSortField = ModsSearchRequest["sort"]["field"];

/** Which way round they're sorted. */
export type ModSortDirection = ModsSearchRequest["sort"]["direction"];

/** How far back the mods go, in days or all time. */
export type ModTimeRange = "1" | "7" | "14" | "28" | "365" | "all";

/** Whether adult mods are shown alongside the rest, left out, or shown alone. */
export type ModAdultContent = NonNullable<ModsSearchRequest["filters"]["adult"]>;

/** How a view sorts the mods. */
export interface IModSort {
  /** What they're sorted by. */
  field: ModSortField;
  /** Which way round. */
  direction: ModSortDirection;
}

/** Which of the active game's mods a view shows. */
export interface IModFilters {
  /** How far back they go: created within it, or updated within it for `updated`. */
  timeRange: ModTimeRange;
  /** Whether adult mods are shown alongside the rest, left out, or shown alone. */
  adult: ModAdultContent;
  /** The game's category names ticked, each covering those under it; none shows every mod. */
  categories: string[];
}

/** Each game's ticked category names. */
export type CategoryNamesByGame = Partial<Record<NexusGameDomain, string[]>>;

/**
 * The filters as a view keeps them: its ticked categories per game, as each game has its own and
 * views are kept across games.
 */
export type ModStoredFilters = Omit<IModFilters, "categories"> & {
  /** Each game's ticked category names. */
  categories: CategoryNamesByGame;
};

/** What's changed about a view's sort and filters, over how it comes or was saved. */
export interface IModViewChange {
  /** The parts of its sort that changed. */
  sort?: Partial<IModSort>;
  /** The filters that changed, categories for every game changed. */
  filters?: Partial<ModStoredFilters>;
}

/** Each preset's sort as it comes: Trending the most endorsed, Most popular the most downloaded. */
export const PRESET_SORTS: Record<ModPreset, IModSort> = {
  trending: { field: "endorsements", direction: "desc" },
  popular: { field: "downloads", direction: "desc" },
  new: { field: "new", direction: "desc" },
};

/** Each preset's filters as they come. */
export const PRESET_FILTERS: Record<ModPreset, IModFilters> = {
  trending: { timeRange: "7", adult: "include", categories: [] },
  popular: { timeRange: "all", adult: "include", categories: [] },
  new: { timeRange: "all", adult: "include", categories: [] },
};

/** No filter narrowing the mods, which saved filters go over, for any added since. */
export const NO_FILTERS: IModFilters = { timeRange: "all", adult: "include", categories: [] };

/** No game's categories ticked. */
const NO_CATEGORIES: CategoryNamesByGame = {};

/** A filter, and the two sets of filters to compare it in. */
interface ISameFilterOptions {
  /** The filter. */
  key: keyof IModFilters;
  /** One set of filters. */
  filters: IModFilters;
  /** The set it's compared with. */
  other: IModFilters;
}

/** Whether a filter has the same value in two sets of filters; ticked categories in any order. */
export const isSameFilter = ({ key, filters, other }: ISameFilterOptions): boolean => {
  if (key === "categories") {
    return sameValues(filters.categories, other.categories);
  }

  return filters[key] === other[key];
};

/** Every game's ticked categories, and the game whose are wanted. */
interface IGameCategoriesOptions {
  /** Every game's ticked categories. */
  categories: CategoryNamesByGame | undefined;
  /** The game; none has none. */
  gameDomain: NexusGameDomain | undefined;
}

/** One game's ticked categories, of every game's. */
const gameCategories = ({
  categories,
  gameDomain,
}: IGameCategoriesOptions): string[] | undefined => {
  if (!gameDomain) {
    return undefined;
  }

  return categories?.[gameDomain];
};

interface IToShownOptions {
  /** The filters as stored, with categories per game. */
  stored: Partial<ModStoredFilters> | undefined;
  /** The filters they go over. */
  base: IModFilters;
  /** The active game, whose categories show; none shows the base's. */
  gameDomain: NexusGameDomain | undefined;
}

/** The filters the active game shows: the stored ones over the base, with its categories. */
export const toShownFilters = ({ stored, base, gameDomain }: IToShownOptions): IModFilters => {
  const { categories, ...rest } = stored ?? {};

  return {
    ...base,
    ...rest,
    categories: gameCategories({ categories, gameDomain }) ?? base.categories,
  };
};

interface IToStoredOptions {
  /** The filters to keep, as the active game shows them. */
  change: Partial<IModFilters>;
  /** What's kept already, whose other games' categories stay. */
  stored: Partial<ModStoredFilters> | undefined;
  /** The active game, whose categories the change holds; none keeps no categories. */
  gameDomain: NexusGameDomain | undefined;
}

/** Filters as a view keeps them: a change to categories, for the active game alone. */
export const toStoredFilters = ({
  change,
  stored,
  gameDomain,
}: IToStoredOptions): Partial<ModStoredFilters> => {
  const { categories, ...rest } = change;

  if (!categories || !gameDomain) {
    return rest;
  }

  return {
    ...rest,
    categories: { ...(stored?.categories ?? NO_CATEGORIES), [gameDomain]: categories },
  };
};

/** Stored filter changes, and the stored filters they change. */
interface IChangedStoredFiltersOptions {
  /** The stored filter changes. */
  change: Partial<ModStoredFilters>;
  /** The stored filters they change. */
  from: Partial<ModStoredFilters>;
}

/**
 * A view's stored filter changes, keeping only what differs from what they change: categories for
 * the games whose ticks differ. None at all, once nothing does.
 */
export const changedStoredFilters = ({
  change,
  from,
}: IChangedStoredFiltersOptions): Partial<ModStoredFilters> => {
  const { categories, ...rest } = change;
  const changed: Partial<ModStoredFilters> = Object.fromEntries(
    Object.entries(rest).filter(
      ([key, value]) => value !== { ...NO_FILTERS, ...from }[key as keyof typeof rest],
    ),
  );
  const changedCategories = Object.fromEntries(
    Object.entries(categories ?? NO_CATEGORIES).filter(
      ([game, names]) => !sameValues(names ?? [], from.categories?.[game as NexusGameDomain] ?? []),
    ),
  );

  if (!Object.keys(changedCategories).length) {
    return changed;
  }

  return { ...changed, categories: changedCategories };
};

/** Stored filters, and the active game. */
interface IOtherGamesFiltersOptions {
  /** The stored filters. */
  filters: Partial<ModStoredFilters> | undefined;
  /** The active game, whose categories go. */
  gameDomain: NexusGameDomain | undefined;
}

/**
 * Stored filters with only other games' categories left, those a change for the active game alone
 * leaves be; undefined once there are none.
 */
export const otherGamesFilters = ({
  filters,
  gameDomain,
}: IOtherGamesFiltersOptions): Partial<ModStoredFilters> | undefined => {
  const others = Object.fromEntries(
    Object.entries(filters?.categories ?? NO_CATEGORIES).filter(([game]) => game !== gameDomain),
  );

  if (!Object.keys(others).length) {
    return undefined;
  }

  return { categories: others };
};

/** The open view's filters as stored, and what of them it saved. */
interface INewViewFiltersOptions {
  /** The open view's filters as stored, every game's categories saved and unsaved. */
  stored: ModStoredFilters;
  /** What the open view saved; none for a preset. */
  saved: Partial<ModStoredFilters> | undefined;
  /** The active game, whose unsaved categories the new view takes. */
  gameDomain: NexusGameDomain | undefined;
}

/**
 * Filters for a view saved from the open one: as stored, but with other games' categories as the
 * open view saved them, as their unsaved ones stay with it.
 */
export const newViewFilters = ({
  stored,
  saved,
  gameDomain,
}: INewViewFiltersOptions): ModStoredFilters => {
  const categories: CategoryNamesByGame = { ...saved?.categories };

  if (gameDomain && stored.categories[gameDomain]) {
    categories[gameDomain] = stored.categories[gameDomain];
  }

  return { ...stored, categories };
};

/** The preset Browse opens on, and goes back to when the open view is gone. */
export const DEFAULT_PRESET: ModPreset = ModPreset.trending;

/**
 * Filters as a user sees them: one who can't see adult content gets none, whatever was picked,
 * as the search would leave it out anyway.
 */
const forViewer = (filters: IModFilters, canSeeAdult: boolean): IModFilters =>
  canSeeAdult ? filters : { ...filters, adult: "exclude" };

/** The filters, of a set, that differ from another. */
const changedFilters = (filters: IModFilters, from: IModFilters) =>
  (Object.keys(filters) as Array<keyof IModFilters>).filter(
    (key) => !isSameFilter({ key, filters, other: from }),
  );

/** The open view, resolved: how it sorts and filters, and how that differs from how it comes. */
export interface IResolvedModView {
  /** A preset's id, or a view of the user's own. */
  viewId: string;
  /** Its name for analytics: its preset, or `custom`. */
  trackedView: TrackedView;
  /** How it sorts the mods, with any changes. */
  sort: IModSort;
  /** How it filters the mods as the user sees them: no adult mods for one who can't see them. */
  filters: IModFilters;
  /** The same, as kept with every game's categories: what saving it as a view keeps. */
  storedFilters: ModStoredFilters;
  /** Which filters narrow the mods. */
  activeFilters: Array<keyof IModFilters>;
  /** How many filters narrow the mods. */
  activeFilterCount: number;
  /** How a preset sorts as it comes, or how a view of the user's own was saved to. */
  baseSort: IModSort;
  /** A preset's filters as they come, or a user's own view's as saved, for the active game. */
  baseFilters: IModFilters;
  /** Whether its sort differs from its base sort. */
  canResetSort: boolean;
  /** Which of its filters differ from its base filters. */
  changedFilters: Array<keyof IModFilters>;
  /** How many of its filters differ from its base filters. */
  changedFilterCount: number;
  /** Whether its sort or filters differ from its base: a preset's from how it comes, a view of the user's own's from how it was saved. */
  isEdited: boolean;
}

/** The open view's id, the views it could be, and who's looking. */
interface IResolveModViewOptions {
  /** The open view's id: a preset's or the user's own; unset, the first preset. */
  selected: string | undefined;
  /** The user's own views. */
  custom: IBrowseModsView[];
  /** The presets' changes. */
  presetChanges: Partial<Record<ModPreset, IModViewChange>>;
  /** Whether the user can see adult content. */
  canSeeAdult: boolean;
  /** The active game, whose categories show; none shows no categories. */
  gameDomain: NexusGameDomain | undefined;
}

/**
 * The open view, from its id, the user's own views and the presets' changes: a view of the user's
 * own as saved with its unsaved changes, or a preset as it comes with its changes; the first
 * preset if the view is gone. Categories are the active game's. For a user who can't see adult
 * content, adult mods are left out, which isn't a change.
 */
export const resolveModView = ({
  selected,
  custom,
  presetChanges,
  canSeeAdult,
  gameDomain,
}: IResolveModViewOptions): IResolvedModView => {
  const saved = custom.find((view) => view.id === selected);
  const preset = isPreset(selected) ? selected : DEFAULT_PRESET;
  const viewId = saved?.id ?? preset;
  const change = (saved ? saved.unsaved : presetChanges[preset]) ?? {};
  const baseSort = saved?.sort ?? PRESET_SORTS[preset];
  const base = saved ? NO_FILTERS : PRESET_FILTERS[preset];
  const baseStored = saved?.filters ?? {};
  const baseFilters = toShownFilters({ stored: baseStored, base, gameDomain });
  const sort = { ...baseSort, ...change.sort };
  const { categories: _categories, ...baseRest } = baseFilters;
  const storedFilters: ModStoredFilters = {
    ...baseRest,
    ...baseStored,
    ...change.filters,
    categories: { ...baseStored.categories, ...change.filters?.categories },
  };
  const filters = forViewer(
    toShownFilters({ stored: change.filters, base: baseFilters, gameDomain }),
    canSeeAdult,
  );
  const canResetSort = sort.field !== baseSort.field || sort.direction !== baseSort.direction;
  const active = changedFilters(filters, forViewer(NO_FILTERS, canSeeAdult));
  const changed = changedFilters(filters, forViewer(baseFilters, canSeeAdult));

  return {
    viewId,
    trackedView: trackedViewOf(viewId),
    sort,
    filters,
    storedFilters,
    baseSort,
    baseFilters,
    activeFilters: active,
    activeFilterCount: active.length,
    canResetSort,
    changedFilters: changed,
    changedFilterCount: changed.length,
    isEdited: canResetSort || changed.length > 0,
  };
};

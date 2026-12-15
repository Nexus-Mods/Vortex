import { NexusGameDomain } from "@vortex/shared";
import { describe, expect, it } from "vitest";

import type { IBrowseModsView } from "../../reducers/mods_views/modsViews";
import {
  changedStoredFilters,
  type IModViewChange,
  type ModPreset,
  newViewFilters,
  otherGamesFilters,
  resolveModView,
  toStoredFilters,
} from "./modViews";

const skyrim = NexusGameDomain("skyrimspecialedition");
const stardew = NexusGameDomain("stardewvalley");

interface IResolveOptions {
  /** The open view's id. */
  selected?: string;
  /** The user's own views. */
  custom?: IBrowseModsView[];
  /** The presets' changes. */
  presetChanges?: Partial<Record<ModPreset, IModViewChange>>;
  /** Whether the user can see adult content. */
  canSeeAdult?: boolean;
  /** The active game. */
  gameDomain?: NexusGameDomain;
}

const resolve = ({
  selected,
  custom = [],
  presetChanges = {},
  canSeeAdult = true,
  gameDomain = skyrim,
}: IResolveOptions) => resolveModView({ selected, custom, presetChanges, canSeeAdult, gameDomain });

const mine: IBrowseModsView = {
  id: "custom-1",
  name: "Mine",
  sort: { field: "downloads", direction: "asc" },
  filters: { timeRange: "28" },
};

describe("resolveModView", () => {
  it("is a preset as it comes, unedited", () => {
    expect(resolve({ selected: "popular" })).toEqual({
      viewId: "popular",
      trackedView: "popular",
      sort: { field: "downloads", direction: "desc" },
      filters: { timeRange: "all", adult: "include", categories: [] },
      storedFilters: { timeRange: "all", adult: "include", categories: {} },
      baseSort: { field: "downloads", direction: "desc" },
      baseFilters: { timeRange: "all", adult: "include", categories: [] },
      activeFilters: [],
      activeFilterCount: 0,
      canResetSort: false,
      changedFilters: [],
      changedFilterCount: 0,
      isEdited: false,
    });
  });

  it("is the first preset with nothing open, or the open view gone", () => {
    expect(resolve({}).viewId).toBe("trending");
    expect(resolve({ selected: "custom-gone" }).viewId).toBe("trending");
  });

  it("puts a preset's changes over how it comes, as edited", () => {
    const view = resolve({
      selected: "trending",
      presetChanges: { trending: { sort: { direction: "asc" }, filters: { timeRange: "all" } } },
    });

    expect(view).toMatchObject({
      sort: { field: "endorsements", direction: "asc" },
      filters: { timeRange: "all", adult: "include" },
      activeFilterCount: 0,
      canResetSort: true,
      changedFilters: ["timeRange"],
      changedFilterCount: 1,
      isEdited: true,
    });
  });

  it("isn't edited by changes back to how a preset comes", () => {
    const view = resolve({
      selected: "trending",
      presetChanges: { trending: { filters: { timeRange: "7" } } },
    });

    expect(view.isEdited).toBe(false);
  });

  it("is a view of the user's own as saved, never edited, whatever presets have changed", () => {
    const view = resolve({
      selected: "custom-1",
      custom: [mine],
      presetChanges: { trending: { filters: { timeRange: "all" } } },
    });

    expect(view).toMatchObject({
      viewId: "custom-1",
      trackedView: "custom",
      sort: mine.sort,
      filters: { ...mine.filters, adult: "include" },
      isEdited: false,
    });
  });

  it("goes by no filter for one a view was saved without", () => {
    const view = resolve({ selected: "custom-1", custom: [{ ...mine, filters: {} }] });

    expect(view.filters).toEqual({ timeRange: "all", adult: "include", categories: [] });
    expect(view.activeFilterCount).toBe(0);
  });

  it("counts an adult content choice as a filter, and a change from how a preset comes", () => {
    const view = resolve({
      selected: "trending",
      presetChanges: { trending: { filters: { adult: "only" } } },
    });

    expect(view).toMatchObject({
      filters: { timeRange: "7", adult: "only" },
      activeFilterCount: 2,
      changedFilters: ["adult"],
      isEdited: true,
    });
  });

  it("leaves adult content out for a user who can't see it, which isn't a change", () => {
    const preset = resolve({
      selected: "trending",
      presetChanges: { trending: { filters: { adult: "only" } } },
      canSeeAdult: false,
    });
    const saved = resolve({
      selected: "custom-1",
      custom: [{ ...mine, filters: { adult: "include" } }],
      canSeeAdult: false,
    });

    expect(preset).toMatchObject({
      filters: { timeRange: "7", adult: "exclude" },
      storedFilters: { timeRange: "7", adult: "only" },
      activeFilters: ["timeRange"],
      activeFilterCount: 1,
      changedFilters: [],
      isEdited: false,
    });
    expect(saved).toMatchObject({
      filters: { timeRange: "all", adult: "exclude" },
      activeFilterCount: 0,
    });
  });

  it("shows the active game's categories, not another game's", () => {
    const view = resolve({
      selected: "custom-1",
      custom: [{ ...mine, filters: { categories: { [stardew]: ["Crops"] } } }],
    });

    expect(view.filters.categories).toEqual([]);
    expect(view.activeFilters).not.toContain("categories");
  });

  it("counts the active game's categories as a filter, and a change from how they were saved", () => {
    const view = resolve({
      selected: "custom-1",
      custom: [
        {
          ...mine,
          filters: { categories: { [skyrim]: ["Armour"] } },
          unsaved: { filters: { categories: { [skyrim]: ["Armour", "Weapons"] } } },
        },
      ],
    });

    expect(view).toMatchObject({
      filters: { categories: ["Armour", "Weapons"] },
      baseFilters: { categories: ["Armour"] },
      changedFilters: ["categories"],
      isEdited: true,
    });
    expect(view.activeFilters).toContain("categories");
  });

  it("isn't edited by the same categories ticked in another order", () => {
    const view = resolve({
      selected: "custom-1",
      custom: [
        {
          ...mine,
          filters: { categories: { [skyrim]: ["Armour", "Weapons"] } },
          unsaved: { filters: { categories: { [skyrim]: ["Weapons", "Armour"] } } },
        },
      ],
    });

    expect(view.isEdited).toBe(false);
  });

  it("keeps every game's categories to save, the changed ones over the saved", () => {
    const view = resolve({
      selected: "custom-1",
      custom: [
        {
          ...mine,
          filters: { categories: { [skyrim]: ["Armour"], [stardew]: ["Crops"] } },
          unsaved: { filters: { categories: { [skyrim]: ["Weapons"] } } },
        },
      ],
    });

    expect(view.storedFilters.categories).toEqual({ [skyrim]: ["Weapons"], [stardew]: ["Crops"] });
  });
});

describe("toStoredFilters", () => {
  it("keeps a change to categories for the active game, leaving other games' as they are", () => {
    expect(
      toStoredFilters({
        change: { categories: ["Armour"], timeRange: "7" },
        stored: { categories: { [stardew]: ["Crops"] } },
        gameDomain: skyrim,
      }),
    ).toEqual({ timeRange: "7", categories: { [stardew]: ["Crops"], [skyrim]: ["Armour"] } });
  });

  it("keeps no categories outside a game", () => {
    expect(
      toStoredFilters({
        change: { categories: ["Armour"] },
        stored: undefined,
        gameDomain: undefined,
      }),
    ).toEqual({});
  });
});

describe("changedStoredFilters", () => {
  it("keeps only what differs, each game's categories in any order", () => {
    expect(
      changedStoredFilters({
        change: {
          timeRange: "7",
          adult: "include",
          categories: { [skyrim]: ["Weapons", "Armour"], [stardew]: ["Crops"] },
        },
        from: { timeRange: "7", categories: { [skyrim]: ["Armour", "Weapons"] } },
      }),
    ).toEqual({ categories: { [stardew]: ["Crops"] } });
  });

  it("drops a game's categories once they're back to none, as it was saved without them", () => {
    expect(changedStoredFilters({ change: { categories: { [skyrim]: [] } }, from: {} })).toEqual(
      {},
    );
  });
});

describe("otherGamesFilters", () => {
  it("keeps only other games' categories", () => {
    expect(
      otherGamesFilters({
        filters: { timeRange: "7", categories: { [skyrim]: ["Armour"], [stardew]: ["Crops"] } },
        gameDomain: skyrim,
      }),
    ).toEqual({ categories: { [stardew]: ["Crops"] } });
  });

  it("is nothing once no other game has any", () => {
    expect(
      otherGamesFilters({ filters: { categories: { [skyrim]: ["Armour"] } }, gameDomain: skyrim }),
    ).toBeUndefined();
  });
});

describe("newViewFilters", () => {
  const stored = {
    timeRange: "7" as const,
    adult: "include" as const,
    categories: { [skyrim]: ["Weapons"], [stardew]: ["Crops"] },
  };

  it("takes the active game's categories as showing, and other games' as the view saved them", () => {
    expect(
      newViewFilters({
        stored,
        saved: { categories: { [stardew]: ["Fish"] } },
        gameDomain: skyrim,
      }),
    ).toEqual({ ...stored, categories: { [skyrim]: ["Weapons"], [stardew]: ["Fish"] } });
  });

  it("takes no other game's categories from a preset, which saves none", () => {
    expect(newViewFilters({ stored, saved: undefined, gameDomain: skyrim })).toEqual({
      ...stored,
      categories: { [skyrim]: ["Weapons"] },
    });
  });
});

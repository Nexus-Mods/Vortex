import { describe, expect, it } from "vitest";

import type { ICategoryDictionary } from "../../../category_management/types/ICategoryDictionary";
import type { IModWithState } from "../../types/IModProps";
import {
  changedFilterKeys,
  countModsByCategory,
  filterMods,
  type IModsTableFilters,
  NO_CATEGORY,
  NO_MODS_TABLE_FILTERS,
} from "./modsTableFilters";

const mod = (id: string, overrides: Partial<IModWithState> = {}) =>
  ({ id, state: "installed", enabled: true, attributes: {}, ...overrides }) as IModWithState;

const isEnabled = (m: IModWithState) => !!m.enabled;

/** Attributes saying a newer file is out on Nexus Mods. */
const OUTDATED = { source: "nexus", fileId: 1, newestFileId: 2 };

const MODS = {
  on: mod("on"),
  off: mod("off", { enabled: false }),
  stale: mod("stale", { attributes: OUTDATED }),
  was: mod("was", { state: "downloaded", attributes: { wasInstalled: true } }),
  never: mod("never", { state: "downloaded" }),
  staleArchive: mod("staleArchive", { state: "downloaded", attributes: OUTDATED }),
  busy: mod("busy", { state: "installing" }),
  pack: mod("pack", { type: "collection" }),
};

const ids = (mods: { [id: string]: IModWithState }) => Object.keys(mods).sort();

const filtered = (filters: Partial<IModsTableFilters>) =>
  ids(
    filterMods({
      mods: MODS,
      filters: { ...NO_MODS_TABLE_FILTERS, ...filters },
      isEnabled,
      categories: undefined,
    }),
  );

/** A game's categories: Characters, New Characters under it, and one no mod uses. */
const CATEGORIES: ICategoryDictionary = {
  "1": { name: "Characters", parentCategory: undefined, order: 0 },
  "2": { name: "New Characters", parentCategory: "1", order: 1 },
  "3": { name: "Unused", parentCategory: undefined, order: 2 },
};

const inCategory = (id: string, category?: string | number) =>
  mod(id, { attributes: category === undefined ? {} : { category } });

const CATEGORISED = {
  parent: inCategory("parent", "1"),
  child: inCategory("child", "2"),
  numbered: inCategory("numbered", 1),
  none: inCategory("none"),
  unknown: inCategory("unknown", "99"),
  pack: mod("pack", { type: "collection", attributes: { category: "2" } }),
  busy: mod("busy", { state: "installing" }),
  off: mod("off", { enabled: false, attributes: { category: "1" } }),
};

interface IByCategoryOptions {
  /** The category ids ticked. */
  category: string[];
  /** The game's categories; unset, they aren't known yet. */
  categories?: ICategoryDictionary;
  /** Other filters to combine with. */
  others?: Partial<IModsTableFilters>;
}

const byCategory = ({ category, categories, others }: IByCategoryOptions) =>
  ids(
    filterMods({
      mods: CATEGORISED,
      filters: { ...NO_MODS_TABLE_FILTERS, ...others, category },
      isEnabled,
      categories,
    }),
  );

describe("filterMods", () => {
  it("keeps the same mods while nothing narrows them", () => {
    expect(
      filterMods({ mods: MODS, filters: NO_MODS_TABLE_FILTERS, isEnabled, categories: undefined }),
    ).toBe(MODS);
  });

  describe("by category", () => {
    it("keeps every mod while no category is ticked", () => {
      expect(byCategory({ category: [], categories: CATEGORIES })).toEqual(ids(CATEGORISED));
    });

    it("keeps mods in a ticked category, not its subcategories", () => {
      expect(byCategory({ category: ["1"], categories: CATEGORIES })).toEqual([
        "busy",
        "numbered",
        "off",
        "pack",
        "parent",
      ]);
    });

    it("matches a mod kept under several categories by its first, as its column shows it", () => {
      expect(
        ids(
          filterMods({
            mods: { several: inCategory("several", "2,1") },
            filters: { ...NO_MODS_TABLE_FILTERS, category: ["2"] },
            isEnabled,
            categories: CATEGORIES,
          }),
        ),
      ).toEqual(["several"]);
    });

    it("never takes a category of an extension's, whatever its id, for No category", () => {
      const own = {
        ...CATEGORIES,
        no_category: { name: "Theirs", parentCategory: undefined, order: 9 },
      };

      expect(
        ids(
          filterMods({
            mods: { theirs: inCategory("theirs", "no_category") },
            filters: { ...NO_MODS_TABLE_FILTERS, category: [NO_CATEGORY] },
            isEnabled,
            categories: own,
          }),
        ),
      ).toEqual([]);
    });

    it("matches a category kept as a number", () => {
      expect(byCategory({ category: ["1"], categories: CATEGORIES })).toContain("numbered");
    });

    it("counts a mod with no category, or an unknown one, under No category", () => {
      expect(byCategory({ category: [NO_CATEGORY], categories: CATEGORIES })).toEqual([
        "busy",
        "none",
        "pack",
        "unknown",
      ]);
    });

    it("doesn't fold unknown categories into No category before categories are known", () => {
      expect(byCategory({ category: [NO_CATEGORY] })).toEqual(["busy", "none", "pack"]);
    });

    it("keeps collections and installing mods whatever's ticked", () => {
      expect(byCategory({ category: ["3"], categories: CATEGORIES })).toEqual(["busy", "pack"]);
    });

    it("combines with status", () => {
      expect(
        byCategory({ category: ["1"], categories: CATEGORIES, others: { status: ["enabled"] } }),
      ).toEqual(["busy", "numbered", "pack", "parent"]);
    });
  });

  describe("by status", () => {
    it("keeps the ticked statuses only", () => {
      expect(filtered({ status: ["disabled", "uninstalled"] })).toEqual([
        "busy",
        "never",
        "off",
        "pack",
        "staleArchive",
        "was",
      ]);
    });

    it("keeps installing mods under any filter", () => {
      expect(filtered({ status: ["enabled"] })).toContain("busy");
    });

    it("keeps collections, whose groups head their members", () => {
      expect(filtered({ status: ["uninstalled"] })).toContain("pack");
    });
  });

  describe("by update status", () => {
    it("keeps mods with an update, for updates available", () => {
      expect(filtered({ update: "available" })).toEqual(["busy", "pack", "stale", "staleArchive"]);
    });

    it("keeps mods without one, for up to date", () => {
      expect(filtered({ update: "current" })).toEqual([
        "busy",
        "never",
        "off",
        "on",
        "pack",
        "was",
      ]);
    });

    it("sorts a downloaded mod as the Updates view's Version groups do", () => {
      expect(filtered({ status: ["uninstalled"], update: "available" })).toEqual([
        "busy",
        "pack",
        "staleArchive",
      ]);
    });
  });

  it("keeps only the mods both filters keep", () => {
    expect(filtered({ status: ["disabled"], update: "current" })).toEqual(["busy", "off", "pack"]);
  });
});

describe("changedFilterKeys", () => {
  it("says which filters differ, ignoring order", () => {
    expect(
      changedFilterKeys(
        { status: ["disabled", "enabled"], update: "all", category: [] },
        { status: ["enabled", "disabled"], update: "all", category: [] },
      ),
    ).toEqual([]);
    expect(
      changedFilterKeys({ ...NO_MODS_TABLE_FILTERS, status: ["enabled"] }, NO_MODS_TABLE_FILTERS),
    ).toEqual(["status"]);
    expect(
      changedFilterKeys(
        { ...NO_MODS_TABLE_FILTERS, status: ["enabled"], update: "available" },
        NO_MODS_TABLE_FILTERS,
      ),
    ).toEqual(["status", "update"]);
  });

  it("marks category changed when its ids differ, in any order", () => {
    const ticked = { ...NO_MODS_TABLE_FILTERS, category: ["1", "2"] };

    expect(changedFilterKeys(ticked, { ...NO_MODS_TABLE_FILTERS, category: ["2", "1"] })).toEqual(
      [],
    );
    expect(changedFilterKeys(ticked, { ...NO_MODS_TABLE_FILTERS, category: ["1"] })).toEqual([
      "category",
    ]);
  });
});

describe("countModsByCategory", () => {
  it("counts each category, and unknown or missing ones as No category", () => {
    expect(countModsByCategory(CATEGORISED, CATEGORIES)).toEqual(
      new Map([
        ["1", 3],
        ["2", 1],
        [NO_CATEGORY, 2],
      ]),
    );
  });

  it("doesn't count installing mods, which every filter keeps", () => {
    expect(countModsByCategory({ busy: CATEGORISED.busy }, CATEGORIES).size).toBe(0);
  });

  it("counts unknown categories as they are before categories are known", () => {
    expect(countModsByCategory(CATEGORISED, undefined).get("99")).toBe(1);
  });
});

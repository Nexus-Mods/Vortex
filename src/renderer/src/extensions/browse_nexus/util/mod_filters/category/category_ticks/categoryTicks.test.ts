import { describe, expect, it } from "vitest";

import type { ModCategory } from "@/extensions/nexus_integration/queries/mod_categories/modCategories.query";

import { categoriesOverLimit, tickedCategoryIds, toggleCategory } from "./categoryTicks";

const category = (id: string, name: string, parent_id: string | null = null): ModCategory => ({
  id,
  game_scoped_id: id,
  name,
  parent_id,
});

const categories = [
  category("1", "Armour"),
  category("2", "Heavy", "1"),
  category("3", "Light", "1"),
  category("4", "Shields", "1"),
  category("5", "Steel", "2"),
  category("6", "Iron", "2"),
  category("7", "Weapons"),
];

const toggle = (names: string[], id: string) => toggleCategory({ categories, names, id });

describe("tickedCategoryIds", () => {
  it("ticks a category and everything under it, however deep", () => {
    expect(tickedCategoryIds({ categories, names: ["Armour"] })).toEqual([
      "1",
      "2",
      "3",
      "4",
      "5",
      "6",
    ]);
  });

  it("ticks nothing above a ticked category", () => {
    expect(tickedCategoryIds({ categories, names: ["Heavy"] })).toEqual(["2", "5", "6"]);
  });
});

describe("toggleCategory", () => {
  it("ticks a category", () => {
    expect(toggle(["Weapons"], "1")).toEqual(["Weapons", "Armour"]);
  });

  it("drops the names under a category it ticks, as it covers them", () => {
    expect(toggle(["Steel", "Light", "Weapons"], "1")).toEqual(["Weapons", "Armour"]);
  });

  it("unticks a ticked category and what it covered", () => {
    expect(toggle(["Armour", "Weapons"], "1")).toEqual(["Weapons"]);
  });

  it("unticking one under a ticked category unticks it, ticking the rest under it", () => {
    expect(toggle(["Armour"], "3")).toEqual(["Heavy", "Shields"]);
  });

  it("unticking one deep under a ticked category ticks the rest at every level", () => {
    expect(toggle(["Armour"], "5")).toEqual(["Iron", "Light", "Shields"]);
  });

  it("ticks a category whose parents loop, covering each under it once", () => {
    const looped = [category("1", "Heavy", "2"), category("2", "Light", "1")];

    expect(toggleCategory({ categories: looped, names: [], id: "1" })).toEqual(["Heavy"]);
  });

  it("leaves the names be for a category the game doesn't have", () => {
    expect(toggle(["Armour"], "99")).toEqual(["Armour"]);
  });
});

describe("categoriesOverLimit", () => {
  it("is every unticked one once the names ticked are at the limit", () => {
    expect(categoriesOverLimit({ categories, names: ["Weapons"], limit: 1 })).toEqual(
      new Set(["1", "2", "3", "4", "5", "6"]),
    );
  });

  it("is one under a ticked parent whose untick would tick too many in its place", () => {
    expect(categoriesOverLimit({ categories, names: ["Armour"], limit: 2 })).toEqual(
      new Set(["5", "6"]),
    );
  });
});

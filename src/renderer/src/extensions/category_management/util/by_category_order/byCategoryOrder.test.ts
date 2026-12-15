import { describe, expect, it } from "vitest";

import type { ICategoryDictionary } from "../../types/ICategoryDictionary";
import { byCategoryOrder } from "./byCategoryOrder";

const sorted = (categories: ICategoryDictionary) =>
  Object.keys(categories).sort(byCategoryOrder(categories));

describe("byCategoryOrder", () => {
  it("sorts by the user's order", () => {
    const categories = {
      a: { name: "A", parentCategory: undefined, order: 2 },
      b: { name: "B", parentCategory: undefined, order: 0 },
      c: { name: "C", parentCategory: undefined, order: 1 },
    } as unknown as ICategoryDictionary;

    expect(sorted(categories)).toEqual(["b", "c", "a"]);
  });

  it("counts a category without a numeric order as 0, ties going by id", () => {
    const categories = {
      "10": { name: "Ten", parentCategory: undefined },
      "2": { name: "Two", parentCategory: undefined, order: 1 },
      "9": { name: "Nine", parentCategory: undefined, order: "x" },
      "3": { name: "Three", parentCategory: undefined, order: 0 },
    } as unknown as ICategoryDictionary;

    expect(sorted(categories)).toEqual(["3", "9", "10", "2"]);
  });
});

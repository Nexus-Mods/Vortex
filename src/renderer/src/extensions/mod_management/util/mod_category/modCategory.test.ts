import { describe, expect, it } from "vitest";

import type { IMod } from "../../types/IMod";
import { modCategory } from "./modCategory";

const withCategory = (category: unknown) => ({ id: "a", attributes: { category } }) as IMod;

describe("modCategory", () => {
  it("reads a category kept as a string or a number as a string", () => {
    expect(modCategory(withCategory("12"))).toBe("12");
    expect(modCategory(withCategory(12))).toBe("12");
  });

  it("reads the first of several ids", () => {
    expect(modCategory(withCategory("12,34"))).toBe("12");
  });

  it("reads none as an empty string", () => {
    expect(modCategory(withCategory(undefined))).toBe("");
    expect(modCategory({ id: "a" } as IMod)).toBe("");
  });
});

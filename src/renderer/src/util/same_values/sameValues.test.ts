import { describe, expect, it } from "vitest";

import { sameValues } from "./sameValues";

describe("sameValues", () => {
  it("is true for the same values in another order", () => {
    expect(sameValues(["a", "b"], ["b", "a"])).toBe(true);
  });

  it("is false for different values, or a different number of them", () => {
    expect(sameValues(["a", "b"], ["a", "c"])).toBe(false);
    expect(sameValues(["a"], ["a", "b"])).toBe(false);
  });

  it("is false for the same values held a different number of times", () => {
    expect(sameValues(["a", "a"], ["a", "b"])).toBe(false);
    expect(sameValues(["a", "b", "b"], ["a", "a", "b"])).toBe(false);
  });
});

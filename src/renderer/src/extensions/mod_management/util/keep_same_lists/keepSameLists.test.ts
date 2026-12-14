import { describe, expect, it } from "vitest";

import { keepSameLists } from "./keepSameLists";

const x = { id: "x" };
const y = { id: "y" };

describe("keepSameLists", () => {
  it("keeps the previous lists when the new ones hold the same items", () => {
    const previous = { a: [x], b: [x, y] };

    expect(keepSameLists(previous, { a: [x], b: [x, y] })).toBe(previous);
  });

  it("takes the new lists when one holds a different item", () => {
    const next = { a: [x], b: [y] };

    expect(keepSameLists({ a: [x], b: [x] }, next)).toBe(next);
  });

  it("takes the new lists when one is added", () => {
    const next = { a: [x], b: [y] };

    expect(keepSameLists({ a: [x] }, next)).toBe(next);
  });

  it("takes the new lists when one is removed", () => {
    const next = { a: [x] };

    expect(keepSameLists({ a: [x], b: [y] }, next)).toBe(next);
  });
});

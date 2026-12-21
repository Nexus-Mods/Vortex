import { VortexGameId } from "@vortex/shared";
import { describe, expect, it } from "vitest";

import { reconcileSpineGameOrder, sortBySavedOrder } from "./gameOrder.util";

const a = VortexGameId("a");
const b = VortexGameId("b");
const c = VortexGameId("c");

describe("reconcileSpineGameOrder", () => {
  it("seeds the order with the games shown today when nothing is saved", () => {
    expect(reconcileSpineGameOrder(undefined, [a, b, c], new Set([a, b, c]))).toEqual([a, b, c]);
  });

  it("puts a newly managed game at the bottom", () => {
    expect(reconcileSpineGameOrder([b, a], [a, b, c], new Set([a, b, c]))).toEqual([b, a, c]);
  });

  it("forgets a removed game, keeping the others in order", () => {
    expect(reconcileSpineGameOrder([b, a, c], [b, c], new Set([b, c]))).toEqual([b, c]);
  });

  it("keeps a hidden game's slot and returns the saved order unchanged", () => {
    const saved = [b, a, c];
    expect(reconcileSpineGameOrder(saved, [b, c], new Set([a, b, c]))).toBe(saved);
  });

  it("saves nothing before any game is shown", () => {
    expect(reconcileSpineGameOrder(undefined, [], new Set())).toBeUndefined();
  });

  it("puts a removed game that is added again at the bottom", () => {
    expect(reconcileSpineGameOrder([b, c], [a, b, c], new Set([a, b, c]))).toEqual([b, c, a]);
  });
});

describe("sortBySavedOrder", () => {
  it("shows games in the saved order, with unsaved ones after in their own order", () => {
    const games = [{ id: "a" }, { id: "b" }, { id: "c" }, { id: "d" }];
    expect(sortBySavedOrder(games, [c, a]).map((game) => game.id)).toEqual(["c", "a", "b", "d"]);
  });
});

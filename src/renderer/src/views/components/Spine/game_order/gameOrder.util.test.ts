import { VortexGameId } from "@vortex/shared";
import { describe, expect, it } from "vitest";

import type { IGameStored } from "@/types/IState";

import {
  dropSlot,
  moveSpineGame,
  reconcileSpineGameOrder,
  sortBySavedOrder,
} from "./gameOrder.util";

const a = VortexGameId("a");
const b = VortexGameId("b");
const c = VortexGameId("c");
const hidden = VortexGameId("hidden");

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

  it("drops a game saved twice, keeping its first slot", () => {
    expect(reconcileSpineGameOrder([b, a, b], [a, b], new Set([a, b]))).toEqual([b, a]);
  });
});

describe("sortBySavedOrder", () => {
  it("shows games in the saved order, with unsaved ones after in their own order", () => {
    const games = ["a", "b", "c", "d"].map((id) => ({
      gameId: VortexGameId(id),
      game: { id } as IGameStored,
    }));
    expect(sortBySavedOrder(games, [c, a]).map(({ gameId }) => gameId)).toEqual([
      "c",
      "a",
      "b",
      "d",
    ]);
  });
});

describe("dropSlot", () => {
  const midpoints = [24, 84, 144];

  it("drops above the first game when the cursor is above its middle", () => {
    expect(dropSlot(midpoints, 10)).toBe(0);
  });

  it("drops between the games whose middles the cursor is between", () => {
    expect(dropSlot(midpoints, 100)).toBe(2);
  });

  it("drops after the last game when the cursor is below its middle", () => {
    expect(dropSlot(midpoints, 400)).toBe(3);
  });
});

describe("moveSpineGame", () => {
  it("moves a game before another", () => {
    expect(moveSpineGame([a, b, c], c, a)).toEqual([c, a, b]);
  });

  it("moves a game to the bottom", () => {
    expect(moveSpineGame([a, b, c], a, undefined)).toEqual([b, c, a]);
  });

  it("keeps hidden games where they are", () => {
    expect(moveSpineGame([a, hidden, b, c], c, b)).toEqual([a, hidden, c, b]);
  });

  it("returns the order unchanged when the game is already there", () => {
    const order = [a, b, c];
    expect(moveSpineGame(order, a, b)).toBe(order);
  });
});

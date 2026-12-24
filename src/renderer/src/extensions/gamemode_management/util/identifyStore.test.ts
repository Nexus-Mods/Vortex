import { GameStoreId } from "@vortex/shared";
import { describe, expect, it, vi } from "vitest";

import type { IGameStore } from "@/types/IGameStore";
import type { IGameStoreEntry } from "@/types/IGameStoreEntry";

import { identifyStore } from "./identifyStore";

vi.mock("@/util/getNormalizeFunc", () => ({
  default: () => Promise.resolve((p: string) => p.toLowerCase()),
}));

const makeStore = (id: GameStoreId, opts: Partial<IGameStore> = {}): IGameStore => ({
  id,
  allGames: () => Promise.resolve([]),
  snapshot: () => ({ entries: [], isInstalled: true }),
  getGameStorePath: () => Promise.resolve(undefined),
  launchGame: () => Promise.resolve(),
  reloadGames: () => Promise.resolve(),
  findByAppId: () => Promise.resolve(undefined),
  findByName: () => Promise.resolve(undefined),
  ...opts,
});

describe("identifyStore", () => {
  it("returns the id of the first store in order that matches, not the first resolved", async () => {
    const later = vi.fn(() => Promise.resolve(true));
    const stores = [
      makeStore(GameStoreId.Steam, { identifyGame: () => Promise.resolve(false) }),
      makeStore(GameStoreId.Gog, { identifyGame: () => Promise.resolve(true) }),
      makeStore(GameStoreId.Epic, { identifyGame: later }),
    ];

    await expect(identifyStore("C:\\Games\\Foo", stores)).resolves.toBe("gog");
    // short-circuit: stores after the first match are never probed
    expect(later).not.toHaveBeenCalled();
  });

  it("resolves undefined when no store matches", async () => {
    const stores = [
      makeStore(GameStoreId.Steam, { identifyGame: () => Promise.resolve(false) }),
      makeStore(GameStoreId.Gog, { identifyGame: () => Promise.resolve(false) }),
    ];

    await expect(identifyStore("C:\\Games\\Foo", stores)).resolves.toBeUndefined();
  });

  it("uses the allGames path fallback for stores without identifyGame", async () => {
    const stores = [
      makeStore(GameStoreId.Steam, {
        allGames: () =>
          Promise.resolve([
            {
              appid: "123",
              gamePath: "C:\\Games\\Foo",
              gameStoreId: GameStoreId.Steam,
              name: "Foo",
            },
          ]),
      }),
      makeStore(GameStoreId.Epic, {
        allGames: () =>
          Promise.resolve([
            {
              appid: "456",
              gamePath: "C:\\Games\\Bar",
              gameStoreId: GameStoreId.Epic,
              name: "Bar",
            },
          ]),
      }),
    ];

    await expect(identifyStore("c:\\games\\foo", stores)).resolves.toBe("steam");
    await expect(identifyStore("C:\\GAMES\\BAR", stores)).resolves.toBe("epic");
  });

  it("wires the identifyGame fallback callback to the store's allGames match", async () => {
    let invokedFallback: ((path: string) => PromiseLike<boolean>) | undefined;
    const stores = [
      makeStore(GameStoreId.Steam, {
        allGames: () =>
          Promise.resolve([
            {
              appid: "123",
              gamePath: "C:\\Games\\Foo",
              gameStoreId: GameStoreId.Steam,
              name: "Foo",
            },
          ]),
        identifyGame: (_gamePath, fallback) => {
          invokedFallback = fallback;
          return Promise.resolve(true);
        },
      }),
    ];

    await expect(identifyStore("C:\\Games\\Foo", stores)).resolves.toBe("steam");
    await expect(invokedFallback?.("c:\\games\\foo")).resolves.toBe(true);
    await expect(invokedFallback?.("C:\\Games\\Other")).resolves.toBe(false);
  });
});

import { GameStoreId } from "@vortex/shared";
import Bluebird from "bluebird";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { makeApiHarness } from "../test-utils/builders";
import { GameEntryNotFound } from "../types/IGameStore";
import type { IGameStore } from "../types/IGameStore";
import type { IGameStoreEntry } from "../types/IGameStoreEntry";
import * as storeLookup from "./storeLookup";

vi.mock("winapi-bindings", () => ({
  RegGetValue: () => {
    throw new Error("no registry in tests");
  },
  GetProcessList: () => [],
}));

const entry = (gameStoreId: GameStoreId, appid: string, name: string): IGameStoreEntry => ({
  appid,
  gamePath: `C:\\Games\\${appid}`,
  gameStoreId,
  name,
});

const makeStore = (
  id: string,
  entries: IGameStoreEntry[],
  overrides: Partial<IGameStore> = {},
): IGameStore =>
  ({
    id,
    allGames: () => Promise.resolve(entries),
    snapshot: () => ({ entries, isInstalled: entries.length > 0 }),
    getGameStorePath: () => Promise.resolve(`C:\\${id}\\launcher.exe`),
    launchGame: () => Promise.resolve(),
    reloadGames: () => Promise.resolve(),
    ...overrides,
  }) as unknown as IGameStore;

/** Let the fire-and-forget launch chain run its microtasks. */
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

describe("storeLookup.findByAppId", () => {
  let stores: IGameStore[];

  beforeEach(() => {
    stores = [
      makeStore("steam", [entry(GameStoreId.Steam, "720", "Steam Game")]),
      makeStore("epic", [entry(GameStoreId.Epic, "epic-app", "Epic Game")]),
    ];
  });

  it("resolves the entry for a known app id", async () => {
    const res = await storeLookup.findByAppId(stores, "720");
    expect(res.appid).toBe("720");
    expect(res.gameStoreId).toBe("steam");
  });

  it("resolves a real Bluebird built from a plain value", () => {
    const prom = storeLookup.findByAppId(stores, "720");
    expect(prom).toBeInstanceOf(Bluebird);
    return prom;
  });

  it("rejects GameEntryNotFound on a miss", async () => {
    await expect(storeLookup.findByAppId(stores, "99999")).rejects.toThrow(GameEntryNotFound);
  });

  it("rejects GameEntryNotFound for invalid input", async () => {
    await expect(storeLookup.findByAppId(stores, [])).rejects.toThrow(GameEntryNotFound);
  });

  it("scopes to the requested store when a store id is given", async () => {
    // "720" only exists in steam; querying the epic store must miss
    await expect(storeLookup.findByAppId(stores, "720", GameStoreId.Epic)).rejects.toThrow(
      GameEntryNotFound,
    );
    const res = await storeLookup.findByAppId(stores, "720", GameStoreId.Steam);
    expect(res.gameStoreId).toBe("steam");
  });

  it("supports array app ids", async () => {
    const res = await storeLookup.findByAppId(stores, ["99999", "720"]);
    expect(res.appid).toBe("720");
  });
});

describe("storeLookup.findByName", () => {
  let stores: IGameStore[];

  beforeEach(() => {
    stores = [
      makeStore("steam", [entry(GameStoreId.Steam, "720", "Steam Game")]),
      makeStore("epic", [entry(GameStoreId.Epic, "epic-app", "Epic Game")]),
    ];
  });

  it("resolves the entry for an exact name match", async () => {
    const res = await storeLookup.findByName(stores, "Epic Game");
    expect(res.gameStoreId).toBe("epic");
  });

  it("does not match on partial names", async () => {
    await expect(storeLookup.findByName(stores, "Epic")).rejects.toThrow(GameEntryNotFound);
  });

  it("rejects GameEntryNotFound on a miss", async () => {
    await expect(storeLookup.findByName(stores, "No Such Game")).rejects.toThrow(GameEntryNotFound);
  });
});

describe("storeLookup.isGameInstalled", () => {
  let stores: IGameStore[];

  beforeEach(() => {
    stores = [
      makeStore("steam", [entry(GameStoreId.Steam, "720", "Steam Game")]),
      makeStore("epic", [entry(GameStoreId.Epic, "epic-app", "Epic Game")]),
    ];
  });

  it("returns the store id on a hit", async () => {
    await expect(storeLookup.isGameInstalled(stores, "720")).resolves.toBe("steam");
  });

  it("returns undefined on a miss", async () => {
    await expect(storeLookup.isGameInstalled(stores, "99999")).resolves.toBeUndefined();
  });

  it("returns undefined when the game exists in a different store", async () => {
    await expect(
      storeLookup.isGameInstalled(stores, "720", GameStoreId.Epic),
    ).resolves.toBeUndefined();
  });
});

describe("storeLookup.find", () => {
  it("skips a queryArgs store Vortex doesn't know and still queries the rest", async () => {
    const stores = [makeStore("steam", [entry(GameStoreId.Steam, "720", "Steam Game")])];

    const res = await storeLookup.find(stores, { tesco: "720", steam: "720" });

    expect(res.map((iter) => iter.gameStoreId)).toEqual([GameStoreId.Steam]);
  });
});

describe("storeLookup.find", () => {
  it("skips a queryArgs store Vortex doesn't know and still queries the rest", async () => {
    const stores = [makeStore("steam", [entry("steam", "720", "Steam Game")])];

    const res = await storeLookup.find(stores, { tesco: "720", steam: "720" });

    expect(res.map((iter) => iter.gameStoreId)).toEqual(["steam"]);
  });
});

describe("storeLookup pre-scan window", () => {
  it("rejects GameEntryNotFound against empty snapshots instead of hanging or scanning", async () => {
    const stores = [makeStore("steam", [])];
    const allGames = vi.spyOn(stores[0], "allGames");
    await expect(storeLookup.findByAppId(stores, "720")).rejects.toThrow(GameEntryNotFound);
    expect(allGames).not.toHaveBeenCalled();
  });
});

describe("storeLookup.launchGameStore", () => {
  let stores: IGameStore[];

  beforeEach(() => {
    stores = [
      makeStore("steam", [entry(GameStoreId.Steam, "720", "Steam Game")], {
        isGameStoreInstalled: () => Promise.resolve(true),
      }),
    ];
  });

  it("resolves immediately and launches through the store's own launch logic", async () => {
    const launchGameStore = vi.fn(() => Promise.resolve());
    const harness = makeApiHarness();
    const api = harness.api;
    const customStores = [
      makeStore("steam", [], {
        launchGameStore,
        isGameStoreInstalled: () => Promise.resolve(true),
      }),
    ];

    const prom = storeLookup.launchGameStore(customStores, api, GameStoreId.Steam, ["-arg"]);
    expect(prom).toBeInstanceOf(Bluebird);
    await prom;
    await flush();

    expect(launchGameStore).toHaveBeenCalledWith(api, ["-arg"]);
    expect(harness.dialogCalls).toHaveLength(0);
    expect(harness.errorNotifications).toHaveLength(0);
  });

  it("resolves immediately for an unknown store and reports the failure via notification", async () => {
    const harness = makeApiHarness();
    const api = harness.api;
    // a JS extension can pass any string
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion
    await storeLookup.launchGameStore(stores, api, "doesnotexist" as unknown as GameStoreId);
    await flush();

    expect(harness.dialogCalls).toHaveLength(0);
    expect(harness.errorNotifications.length).toBeGreaterThan(0);
  });

  it("reports an uninstalled store via notification and never runs an executable", async () => {
    const harness = makeApiHarness();
    const api = harness.api;
    const runExecutable = vi.fn().mockResolvedValue(undefined);
    api.runExecutable = runExecutable;
    const uninstalledStores = [
      makeStore("steam", [], { isGameStoreInstalled: () => Promise.resolve(false) }),
    ];

    await storeLookup.launchGameStore(uninstalledStores, api, GameStoreId.Steam);
    await flush();

    expect(harness.dialogCalls).toHaveLength(0);
    expect(runExecutable).not.toHaveBeenCalled();
    expect(harness.errorNotifications.length).toBeGreaterThan(0);
  });

  it("runs the store executable when no custom launch logic exists", async () => {
    const harness = makeApiHarness();
    const api = harness.api;
    const runExecutable = vi.fn().mockResolvedValue(undefined);
    api.runExecutable = runExecutable;

    await storeLookup.launchGameStore(stores, api, GameStoreId.Steam);
    await flush();

    expect(runExecutable).toHaveBeenCalledWith("C:\\steam\\launcher.exe", [], {
      detach: true,
      suggestDeploy: false,
    });
  });

  it("reports a failing store launch chain via notification only", async () => {
    const harness = makeApiHarness();
    const api = harness.api;
    const failingStores = [
      makeStore("steam", [], {
        launchGameStore: () => Promise.reject(new Error("boom")),
        isGameStoreInstalled: () => Promise.resolve(true),
      }),
    ];

    await storeLookup.launchGameStore(failingStores, api, GameStoreId.Steam);
    await flush();

    expect(harness.dialogCalls).toHaveLength(0);
    expect(harness.errorNotifications.length).toBeGreaterThan(0);
  });
});

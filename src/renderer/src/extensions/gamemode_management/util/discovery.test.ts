import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";

import { VortexGameId } from "@vortex/shared";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { IGame } from "@/types/IGame";
import type { IGameStoreEntry } from "@/types/IGameStoreEntry";

import type { ISettingsGameMode } from "../../../types/IState";
import * as storeLookup from "../../../util/storeLookup";
import { addDiscoveredGame, addDiscoveredTool, setGamePath } from "../actions/settings";
import { settingsReducer } from "../reducers/settings/settings";
import type { IDiscoveryResult } from "../types/IDiscoveryResult";
import { quickDiscovery } from "./discovery";
import { identifyStore } from "./identifyStore";

vi.mock("../../../util/storeLookup", () => ({ find: vi.fn() }));

vi.mock("./getGame", () => ({
  getGameStores: () => [],
  getGameStoresSafe: () => [],
}));

vi.mock("./identifyStore", () => ({ identifyStore: vi.fn() }));

vi.mock("../../../util/getNormalizeFunc", () => ({
  default: () => Promise.resolve((input: string) => input),
}));

// discovery stats what it finds, so the installs have to exist
const root = mkdtempSync(path.join(tmpdir(), "vortex-discovery-"));
const installDir = (name: string): string => {
  const dir = path.join(root, name);
  mkdirSync(dir, { recursive: true });
  return dir;
};

afterAll(() => rmSync(root, { recursive: true, force: true }));

const entry = (gameStoreId: string, priority: number): IGameStoreEntry =>
  ({ gameStoreId, gamePath: installDir(gameStoreId), priority }) as IGameStoreEntry;

const argsGame = {
  id: "fallout4",
  name: "Fallout 4",
  queryArgs: { steam: [{ name: "Fallout 4" }], gog: [{ id: "1", prefer: 0 }] },
  executable: () => "Fallout4.exe",
} as unknown as IGame;

const pathGame = {
  id: "bladeandsorcery",
  name: "Blade and Sorcery",
  queryPath: () => installDir("blade"),
  executable: () => "BladeAndSorcery.exe",
} as unknown as IGame;

const discover = (game: IGame, preference?: { gameId: string; store: string }) => {
  const onDiscoveredGame = vi.fn();
  const result = quickDiscovery(
    [game],
    {},
    onDiscoveredGame,
    vi.fn(),
    undefined,
    preference && { gameId: VortexGameId(preference.gameId), store: preference.store },
  );

  return { onDiscoveredGame, result };
};

describe("quickDiscovery", () => {
  beforeEach(() => {
    vi.mocked(storeLookup.find).mockReset();
    vi.mocked(identifyStore).mockReset();
  });

  describe("a game found through queryArgs", () => {
    beforeEach(() => {
      // the order a scan sees them in: GOG is the extension's preferred store
      vi.mocked(storeLookup.find).mockResolvedValue([entry("steam", 40), entry("gog", 0)]);
    });

    it("takes the highest priority install when no store was picked", async () => {
      const { onDiscoveredGame, result } = discover(argsGame);

      await expect(result).resolves.toEqual(["fallout4"]);
      expect(onDiscoveredGame).toHaveBeenCalledWith(
        "fallout4",
        expect.objectContaining({ store: "gog" }),
      );
    });

    it("takes the install in the picked store, whatever ranks higher", async () => {
      const { onDiscoveredGame, result } = discover(argsGame, {
        gameId: "fallout4",
        store: "steam",
      });

      await expect(result).resolves.toEqual(["fallout4"]);
      expect(onDiscoveredGame).toHaveBeenCalledWith(
        "fallout4",
        expect.objectContaining({ store: "steam", path: installDir("steam") }),
      );
    });

    it("finds nothing rather than another store's install when the picked one has none", async () => {
      const { onDiscoveredGame, result } = discover(argsGame, {
        gameId: "fallout4",
        store: "epic",
      });

      await expect(result).resolves.toEqual([]);
      expect(onDiscoveredGame).not.toHaveBeenCalled();
    });

    it("only holds the game the store was picked for to it", async () => {
      const { onDiscoveredGame, result } = discover(argsGame, {
        gameId: "skyrimse",
        store: "steam",
      });

      await expect(result).resolves.toEqual(["fallout4"]);
      expect(onDiscoveredGame).toHaveBeenCalledWith(
        "fallout4",
        expect.objectContaining({ store: "gog" }),
      );
    });
  });

  describe("a game found through queryPath", () => {
    it("takes the path as found when no store was picked", async () => {
      vi.mocked(identifyStore).mockResolvedValue("gog");

      const { onDiscoveredGame, result } = discover(pathGame);

      await expect(result).resolves.toEqual(["bladeandsorcery"]);
      expect(onDiscoveredGame).toHaveBeenCalledWith(
        "bladeandsorcery",
        expect.objectContaining({ store: "gog" }),
      );
    });

    it("takes the path when it's in the picked store", async () => {
      vi.mocked(identifyStore).mockResolvedValue("steam");

      const { onDiscoveredGame, result } = discover(pathGame, {
        gameId: "bladeandsorcery",
        store: "steam",
      });

      await expect(result).resolves.toEqual(["bladeandsorcery"]);
      expect(onDiscoveredGame).toHaveBeenCalledWith(
        "bladeandsorcery",
        expect.objectContaining({ store: "steam" }),
      );
    });

    it("rejects a path that's in another store than the picked one", async () => {
      vi.mocked(identifyStore).mockResolvedValue("gog");

      const { onDiscoveredGame, result } = discover(pathGame, {
        gameId: "bladeandsorcery",
        store: "steam",
      });

      await expect(result).resolves.toEqual([]);
      expect(onDiscoveredGame).not.toHaveBeenCalled();
    });

    it("keeps a path no store claims, which can't be told apart from the picked one", async () => {
      vi.mocked(identifyStore).mockResolvedValue(undefined);

      const { result } = discover(pathGame, { gameId: "bladeandsorcery", store: "steam" });

      await expect(result).resolves.toEqual(["bladeandsorcery"]);
    });
  });

  describe("a game whose path was set manually", () => {
    // like RimWorld, whose executable was renamed in an update
    const renamedExeGame = {
      id: "rimworld",
      name: "RimWorld",
      executable: (gamePath?: string) =>
        gamePath !== undefined && existsSync(path.join(gamePath, "New.exe"))
          ? "New.exe"
          : "Old.exe",
    } as unknown as IGame;

    const updatedInstall = installDir("updated");
    writeFileSync(path.join(updatedInstall, "New.exe"), "");
    const oldInstall = installDir("old");

    const rediscover = async (discovery: IDiscoveryResult, game = renamedExeGame) => {
      const onDiscoveredGame = vi.fn();
      await quickDiscovery(
        [game],
        { rimworld: { pathSetManually: true, ...discovery } },
        onDiscoveredGame,
        vi.fn(),
      );
      return onDiscoveredGame;
    };

    it("picks up an executable that was renamed by a game update", async () => {
      const onDiscoveredGame = await rediscover({ path: updatedInstall, store: "steam" });

      expect(onDiscoveredGame).toHaveBeenCalledWith("rimworld", {
        path: updatedInstall,
        executable: "New.exe",
      });
    });

    it("drops the stored executable when the game is back on the default one", async () => {
      const onDiscoveredGame = await rediscover({
        path: oldInstall,
        store: "steam",
        executable: "New.exe",
      });

      expect(onDiscoveredGame).toHaveBeenCalledWith(
        "rimworld",
        expect.objectContaining({ path: oldInstall, executable: undefined }),
      );
    });

    it("updates the executable when no store claims the path", async () => {
      vi.mocked(identifyStore).mockResolvedValue(undefined);

      const onDiscoveredGame = await rediscover({ path: updatedInstall });

      expect(onDiscoveredGame).toHaveBeenCalledWith(
        "rimworld",
        expect.objectContaining({ executable: "New.exe" }),
      );
    });

    it("still fills in a missing store", async () => {
      vi.mocked(identifyStore).mockResolvedValue("steam");

      const onDiscoveredGame = await rediscover({ path: oldInstall });

      expect(onDiscoveredGame).toHaveBeenCalledWith(
        "rimworld",
        expect.objectContaining({ store: "steam" }),
      );
    });

    it("reports nothing when nothing changed", async () => {
      const onDiscoveredGame = await rediscover({
        path: updatedInstall,
        store: "steam",
        executable: "New.exe",
      });

      expect(onDiscoveredGame).not.toHaveBeenCalled();
    });

    it("keeps the stored executable when the extension can't determine one", async () => {
      const throwingGame = {
        ...renamedExeGame,
        executable: () => {
          throw new Error("no executable");
        },
      } as unknown as IGame;

      const onDiscoveredGame = await rediscover(
        { path: updatedInstall, store: "steam", executable: "New.exe" },
        throwingGame,
      );

      expect(onDiscoveredGame).not.toHaveBeenCalled();
    });

    // like Darkest Dungeon, whose default executable is the one of the discovered install
    it("keeps the stored executable when the extension's default follows the install", async () => {
      const followingGame = { ...renamedExeGame, executable: () => "New.exe" } as unknown as IGame;

      const onDiscoveredGame = await rediscover(
        { path: updatedInstall, store: "steam", executable: "New.exe" },
        followingGame,
      );

      expect(onDiscoveredGame).not.toHaveBeenCalled();
    });

    describe("when the stored game changes during the scan", () => {
      const rediscoverStored = async (
        game: IGame,
        stored: IDiscoveryResult,
        duringScan: (dispatch: (action: ReturnType<typeof setGamePath>) => void) => void = () => {},
      ) => {
        const { reducers } = settingsReducer;
        let state = { discovered: { rimworld: stored } } as unknown as ISettingsGameMode;

        const scan = quickDiscovery(
          [game],
          state.discovered,
          (id, result) => {
            state = reducers.ADD_DISCOVERED_GAME(state, addDiscoveredGame(id, result).payload);
          },
          (id, tool) => {
            state = reducers.ADD_DISCOVERED_TOOL(
              state,
              addDiscoveredTool(id, tool.id, tool, false).payload,
            );
          },
        );
        duringScan((action) => {
          state = reducers.SET_GAME_PATH(state, action.payload);
        });
        await scan;

        return state.discovered.rimworld;
      };

      const stored = { path: updatedInstall, pathSetManually: true, store: "steam" };

      it("leaves a location the user picked meanwhile alone", async () => {
        const discovery = await rediscoverStored(renamedExeGame, stored, (dispatch) =>
          dispatch(setGamePath("rimworld", oldInstall, "gog", undefined)),
        );

        expect(discovery).toEqual({ path: oldInstall, pathSetManually: true, store: "gog" });
      });

      it("keeps a tool found in the same scan", async () => {
        const gameWithTool = {
          ...renamedExeGame,
          supportedTools: [
            {
              id: "tool",
              name: "Tool",
              queryPath: () => updatedInstall,
              executable: () => "Tool.exe",
              requiredFiles: [],
            },
          ],
        } as unknown as IGame;

        const discovery = await rediscoverStored(gameWithTool, { ...stored, tools: {} });

        expect(discovery).toMatchObject({ ...stored, executable: "New.exe" });
        expect(discovery.tools).toHaveProperty("tool");
      });
    });
  });
});

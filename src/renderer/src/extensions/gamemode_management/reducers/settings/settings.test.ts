import { VortexGameId } from "@vortex/shared";
import { describe, it, expect } from "vitest";

import { makeDiscoveredTool } from "../../../../test-utils/builders";
import type { ISettingsGameMode } from "../../../../types/IState";
import { hideBuiltInTool, setToolVisible } from "../../actions/settings";
import type { IDiscoveryResult } from "../../types/IDiscoveryResult";
import { settingsReducer } from "./settings";

function makeGame(overrides: Partial<IDiscoveryResult> = {}): IDiscoveryResult {
  return { ...overrides };
}

function makeSettings(discovered: Record<string, IDiscoveryResult>): ISettingsGameMode {
  return {
    discovered,
    searchPaths: [],
    pickerLayout: "list",
    sortManaged: "name",
    sortUnmanaged: "name",
    sortDetected: "recentlydetected",
  };
}

describe("setToolVisible", () => {
  it("sets the tool visible", () => {
    const input = makeSettings({
      gameId1: makeGame({
        tools: { toolId1: makeDiscoveredTool({ hidden: false }) },
      }),
    });
    const result = settingsReducer.reducers.SET_TOOL_VISIBLE(input, {
      gameId: "gameId1",
      toolId: "toolId1",
      value: true,
    });
    expect(result.discovered.gameId1.tools.toolId1.hidden).toBe(true);
  });

  it("adds the new tool and set it visible if the tool doesn't exist", () => {
    const input = makeSettings({
      gameId1: makeGame({
        tools: { toolId1: makeDiscoveredTool({ hidden: false }) },
      }),
    });
    const result = settingsReducer.reducers.SET_TOOL_VISIBLE(input, {
      gameId: "gameId1",
      toolId: "toolId2",
      value: true,
    });
    expect(result.discovered.gameId1.tools.toolId1.hidden).toBe(false);
    expect(result.discovered.gameId1.tools.toolId2.hidden).toBe(true);
  });

  it("creates a new game and add the new visible tool under if the game doesn't exist", () => {
    const input = makeSettings({
      gameId1: makeGame({
        tools: { toolId1: makeDiscoveredTool({ hidden: false }) },
      }),
    });
    const result = settingsReducer.reducers.SET_TOOL_VISIBLE(input, {
      gameId: "gameId2",
      toolId: "toolId1",
      value: true,
    });
    expect(result.discovered.gameId1.tools.toolId1.hidden).toBe(false);
    expect(result.discovered.gameId2.tools.toolId1.hidden).toBe(true);
  });

  it("affects only the right game", () => {
    const input = makeSettings({
      gameId1: makeGame({
        tools: { toolId1: makeDiscoveredTool({ hidden: false }) },
      }),
      gameId2: makeGame({
        tools: { toolId1: makeDiscoveredTool({ hidden: false }) },
      }),
    });
    const result = settingsReducer.reducers.SET_TOOL_VISIBLE(input, {
      gameId: "gameId1",
      toolId: "toolId1",
      value: true,
    });
    expect(result.discovered.gameId1.tools.toolId1.hidden).toBe(true);
    expect(result.discovered.gameId2.tools.toolId1.hidden).toBe(false);
  });

  it("brings a hidden built-in tool back with its settings", () => {
    const input = makeSettings({
      gameId1: makeGame({
        tools: {
          toolId1: makeDiscoveredTool({ hidden: true, path: "C:/tools/skse64_loader.exe" }),
        },
      }),
    });
    const result = settingsReducer.reducers.SET_TOOL_VISIBLE(
      input,
      setToolVisible(VortexGameId("gameId1"), "toolId1", true).payload,
    );
    expect(result.discovered.gameId1.tools.toolId1.hidden).toBe(false);
    expect(result.discovered.gameId1.tools.toolId1.path).toBe("C:/tools/skse64_loader.exe");
  });
});

describe("hideBuiltInTool", () => {
  it("hides a built-in tool the user edited instead of deleting its settings", () => {
    const input = makeSettings({
      gameId1: makeGame({
        tools: {
          toolId1: makeDiscoveredTool({ custom: true, path: "C:/tools/skse64_loader.exe" }),
        },
      }),
    });
    const result = settingsReducer.reducers.HIDE_BUILT_IN_TOOL(
      input,
      hideBuiltInTool(VortexGameId("gameId1"), "toolId1").payload,
    );
    expect(result.discovered.gameId1.tools.toolId1.hidden).toBe(true);
    expect(result.discovered.gameId1.tools.toolId1.path).toBe("C:/tools/skse64_loader.exe");
  });

  it("hides a built-in tool that has no settings yet", () => {
    const input = makeSettings({ gameId1: makeGame({}) });
    const result = settingsReducer.reducers.HIDE_BUILT_IN_TOOL(
      input,
      hideBuiltInTool(VortexGameId("gameId1"), "toolId1").payload,
    );
    expect(result.discovered.gameId1.tools.toolId1.hidden).toBe(true);
  });

  it("does nothing if the game isn't discovered", () => {
    const input = makeSettings({ gameId1: makeGame({}) });
    const result = settingsReducer.reducers.HIDE_BUILT_IN_TOOL(
      input,
      hideBuiltInTool(VortexGameId("gameId2"), "toolId1").payload,
    );
    expect(result).toBe(input);
  });
});

describe("setGameHidden", () => {
  it("sets the game hidden", () => {
    const input = makeSettings({
      gameId1: makeGame({ hidden: false }),
    });
    const result = settingsReducer.reducers.SET_GAME_HIDDEN(input, {
      gameId: "gameId1",
      hidden: true,
    });
    expect(result.discovered.gameId1.hidden).toBe(true);
  });

  it("creates a new game and set it visible if the game doesn't exist", () => {
    const input = makeSettings({
      gameId1: makeGame({ hidden: false }),
    });
    const result = settingsReducer.reducers.SET_GAME_HIDDEN(input, {
      gameId: "gameId2",
      hidden: true,
    });
    expect(result.discovered.gameId1.hidden).toBe(false);
    expect(result.discovered.gameId2.hidden).toBe(true);
  });

  it("affects only the right game", () => {
    const input = makeSettings({
      gameId1: makeGame({ hidden: false }),
      gameId2: makeGame({ hidden: false }),
    });
    const result = settingsReducer.reducers.SET_GAME_HIDDEN(input, {
      gameId: "gameId1",
      hidden: true,
    });
    expect(result.discovered.gameId1.hidden).toBe(true);
    expect(result.discovered.gameId2.hidden).toBe(false);
  });
});

describe("setGameParameters", () => {
  it("sets the game parameters", () => {
    const input = makeSettings({
      gameId1: makeGame({
        environment: { OLD: "env" },
      }),
    });
    const gameParameters = {
      environment: { NEW: "env" },
    };
    const result = settingsReducer.reducers.SET_GAME_PARAMETERS(input, {
      gameId: "gameId1",
      parameters: gameParameters,
    });
    expect(result.discovered.gameId1.environment).toEqual({ NEW: "env" });
  });

  it("does nothing if the game doesn't exist", () => {
    const input = makeSettings({
      gameId1: makeGame({
        environment: { OLD: "env" },
      }),
    });
    const result = settingsReducer.reducers.SET_GAME_PARAMETERS(input, {
      gameId: "gameId2",
      parameters: { environment: { NEW: "env" } },
    });
    expect(result.discovered.gameId1.environment).toEqual({ OLD: "env" });
    expect(result.discovered.gameId2).toBeUndefined();
  });

  it("affects only the right game", () => {
    const input = makeSettings({
      gameId1: makeGame({ environment: { OLD: "env" } }),
      gameId2: makeGame({ environment: { OLD: "env" } }),
    });
    const result = settingsReducer.reducers.SET_GAME_PARAMETERS(input, {
      gameId: "gameId1",
      parameters: { environment: { NEW: "env" } },
    });
    expect(result.discovered.gameId1.environment).toEqual({ NEW: "env" });
    expect(result.discovered.gameId2.environment).toEqual({ OLD: "env" });
  });
});

describe("addDiscoveredGame", () => {
  it("updates the discovered game params", () => {
    const input = makeSettings({
      gameId1: makeGame({ path: "path1" }),
    });
    const result = settingsReducer.reducers.ADD_DISCOVERED_GAME(input, {
      id: "gameId1",
      result: makeGame({ path: "path2" }),
    });
    expect(result.discovered.gameId1.path).toBe("path2");
  });

  it("adds the new game if the game doesn't exist", () => {
    const input = makeSettings({
      gameId1: makeGame({ path: "path1" }),
    });
    const result = settingsReducer.reducers.ADD_DISCOVERED_GAME(input, {
      id: "gameId2",
      result: makeGame({ path: "path2" }),
    });
    expect(result.discovered.gameId1.path).toBe("path1");
    expect(result.discovered.gameId2.path).toBe("path2");
  });

  it("affects only the right game", () => {
    const input = makeSettings({
      gameId1: makeGame({ path: "path1" }),
      gameId2: makeGame({ path: "path1" }),
    });
    const result = settingsReducer.reducers.ADD_DISCOVERED_GAME(input, {
      id: "gameId1",
      result: makeGame({ path: "path2" }),
    });
    expect(result.discovered.gameId1.path).toBe("path2");
    expect(result.discovered.gameId2.path).toBe("path1");
  });

  it("ignores what discovery found somewhere other than the manually set path", () => {
    const input = makeSettings({
      gameId1: makeGame({ path: "manual", pathSetManually: true, store: "gog" }),
    });
    const result = settingsReducer.reducers.ADD_DISCOVERED_GAME(input, {
      id: "gameId1",
      result: { path: "other", store: "steam", executable: "steam.exe" },
    });
    expect(result).toBe(input);
  });

  describe("timestamp", () => {
    it("stamps a game the first time a path turns up", () => {
      const before = Date.now();
      const result = settingsReducer.reducers.ADD_DISCOVERED_GAME(makeSettings({}), {
        id: "gameId1",
        result: makeGame({ path: "path1" }),
      });

      expect(result.discovered.gameId1.timestamp).toBeGreaterThanOrEqual(before);
    });

    // Discovery re-reports every installed game on every run. Re-stamping here would make
    // the whole library look freshly found after any rescan.
    it("leaves the stamp alone when a rescan reports the same path", () => {
      const input = makeSettings({
        gameId1: makeGame({ path: "path1", timestamp: 1_000 }),
      });
      const result = settingsReducer.reducers.ADD_DISCOVERED_GAME(input, {
        id: "gameId1",
        result: makeGame({ path: "path1" }),
      });

      expect(result.discovered.gameId1.timestamp).toBe(1_000);
    });

    it("re-stamps when the game moves", () => {
      const input = makeSettings({
        gameId1: makeGame({ path: "path1", timestamp: 1_000 }),
      });
      const result = settingsReducer.reducers.ADD_DISCOVERED_GAME(input, {
        id: "gameId1",
        result: makeGame({ path: "path2" }),
      });

      expect(result.discovered.gameId1.timestamp).toBeGreaterThan(1_000);
    });

    // Settings-only updates (a tool, a parameter) carry no path and mustn't look like a find.
    it("doesn't stamp an update that carries no path", () => {
      const result = settingsReducer.reducers.ADD_DISCOVERED_GAME(makeSettings({}), {
        id: "gameId1",
        result: makeGame({ store: "steam" }),
      });

      expect(result.discovered.gameId1.timestamp).toBeUndefined();
    });
  });
});

describe("addDiscoveredTool", () => {
  it("updates the discovered tool params", () => {
    const input = makeSettings({
      gameId1: makeGame({
        tools: {
          toolId1: makeDiscoveredTool({ path: "tool1 path", custom: false }),
        },
      }),
    });
    const newTool = makeDiscoveredTool({ path: "tool2 path", custom: true });
    const result = settingsReducer.reducers.ADD_DISCOVERED_TOOL(input, {
      gameId: "gameId1",
      toolId: "toolId1",
      result: newTool,
    });
    expect(result.discovered.gameId1.tools.toolId1.path).toBe("tool2 path");
    expect(result.discovered.gameId1.tools.toolId1.custom).toBe(true);
  });

  it("affects only the right game", () => {
    const oldTool = makeDiscoveredTool({ path: "tool1 path", custom: false });
    const input = makeSettings({
      gameId1: makeGame({
        tools: { toolId1: { ...oldTool } },
      }),
      gameId2: makeGame({
        tools: { toolId1: { ...oldTool } },
      }),
    });
    const newTool = makeDiscoveredTool({ path: "tool2 path", custom: true });
    const result = settingsReducer.reducers.ADD_DISCOVERED_TOOL(input, {
      gameId: "gameId1",
      toolId: "toolId1",
      result: newTool,
    });
    expect(result.discovered.gameId1.tools.toolId1.path).toBe("tool2 path");
    expect(result.discovered.gameId2.tools.toolId1.path).toBe("tool1 path");
  });

  it("marks a tool discovery or an extension added as built-in, and keeps that when the user edits it", () => {
    const added = settingsReducer.reducers.ADD_DISCOVERED_TOOL(
      makeSettings({ gameId1: makeGame() }),
      {
        gameId: "gameId1",
        toolId: "toolId1",
        result: makeDiscoveredTool({ custom: false }),
        manual: true,
      },
    );
    const edited = settingsReducer.reducers.ADD_DISCOVERED_TOOL(added, {
      gameId: "gameId1",
      toolId: "toolId1",
      result: makeDiscoveredTool({ custom: true, path: "edited path" }),
      manual: true,
    });
    expect(edited.discovered.gameId1.tools.toolId1.builtIn).toBe(true);
    expect(edited.discovered.gameId1.tools.toolId1.custom).toBe(true);
  });

  it("doesn't mark a tool the user added as built-in", () => {
    const result = settingsReducer.reducers.ADD_DISCOVERED_TOOL(
      makeSettings({ gameId1: makeGame() }),
      {
        gameId: "gameId1",
        toolId: "toolId1",
        result: makeDiscoveredTool({ custom: true }),
        manual: true,
      },
    );
    expect(result.discovered.gameId1.tools.toolId1.builtIn).toBeUndefined();
  });

  it("leaves the state alone when discovery finds an unchanged built-in tool again", () => {
    const tool = makeDiscoveredTool({ custom: false });
    const input = makeSettings({
      gameId1: makeGame({ tools: { toolId1: { ...tool, builtIn: true } } }),
    });
    const result = settingsReducer.reducers.ADD_DISCOVERED_TOOL(input, {
      gameId: "gameId1",
      toolId: "toolId1",
      result: tool,
      manual: false,
    });
    expect(result).toBe(input);
  });

  it("treats an extension tool saved before the built-in flag existed as built-in when edited", () => {
    const input = makeSettings({
      gameId1: makeGame({ tools: { toolId1: makeDiscoveredTool({ custom: false }) } }),
    });
    const edited = settingsReducer.reducers.ADD_DISCOVERED_TOOL(input, {
      gameId: "gameId1",
      toolId: "toolId1",
      result: makeDiscoveredTool({ custom: true, path: "edited path" }),
      manual: true,
    });
    expect(edited.discovered.gameId1.tools.toolId1.builtIn).toBe(true);
  });
});

import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { IDiscoveredTool } from "@/types/IDiscoveredTool";
import type { IStarterInfo } from "@/util/StarterInfo";

const { state, starters } = vi.hoisted(() => ({
  starters: { current: [] as IStarterInfo[] },
  state: {
    current: {
      session: {
        gameMode: { known: [{ id: "skyrimse", supportedTools: [{ id: "skse64" }] }] },
        base: { toolsRunning: {} },
      },
      settings: {
        gameMode: { discovered: { skyrimse: { tools: {} as Record<string, IDiscoveredTool> } } },
        interface: {},
      },
      persistent: {},
    },
  },
}));

vi.mock("react-redux", () => ({
  shallowEqual: () => false,
  useSelector: (selector: (input: unknown) => unknown) => selector(state.current),
}));

vi.mock("@/util/selectors", async () => {
  const { VortexGameId } = await import("@vortex/shared");
  return { activeGameId: () => VortexGameId("skyrimse") };
});
vi.mock("@/extensions/starter_dashlet/util", () => ({ updateJumpList: vi.fn() }));
vi.mock("../toolStarters", () => ({
  generateGameStarter: () => null,
  generateToolStarters: () => starters.current,
}));

import { useToolsData } from "./useToolsData";

const isBuiltIn = (id: string, discovered?: Partial<IDiscoveredTool>) => {
  state.current.settings.gameMode.discovered.skyrimse.tools =
    discovered === undefined ? {} : { [id]: discovered as IDiscoveredTool };
  const { result } = renderHook(() => useToolsData());
  return result.current.isToolBuiltIn({ id } as IStarterInfo);
};

describe("useToolsData isToolBuiltIn", () => {
  it("treats a tool the game supports as built-in, even after the user edits it", () => {
    expect(isBuiltIn("skse64", { custom: true })).toBe(true);
  });

  it("treats a tool an extension set up as built-in, since removing it only hides it", () => {
    expect(isBuiltIn("UnityModManager", { custom: false })).toBe(true);
  });

  it("treats a tool an extension set up as built-in after the user edits it", () => {
    expect(isBuiltIn("UnityModManager", { custom: true, builtIn: true })).toBe(true);
  });

  it("treats a tool the user added as theirs to delete", () => {
    expect(isBuiltIn("my-tool", { custom: true })).toBe(false);
  });
});

describe("useToolsData hiddenTools", () => {
  it("offers only removed built-in tools to add back", () => {
    starters.current = [
      { id: "skse64", isGame: false } as IStarterInfo,
      { id: "my-tool", isGame: false } as IStarterInfo,
    ];
    state.current.settings.gameMode.discovered.skyrimse.tools = {
      skse64: { hidden: true } as IDiscoveredTool,
      "my-tool": { hidden: true, custom: true } as IDiscoveredTool,
    };

    const { result } = renderHook(() => useToolsData());

    expect(result.current.hiddenTools.map((s) => s.id)).toEqual(["skse64"]);
  });
});

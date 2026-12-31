import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { IExtensionApi } from "@/types/api";
import type { IDiscoveredTool } from "@/types/IDiscoveredTool";
import type { IStarterInfo } from "@/util/StarterInfo";

const { data } = vi.hoisted(() => ({
  data: { discoveredTools: {} as Record<string, Partial<IDiscoveredTool>> },
}));

const game = { id: "skyrimse", exePath: "SkyrimSE.exe" } as IStarterInfo;
const skse = { id: "skse64", exePath: "skse64_loader.exe" } as IStarterInfo;

vi.mock("../useToolsData", async () => {
  const { VortexGameId } = await import("@vortex/shared");
  return {
    useToolsData: () => ({
      gameId: VortexGameId("skyrimse"),
      gameStarter: game,
      tools: [skse],
      discoveredTools: data.discoveredTools,
      discoveryPath: "C:/games/skyrim",
      primaryToolId: "skse64",
      pinnedToolsMap: {},
      deploymentCounter: 0,
    }),
  };
});

vi.mock("../useToolsValidation", () => ({
  useToolsValidation: () => ({ isToolValid: () => true }),
}));

vi.mock("../useToolsRunning", () => ({
  useToolsRunning: () => ({ exclusiveRunning: false, isToolRunning: () => false }),
}));

vi.mock("../use_game_setup/useGameSetup", () => ({ useGameSetup: () => false }));

import { useTools } from "./useTools";

const renderTools = (skseSettings: Partial<IDiscoveredTool>) => {
  data.discoveredTools = { skse64: skseSettings };
  return renderHook(() => useTools(vi.fn(), {} as IExtensionApi)).result.current;
};

describe("useTools", () => {
  it("plays the default launcher", () => {
    expect(renderTools({ hidden: false }).primaryStarter).toBe(skse);
  });

  it("plays the game when the default launcher was removed", () => {
    expect(renderTools({ hidden: true }).primaryStarter).toBe(game);
  });
});

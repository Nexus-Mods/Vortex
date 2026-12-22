import { act, renderHook } from "@testing-library/react";
import { VortexGameId } from "@vortex/shared";
import { describe, expect, it, vi } from "vitest";

import type StarterInfo from "@/util/StarterInfo";

const { dispatch, data } = vi.hoisted(() => ({
  dispatch: vi.fn(),
  data: { current: { gameMode: "skyrimse" } as Record<string, unknown> },
}));

vi.mock("react-redux", () => ({ useDispatch: () => dispatch }));
vi.mock("@/views/MainWindow", async () => {
  const { createContext } = await import("react");
  return { MainContext: createContext({ api: { events: { emit: vi.fn() } } }) };
});
vi.mock("../use_tools_data/useToolsData", () => ({
  useToolsData: () => ({ ...data.current, isToolBuiltIn: () => true }),
}));

import { useToolsPage } from "./useToolsPage";

describe("useToolsPage confirmRemove", () => {
  it("hides the tool on its own game when the active game changed while the dialog was open", () => {
    const { result, rerender } = renderHook(() => useToolsPage());
    act(() => result.current.removeTool({ id: "skse64", gameId: "skyrimse" } as StarterInfo));

    data.current = { gameMode: "fallout4" };
    rerender();
    act(() => result.current.confirmRemove());

    expect(dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "HIDE_BUILT_IN_TOOL",
        payload: { gameId: VortexGameId("skyrimse"), toolId: "skse64" },
      }),
    );
  });
});

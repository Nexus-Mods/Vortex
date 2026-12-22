import { act, renderHook } from "@testing-library/react";
import { VortexGameId } from "@vortex/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  active: "p-skyrim" as string | undefined,
  next: "p-skyrim" as string | undefined,
  isDeploying: false,
  exclusiveRunning: false,
  handlePlay: vi.fn(),
  selectGame: vi.fn(),
}));

const gameOf = (profileId: string | undefined) => profileId?.replace("p-", "");

vi.mock("@/contexts", () => ({ useMainContext: () => ({ api: {} }) }));
vi.mock("@/util/message", () => ({ showError: vi.fn() }));
vi.mock("@/util/selectors", () => ({
  activeGameId: () => gameOf(mocks.active),
  activeProfileId: () => mocks.active,
  nextProfileId: () => mocks.next,
  profileById: (_state: unknown, id: string) => ({ id, gameId: gameOf(id) }),
}));
vi.mock("react-redux", () => ({
  useDispatch: () => vi.fn(),
  useSelector: (selector: (state: unknown) => unknown) => selector({}),
}));
vi.mock("@/extensions/mod_management/hooks/useDeployMods.hook", () => ({
  useDeployMods: () => ({ isDeploying: mocks.isDeploying, isPurging: false }),
}));
vi.mock("@/views/layout/menu/hooks/use_tools/useTools", () => ({
  useTools: () => ({
    gameId: gameOf(mocks.active),
    primaryStarter: {},
    isPrimaryRunning: false,
    exclusiveRunning: mocks.exclusiveRunning,
    handlePlay: mocks.handlePlay,
  }),
}));
vi.mock("../SpineContext", () => ({
  useSpineContext: () => ({ selectGame: mocks.selectGame }),
}));

import { usePlayGame } from "./usePlayGame.hook";

const skyrim = VortexGameId("skyrim");
const fallout = VortexGameId("fallout");

describe("usePlayGame", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Object.assign(mocks, {
      active: "p-skyrim",
      next: "p-skyrim",
      isDeploying: false,
      exclusiveRunning: false,
    });
  });

  /** Asks for the inactive game, and starts the switch to it. */
  const startSwitch = () => {
    const hook = renderHook(() => usePlayGame());
    act(() => hook.result.current.playGame(fallout));
    expect(mocks.selectGame).toHaveBeenCalledWith(fallout);
    mocks.next = "p-fallout";
    hook.rerender();
    return hook;
  };

  it("plays the active game straight away", () => {
    const { result } = renderHook(() => usePlayGame());
    act(() => result.current.playGame(skyrim));
    expect(mocks.handlePlay).toHaveBeenCalledOnce();
    expect(mocks.selectGame).not.toHaveBeenCalled();
  });

  it("switches to another game, and plays it once only when the switch is done", () => {
    const { rerender } = startSwitch();
    expect(mocks.handlePlay).not.toHaveBeenCalled();

    mocks.active = "p-fallout";
    rerender();
    rerender();
    expect(mocks.handlePlay).toHaveBeenCalledOnce();
  });

  it("waits for a deploy still running after the switch", () => {
    const { rerender } = startSwitch();
    mocks.active = "p-fallout";
    mocks.isDeploying = true;
    rerender();
    expect(mocks.handlePlay).not.toHaveBeenCalled();

    mocks.isDeploying = false;
    rerender();
    expect(mocks.handlePlay).toHaveBeenCalledOnce();
  });

  it.each([
    ["fails", undefined],
    ["goes to another game", "p-morrowind"],
  ])("doesn't play when the switch %s, even if the game is opened later", (_case, next) => {
    const { rerender } = startSwitch();
    mocks.next = next;
    mocks.active = next;
    rerender();

    mocks.next = "p-fallout";
    mocks.active = "p-fallout";
    rerender();
    expect(mocks.handlePlay).not.toHaveBeenCalled();
  });

  it("can't play while an exclusive tool runs or a switch is under way", () => {
    mocks.exclusiveRunning = true;
    const { result, rerender } = renderHook(() => usePlayGame());
    expect(result.current.isPlayDisabled(fallout)).toBe(true);

    mocks.exclusiveRunning = false;
    rerender();
    expect(result.current.isPlayDisabled(fallout)).toBe(false);

    mocks.next = "p-fallout";
    rerender();
    expect(result.current.isPlayDisabled(fallout)).toBe(true);
  });
});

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
  isSettingUp: false,
}));

const gameOf = (profileId: string | undefined) => profileId?.replace("p-", "");

vi.mock("@/util/selectors", () => ({
  activeGameId: () => gameOf(mocks.active),
  activeProfileId: () => mocks.active,
  nextProfileId: () => mocks.next,
  profileById: (_state: unknown, id: string) => ({ id, gameId: gameOf(id) }),
}));
vi.mock("react-redux", () => ({
  useSelector: (selector: (state: unknown) => unknown) => selector({}),
}));
vi.mock("@/extensions/mod_management/hooks/useDeployMods.hook", () => ({
  useDeployMods: () => ({ isDeploying: mocks.isDeploying, isPurging: false }),
}));
vi.mock("@/views/layout/menu/context/ToolsContext", () => ({
  useToolsContext: () => ({
    gameId: gameOf(mocks.active),
    primaryStarter: {},
    isPrimaryRunning: false,
    exclusiveRunning: mocks.exclusiveRunning,
    isSettingUp: mocks.isSettingUp,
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
      isSettingUp: false,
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

  /** Makes the other game active, which its setup only starts with. */
  const activate = (rerender: () => void) => {
    mocks.next = "p-fallout";
    mocks.active = "p-fallout";
    mocks.isSettingUp = true;
    rerender();
  };

  const finishSetup = (rerender: () => void) => {
    mocks.isSettingUp = false;
    rerender();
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

    activate(rerender);
    expect(mocks.handlePlay).not.toHaveBeenCalled();

    finishSetup(rerender);
    rerender();
    expect(mocks.handlePlay).toHaveBeenCalledOnce();
  });

  it("waits for a deploy still running after the switch", () => {
    const { rerender } = startSwitch();
    mocks.isDeploying = true;
    activate(rerender);
    finishSetup(rerender);
    expect(mocks.handlePlay).not.toHaveBeenCalled();

    mocks.isDeploying = false;
    rerender();
    expect(mocks.handlePlay).toHaveBeenCalledOnce();
  });

  it("doesn't play when the game's setup fails after its profile is active", () => {
    const { rerender } = startSwitch();
    activate(rerender);
    mocks.next = undefined;
    rerender();
    mocks.active = undefined;
    mocks.isSettingUp = false;
    rerender();
    expect(mocks.handlePlay).not.toHaveBeenCalled();
  });

  it.each([
    ["fails", undefined],
    ["goes to another game", "p-morrowind"],
  ])("doesn't play when the switch %s, even if the game is opened later", (_case, next) => {
    const { rerender } = startSwitch();
    mocks.next = next;
    mocks.active = next;
    rerender();

    activate(rerender);
    finishSetup(rerender);
    expect(mocks.handlePlay).not.toHaveBeenCalled();
  });

  it("can't play a game opened without Play until it's set up", () => {
    const { result, rerender } = renderHook(() => usePlayGame());
    activate(rerender);
    expect(result.current.isPlayDisabled(fallout)).toBe(true);

    finishSetup(rerender);
    expect(result.current.isPlayDisabled(fallout)).toBe(false);
  });

  it("can't be asked to play a game twice while it's being set up", () => {
    const { result, rerender } = startSwitch();
    activate(rerender);
    expect(result.current.isPlayDisabled(fallout)).toBe(true);

    finishSetup(rerender);
    expect(mocks.handlePlay).toHaveBeenCalledOnce();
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

import { EventEmitter } from "events";

import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { IExtensionApi } from "@/types/api";

const mocks = vi.hoisted(() => ({
  game: undefined as string | undefined,
  profile: undefined as string | undefined,
}));

vi.mock("@/util/selectors", () => ({
  activeGameId: () => mocks.game,
  activeProfileId: () => mocks.profile,
}));
vi.mock("react-redux", () => ({
  useSelector: (selector: (state: unknown) => unknown) => selector({}),
}));

import { useGameSetup } from "./useGameSetup";

describe("useGameSetup", () => {
  let events: EventEmitter;

  beforeEach(() => {
    events = new EventEmitter();
    Object.assign(mocks, { game: "skyrim", profile: "p-skyrim" });
  });

  const renderSetup = () => {
    const hook = renderHook(() => useGameSetup({ events } as unknown as IExtensionApi));
    return {
      isSettingUp: () => hook.result.current,
      activate: (game: string | undefined, profile: string | undefined) => {
        Object.assign(mocks, { game, profile });
        hook.rerender();
      },
      finishSetup: () => act(() => void events.emit("gamemode-activated", mocks.game)),
    };
  };

  it("takes the game that's active from the start as set up", () => {
    expect(renderSetup().isSettingUp()).toBe(false);
  });

  it("waits for a newly active game's setup", () => {
    const { isSettingUp, activate, finishSetup } = renderSetup();
    activate("fallout", "p-fallout");
    expect(isSettingUp()).toBe(true);

    finishSetup();
    expect(isSettingUp()).toBe(false);
  });

  it("waits again when a game whose setup failed is activated again", () => {
    const { isSettingUp, activate } = renderSetup();
    activate("fallout", "p-fallout");
    activate(undefined, undefined);
    expect(isSettingUp()).toBe(false);

    activate("fallout", "p-fallout");
    expect(isSettingUp()).toBe(true);
  });

  it("stops waiting once another profile of the game is active, even after changing back", () => {
    const { isSettingUp, activate } = renderSetup();
    activate("fallout", "p-fallout");

    // The first profile's setup no longer reports that it's done.
    activate("fallout", "p-fallout-2");
    expect(isSettingUp()).toBe(false);

    activate("fallout", "p-fallout");
    expect(isSettingUp()).toBe(false);
  });
});

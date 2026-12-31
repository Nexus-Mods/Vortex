import { EventEmitter } from "events";

import { act, render, screen } from "@testing-library/react";
import React, { type PropsWithChildren } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { IExtensionApi } from "@/types/api";

const mocks = vi.hoisted(() => ({
  switchingProfile: false,
  game: "skyrim",
  api: {} as { events: EventEmitter },
}));

vi.mock("../../hooks", () => ({ useSwitchingProfile: () => mocks.switchingProfile }));
vi.mock("@/contexts", () => ({ useMainContext: () => ({ api: mocks.api }) }));
vi.mock("@/util/message", () => ({ showError: vi.fn() }));
vi.mock("@/util/selectors", () => ({
  activeGameId: () => mocks.game,
  activeProfileId: () => `p-${mocks.game}`,
}));
vi.mock("react-redux", () => ({
  useDispatch: () => vi.fn(),
  useSelector: (selector: (state: unknown) => unknown) => selector({}),
}));
vi.mock("./menu/hooks/use_tools/useTools", () => ({
  useTools: (_onShowError: unknown, api: IExtensionApi) => ({ isSettingUp: useGameSetup(api) }),
}));
vi.mock("./menu/Menu", () => ({
  Menu: () => <div data-setting-up={useToolsContext().isSettingUp} data-testid="menu" />,
}));
vi.mock("../components/Spine/SpineContext", () => ({
  SpineProvider: ({ children }: PropsWithChildren) => <>{children}</>,
}));
vi.mock("../components/content_pane/ContentPane", () => ({ ModernContentPane: () => null }));
vi.mock("../components/game_art/GameArt", () => ({ GameArt: () => null }));
vi.mock("../components/Header/Header", () => ({ Header: () => null }));
vi.mock("../components/Spine/Spine", () => ({ Spine: () => null }));
vi.mock("./LayoutContainer", () => ({
  LayoutContainer: ({ children }: PropsWithChildren) => <>{children}</>,
}));
vi.mock("./DialogLayer", () => ({ DialogLayer: () => null }));
vi.mock("./ProfileSwitcher", () => ({ ProfileSwitcher: () => null }));
vi.mock("./purge_notifications/PurgeNotifications", () => ({ PurgeNotifications: () => null }));
vi.mock("./ToastContainer", () => ({ ToastContainer: () => null }));
vi.mock("./UIBlocker", () => ({ UIBlocker: () => null }));

import { useToolsContext } from "./menu/context/ToolsContext";
import { useGameSetup } from "./menu/hooks/use_game_setup/useGameSetup";
import { ModernLayout } from "./ModernLayout";

describe("ModernLayout", () => {
  beforeEach(() => {
    Object.assign(mocks, {
      switchingProfile: false,
      game: "skyrim",
      api: { events: new EventEmitter() },
    });
  });

  it("knows a game is being set up though the menu is only back once it's active", () => {
    const { rerender } = render(<ModernLayout />);
    expect(screen.getByTestId("menu")).toHaveAttribute("data-setting-up", "false");

    mocks.switchingProfile = true;
    rerender(<ModernLayout />);
    expect(screen.queryByTestId("menu")).toBeNull();

    mocks.switchingProfile = false;
    mocks.game = "fallout";
    rerender(<ModernLayout />);
    expect(screen.getByTestId("menu")).toHaveAttribute("data-setting-up", "true");

    act(() => void mocks.api.events.emit("gamemode-activated", "fallout"));
    expect(screen.getByTestId("menu")).toHaveAttribute("data-setting-up", "false");
  });
});

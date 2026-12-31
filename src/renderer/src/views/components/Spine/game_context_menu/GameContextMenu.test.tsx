import * as path from "path";

import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NexusGameDomain } from "@vortex/shared";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  modPath: "",
  gameDomain: undefined as NexusGameDomain | undefined,
  unmanageGame: vi.fn(),
  openFile: vi.fn(),
  openUrl: vi.fn(),
}));

vi.mock("@/contexts", () => ({
  useMainContext: () => ({ api: { ext: { unmanageGame: mocks.unmanageGame } } }),
}));
vi.mock("@/extensions/gamemode_management/util/getGame", () => ({
  getGame: () => ({ getModPaths: () => ({ "": mocks.modPath }) }),
}));
vi.mock("../utils", () => ({
  formatGameDisplayName: (name: string) => name,
  getNexusGameDomain: () => mocks.gameDomain,
}));

import { GameContextMenu } from "./GameContextMenu";

const gamePath = path.join(path.sep, "games", "skyrim");

const renderMenu = (props: Partial<React.ComponentProps<typeof GameContextMenu>> = {}) => {
  const onPlay = vi.fn();
  const onClose = vi.fn();
  render(
    <GameContextMenu
      discovery={{ path: gamePath }}
      game={{ id: "skyrimse", name: "Skyrim", requiredFiles: [], executable: "" }}
      isPlayDisabled={false}
      position={{ x: 10, y: 10 }}
      onClose={onClose}
      onPlay={onPlay}
      {...props}
    />,
  );
  return { onPlay, onClose };
};

const rowIds = () => screen.getAllByRole("menuitem").map((item) => item.dataset.testid);
const row = (testId: string) => screen.getByTestId(testId);

describe("GameContextMenu", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.modPath = path.join(gamePath, "Data");
    mocks.gameDomain = NexusGameDomain("skyrimspecialedition");
    vi.stubGlobal("api", { shell: { openFile: mocks.openFile, openUrl: mocks.openUrl } });
  });

  it("offers the game's actions, with stop managing in red", () => {
    renderMenu();
    expect(rowIds()).toEqual([
      "game-context-menu-play",
      "game-context-menu-game-folder",
      "game-context-menu-mods-folder",
      "game-context-menu-nexus-mods",
      "game-context-menu-stop-managing",
    ]);
    expect(row("game-context-menu-stop-managing")).toHaveClass("nxm-dropdown-item-danger");
  });

  it("leaves out the mods folder where it's the game folder, and Nexus Mods if unknown", () => {
    mocks.modPath = gamePath;
    mocks.gameDomain = undefined;
    renderMenu();
    expect(rowIds()).toEqual([
      "game-context-menu-play",
      "game-context-menu-game-folder",
      "game-context-menu-stop-managing",
    ]);
  });

  it.each([
    ["game-context-menu-game-folder", mocks.openFile, gamePath + path.sep],
    ["game-context-menu-mods-folder", mocks.openFile, path.join(gamePath, "Data") + path.sep],
    [
      "game-context-menu-nexus-mods",
      mocks.openUrl,
      "https://www.nexusmods.com/games/skyrimspecialedition/mods",
    ],
  ])("%s opens the right place", async (name, open, target) => {
    const { onClose } = renderMenu();
    await userEvent.click(row(name));
    expect(open).toHaveBeenCalledWith(target);
    expect(onClose).toHaveBeenCalled();
  });

  it("stops managing the game it was opened on", async () => {
    renderMenu();
    await userEvent.click(row("game-context-menu-stop-managing"));
    expect(mocks.unmanageGame).toHaveBeenCalledWith("skyrimse", "Skyrim");
  });

  it("plays the game, unless it can't be just now", async () => {
    const { onPlay } = renderMenu();
    await userEvent.click(row("game-context-menu-play"));
    expect(onPlay).toHaveBeenCalledOnce();
  });

  it.each([
    ["it can't be played just now", { isPlayDisabled: true }],
    ["the game's folder isn't known", { discovery: undefined }],
  ])("turns Play off while %s", (_case, props) => {
    renderMenu(props);
    expect(row("game-context-menu-play")).toBeDisabled();
  });
});

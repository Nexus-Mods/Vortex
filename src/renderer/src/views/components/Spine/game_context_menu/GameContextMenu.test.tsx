import * as path from "path";

import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  modPath: "",
  gameDomain: undefined as string | undefined,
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

const labels = () => screen.getAllByRole("menuitem").map((row) => row.textContent);
const row = (name: string) => screen.getByRole("menuitem", { name });

describe("GameContextMenu", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.modPath = path.join(gamePath, "Data");
    mocks.gameDomain = "skyrimspecialedition";
    vi.stubGlobal("api", { shell: { openFile: mocks.openFile, openUrl: mocks.openUrl } });
  });

  it("offers the game's actions, with stop managing in red", () => {
    renderMenu();
    expect(labels()).toEqual([
      "gameContextMenu::playGame",
      "gameContextMenu::openGameFolder",
      "gameContextMenu::openModsFolder",
      "gameContextMenu::viewOnNexusMods",
      "gameContextMenu::stopManaging",
    ]);
    expect(row("gameContextMenu::stopManaging")).toHaveClass("nxm-dropdown-item-danger");
  });

  it("leaves out the mods folder where it's the game folder, and Nexus Mods if unknown", () => {
    mocks.modPath = gamePath;
    mocks.gameDomain = undefined;
    renderMenu();
    expect(labels()).toEqual([
      "gameContextMenu::playGame",
      "gameContextMenu::openGameFolder",
      "gameContextMenu::stopManaging",
    ]);
  });

  it.each([
    ["gameContextMenu::openGameFolder", mocks.openFile, gamePath + path.sep],
    ["gameContextMenu::openModsFolder", mocks.openFile, path.join(gamePath, "Data") + path.sep],
    [
      "gameContextMenu::viewOnNexusMods",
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
    await userEvent.click(row("gameContextMenu::stopManaging"));
    expect(mocks.unmanageGame).toHaveBeenCalledWith("skyrimse", "Skyrim");
  });

  it("plays the game, unless it can't be just now", async () => {
    const { onPlay } = renderMenu();
    await userEvent.click(row("gameContextMenu::playGame"));
    expect(onPlay).toHaveBeenCalledOnce();
  });

  it.each([
    ["it can't be played just now", { isPlayDisabled: true }],
    ["the game's folder isn't known", { discovery: undefined }],
  ])("turns Play off while %s", (_case, props) => {
    renderMenu(props);
    expect(row("gameContextMenu::playGame")).toBeDisabled();
  });
});

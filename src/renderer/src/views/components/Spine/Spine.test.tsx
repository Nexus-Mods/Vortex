import { render, screen } from "@testing-library/react";
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

const spine = vi.hoisted(() => ({
  selection: { type: "home" },
  knownGames: [] as Array<{ id: string; name: string }>,
  discovered: {} as Record<string, { path?: string; hidden?: boolean }>,
  profiles: {} as Record<string, { gameId: string }>,
}));

vi.mock("./SpineContext", () => ({
  useSpineContext: () => ({
    selection: spine.selection,
    selectGame: vi.fn(),
    selectGlobalPage: vi.fn(),
    selectHome: vi.fn(),
  }),
}));
vi.mock("../../../util/selectors", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  discovered: () => spine.discovered,
  knownGames: () => spine.knownGames,
  profiles: () => spine.profiles,
}));
vi.mock("react-redux", () => ({
  useSelector: (selector: (state: unknown) => unknown) => selector({}),
}));
vi.mock("./download_button/DownloadButton", () => ({ DownloadButton: () => null }));
vi.mock("./notifications/Notifications", () => ({ Notifications: () => null }));
vi.mock("./GameButton", () => ({
  GameButton: ({ title }: { title: string }) => <button aria-label={title} data-testid="game" />,
}));

import { Spine } from "./Spine";

describe("Spine", () => {
  afterEach(() => {
    spine.knownGames = [];
    spine.discovered = {};
    spine.profiles = {};
  });

  it("lists managed games by name, not in the order their extensions registered them", () => {
    spine.knownGames = [
      { id: "witcher3", name: "The Witcher 3" },
      { id: "skyrimse", name: "Skyrim Special Edition" },
      { id: "baldursgate3", name: "Baldur's Gate 3" },
    ];
    spine.discovered = {
      witcher3: { path: "C:/Games/Witcher3" },
      skyrimse: { path: "C:/Games/Skyrim" },
      baldursgate3: { path: "C:/Games/BG3" },
    };
    spine.profiles = {
      a: { gameId: "witcher3" },
      b: { gameId: "skyrimse" },
      c: { gameId: "baldursgate3" },
    };

    render(<Spine />);

    expect(
      screen.getAllByTestId("game").map((button) => button.getAttribute("aria-label")),
    ).toEqual(["Baldur's Gate 3", "Skyrim Special Edition", "The Witcher 3"]);
  });

  it("does not cancel the page zoom, so the spine scales with the rest of the content", () => {
    render(<Spine />);
    expect(screen.getByTestId("spine").style.zoom).toBe("");
  });

  it("fills the home icon only while home is open", () => {
    const homeSymbol = () => screen.getByTestId("spine").querySelector('[data-symbol="home"]');

    spine.selection = { type: "home" };
    const { unmount } = render(<Spine />);
    expect(homeSymbol()).toHaveStyle({ fontVariationSettings: '"FILL" 1' });
    unmount();

    spine.selection = { type: "global-page" };
    render(<Spine />);
    expect(homeSymbol()).toHaveStyle({ fontVariationSettings: '"FILL" 0' });
  });
});

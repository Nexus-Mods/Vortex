import { render, screen } from "@testing-library/react";
import { VortexGameId } from "@vortex/shared";
import React from "react";
import { DndProvider } from "react-dnd";
import { HTML5Backend } from "react-dnd-html5-backend";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { setSpineGameOrder } from "@/extensions/settings_interface/actions/interface";

const spine = vi.hoisted(() => ({ selection: { type: "home" } }));
const games = vi.hoisted(() => ({
  known: [] as Array<{ id: VortexGameId; name: string }>,
  discovered: {} as Record<VortexGameId, { path: string }>,
  profiles: {} as Record<string, { id: string; gameId: VortexGameId }>,
}));
const store = vi.hoisted(() => ({
  spineGameOrder: undefined as VortexGameId[] | undefined,
  dispatch: vi.fn(),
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
  discovered: () => games.discovered,
  knownGames: () => games.known,
  profiles: () => games.profiles,
}));
vi.mock("react-redux", () => ({
  useSelector: (selector: (state: unknown) => unknown) =>
    selector({ settings: { interface: { spineGameOrder: store.spineGameOrder } } }),
  useDispatch: () => store.dispatch,
}));
vi.mock("./utils", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getGameImageUrls: (game: { id: string }) => ({ cacheKey: game.id, sources: [] }),
  useGameImage: () => ({ src: "", exhausted: true, onError: vi.fn(), onLoad: vi.fn() }),
}));
vi.mock("./download_button/DownloadButton", () => ({ DownloadButton: () => null }));
vi.mock("./play_game/usePlayGame.hook", () => ({
  usePlayGame: () => ({ playGame: vi.fn(), isPlayDisabled: () => false, cancelPlay: vi.fn() }),
}));
vi.mock("./game_context_menu/GameContextMenu", () => ({ GameContextMenu: () => null }));
vi.mock("./notifications/Notifications", () => ({ Notifications: () => null }));

import { Spine as SpineView } from "./Spine";

const Spine = () => (
  <DndProvider backend={HTML5Backend}>
    <SpineView />
  </DndProvider>
);

const manage = (...rawIds: string[]) => {
  const ids = rawIds.map(VortexGameId);
  games.known = ids.map((id) => ({ id, name: `Game ${id}` }));
  games.discovered = Object.fromEntries(ids.map((id) => [id, { path: `/games/${id}` }]));
  games.profiles = Object.fromEntries(
    ids.map((id) => [`${id}-profile`, { id: `${id}-profile`, gameId: id }]),
  );
};

const gameNames = () =>
  screen
    .getAllByRole("button", { name: /^Game / })
    .map((button) => button.getAttribute("aria-label"));

describe("Spine", () => {
  beforeEach(() => {
    manage();
    store.spineGameOrder = undefined;
    store.dispatch.mockClear();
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

  it("shows games in the order the user saved", () => {
    manage("a", "b", "c");
    store.spineGameOrder = ["c", "a", "b"].map(VortexGameId);
    render(<Spine />);
    expect(gameNames()).toEqual(["Game c", "Game a", "Game b"]);
    expect(store.dispatch).not.toHaveBeenCalled();
  });

  it("saves today's order the first time it shows games", () => {
    manage("a", "b", "c");
    render(<Spine />);
    expect(gameNames()).toEqual(["Game a", "Game b", "Game c"]);
    expect(store.dispatch).toHaveBeenCalledWith(
      setSpineGameOrder(["a", "b", "c"].map(VortexGameId)),
    );
  });
});

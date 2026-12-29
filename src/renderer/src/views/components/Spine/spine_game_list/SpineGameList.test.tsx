import { readFileSync } from "node:fs";
import path from "node:path";

import { act, createEvent, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { VortexGameId } from "@vortex/shared";
import { createInstance } from "i18next";
import React, { useState } from "react";
import { DndProvider } from "react-dnd";
import { HTML5Backend } from "react-dnd-html5-backend";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { IGameStored } from "@/types/IState";

// The real English strings, so the announcement reads as a user hears it.
const { t } = vi.hoisted(() => ({ t: { current: (key: string) => key } }));
vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useTranslation: () => ({ t: t.current }),
}));

vi.mock("@/views/components/Spine/utils", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getGameImageUrls: (game: { id: string }) => ({ cacheKey: game.id, sources: [] }),
  useGameImage: () => ({ src: "", exhausted: true, onError: vi.fn(), onLoad: vi.fn() }),
}));

import {
  type ISpineGame,
  moveSpineGame,
  sortBySavedOrder,
} from "@/views/components/Spine/game_order/gameOrder.util";

import { SpineGameList } from "./SpineGameList";

const english = createInstance();
void english.init({
  initImmediate: false,
  // The app's separators (src/renderer/src/util/i18n.ts), which a namespaced key has to override.
  nsSeparator: ":::",
  keySeparator: "::",
  lng: "en",
  resources: {
    en: {
      gamemode_management: JSON.parse(
        readFileSync(
          path.resolve(__dirname, "../../../../../../../locales/en/gamemode_management.json"),
          "utf8",
        ),
      ),
    },
  },
});
t.current = english.t.bind(english) as (key: string) => string;

const ICON = 48;
const STEP = 60;

const games: ISpineGame[] = ["a", "b", "c"].map((id) => ({
  gameId: VortexGameId(id),
  game: { id, name: `Game ${id}` } as IGameStored,
}));

// jsdom has no layout: stack the icons STEP apart, each ICON tall.
function layOutIcons() {
  return vi
    .spyOn(HTMLElement.prototype, "getBoundingClientRect")
    .mockImplementation(function (this: HTMLElement) {
      const index =
        this.dataset.spineGame === undefined ? 0 : [...this.parentElement!.children].indexOf(this);
      return {
        top: index * STEP,
        height: ICON,
        bottom: index * STEP + ICON,
        left: 0,
        right: ICON,
        width: ICON,
        x: 0,
        y: index * STEP,
        toJSON: () => ({}),
      };
    });
}

function dataTransfer() {
  return {
    dropEffect: "move",
    effectAllowed: "all",
    files: [],
    items: [],
    types: [],
    setData: vi.fn(),
    getData: vi.fn(),
    setDragImage: vi.fn(),
    clearData: vi.fn(),
  };
}

function renderList() {
  const onContextMenu = vi.fn();
  const onMove = vi.fn();
  const onSelect = vi.fn();
  render(
    <DndProvider backend={HTML5Backend}>
      <SpineGameList
        activeGameId={undefined}
        discovered={{}}
        games={games}
        onContextMenu={onContextMenu}
        onMove={onMove}
        onSelect={onSelect}
      >
        <button type="button">Add game</button>
      </SpineGameList>
    </DndProvider>,
  );
  return { onContextMenu, onMove, onSelect };
}

/** A list whose moves really reorder it, as the spine's saved order does. */
function renderReorderableList() {
  const onMove = vi.fn();
  const Reorderable = () => {
    const [shown, setShown] = useState(games);
    return (
      <SpineGameList
        activeGameId={undefined}
        discovered={{}}
        games={shown}
        onContextMenu={vi.fn()}
        onMove={(gameId, beforeId) => {
          onMove(gameId, beforeId);
          setShown((current) =>
            sortBySavedOrder(
              current,
              moveSpineGame(
                current.map((entry) => entry.gameId),
                gameId,
                beforeId,
              ),
            ),
          );
        }}
        onSelect={vi.fn()}
      />
    );
  };
  render(
    <DndProvider backend={HTML5Backend}>
      <Reorderable />
    </DndProvider>,
  );
  return { onMove };
}

// Focusing opens the game's tooltip, a state update.
const focusGame = (name: string) => act(() => screen.getByRole("button", { name }).focus());

const gameNames = () =>
  screen.getAllByRole("button").map((button) => button.getAttribute("aria-label"));

// jsdom has no DragEvent: its drag events are plain Events without a cursor position.
function fireDrag(
  type: "dragStart" | "dragEnter" | "dragOver" | "drop" | "dragEnd",
  node: Element,
  transfer: ReturnType<typeof dataTransfer>,
  clientY = 0,
) {
  const event = createEvent[type](node, { dataTransfer: transfer });
  Object.defineProperties(event, { clientX: { value: 0 }, clientY: { value: clientY } });
  fireEvent(node, event);
}

// react-dnd shares one drag manager across providers, so every drag has to end.
function startDrag(name: string, cursorY: number, over = screen.getByTestId("spine-game-list")) {
  const transfer = dataTransfer();
  const source = screen.getByRole("button", { name }).parentElement!;
  const list = over;
  fireDrag("dragStart", source, transfer, cursorY);
  fireDrag("dragEnter", list, transfer, cursorY);
  fireDrag("dragOver", list, transfer, cursorY);
  return {
    drop: () => {
      fireDrag("drop", list, transfer, cursorY);
      fireDrag("dragEnd", source, transfer, cursorY);
    },
  };
}

describe("SpineGameList", () => {
  let layout: ReturnType<typeof layOutIcons>;
  beforeEach(() => {
    layout = layOutIcons();
  });
  afterEach(() => {
    layout.mockRestore();
  });

  it("shows one line where the dragged game will land", () => {
    renderList();
    const dragging = startDrag("Game c", 10);
    expect(screen.getAllByTestId("spine-drop-indicator")).toHaveLength(1);
    dragging.drop();
  });

  it("moves the game to where it is dropped, without opening it", () => {
    const { onMove, onSelect } = renderList();
    startDrag("Game c", 10).drop();
    expect(onMove).toHaveBeenCalledWith(VortexGameId("c"), VortexGameId("a"));
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("moves a game to the bottom when dropped below the last one", () => {
    const { onMove } = renderList();
    startDrag("Game a", 3 * STEP).drop();
    expect(onMove).toHaveBeenCalledWith(VortexGameId("a"), undefined);
  });

  it("moves a game to the bottom when dropped on what comes after the games", () => {
    const { onMove } = renderList();
    startDrag("Game a", 4 * STEP, screen.getByRole("button", { name: "Add game" })).drop();
    expect(onMove).toHaveBeenCalledWith(VortexGameId("a"), undefined);
  });

  it("shows no line and moves nothing when dropped where it started", () => {
    const { onMove } = renderList();
    const dragging = startDrag("Game b", STEP + ICON / 2 - 1);
    expect(screen.queryByTestId("spine-drop-indicator")).toBeNull();
    dragging.drop();
    expect(onMove).not.toHaveBeenCalled();
  });

  it("moves the focused game down with Alt+ArrowDown and keeps focus on it", async () => {
    const { onMove } = renderReorderableList();
    const user = userEvent.setup();
    focusGame("Game a");
    await user.keyboard("{Alt>}{ArrowDown}{/Alt}");
    expect(onMove).toHaveBeenCalledWith(VortexGameId("a"), VortexGameId("c"));
    expect(gameNames()).toEqual(["Game b", "Game a", "Game c"]);
    expect(screen.getByRole("button", { name: "Game a" })).toHaveFocus();
    expect(screen.getByRole("status")).toHaveTextContent("Moved Game a to position 2 of 3");
  });

  it("moves the focused game up with Alt+ArrowUp, and to the bottom with Alt+ArrowDown", async () => {
    const { onMove } = renderReorderableList();
    const user = userEvent.setup();
    focusGame("Game c");
    await user.keyboard("{Alt>}{ArrowUp}{/Alt}");
    expect(onMove).toHaveBeenLastCalledWith(VortexGameId("c"), VortexGameId("b"));
    await user.keyboard("{Alt>}{ArrowDown}{/Alt}");
    expect(onMove).toHaveBeenLastCalledWith(VortexGameId("c"), undefined);
    expect(gameNames()).toEqual(["Game a", "Game b", "Game c"]);
    expect(screen.getByRole("status")).toHaveTextContent("Moved Game c to position 3 of 3");
  });

  it("asks for the right-clicked game's menu at the cursor, without opening the game", () => {
    const { onContextMenu, onSelect } = renderList();
    fireEvent.contextMenu(screen.getByRole("button", { name: "Game b" }), {
      clientX: 12,
      clientY: 34,
    });
    expect(onContextMenu).toHaveBeenCalledWith(
      VortexGameId("b"),
      expect.objectContaining({ x: 12, y: 34 }),
    );
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("does nothing past either end, or without Alt", async () => {
    const { onMove } = renderReorderableList();
    const user = userEvent.setup();
    focusGame("Game a");
    await user.keyboard("{Alt>}{ArrowUp}{/Alt}");
    await user.keyboard("{ArrowDown}");
    focusGame("Game c");
    await user.keyboard("{Alt>}{ArrowDown}{/Alt}");
    expect(onMove).not.toHaveBeenCalled();
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });
});

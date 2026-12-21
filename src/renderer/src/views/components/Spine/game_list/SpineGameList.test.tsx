import { createEvent, fireEvent, render, screen } from "@testing-library/react";
import { VortexGameId } from "@vortex/shared";
import React from "react";
import { DndProvider } from "react-dnd";
import { HTML5Backend } from "react-dnd-html5-backend";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { IGameStored } from "@/types/IState";

vi.mock("../utils", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getGameImageUrls: (game: { id: string }) => ({ cacheKey: game.id, sources: [] }),
  useGameImage: () => ({ src: "", exhausted: true, onError: vi.fn(), onLoad: vi.fn() }),
}));

import { SpineGameList } from "./SpineGameList";

const ICON = 48;
const STEP = 60;

const games = ["a", "b", "c"].map((id) => ({ id, name: `Game ${id}` }) as IGameStored);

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
  const onMove = vi.fn();
  const onSelect = vi.fn();
  render(
    <DndProvider backend={HTML5Backend}>
      <SpineGameList
        activeGameId={undefined}
        discovered={{}}
        games={games}
        onMove={onMove}
        onSelect={onSelect}
      />
    </DndProvider>,
  );
  return { onMove, onSelect };
}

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
function startDrag(name: string, cursorY: number) {
  const transfer = dataTransfer();
  const source = screen.getByRole("button", { name }).parentElement!;
  const list = screen.getByTestId("spine-game-list");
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

  it("shows no line and moves nothing when dropped where it started", () => {
    const { onMove } = renderList();
    const dragging = startDrag("Game b", STEP + ICON / 2 - 1);
    expect(screen.queryByTestId("spine-drop-indicator")).toBeNull();
    dragging.drop();
    expect(onMove).not.toHaveBeenCalled();
  });
});

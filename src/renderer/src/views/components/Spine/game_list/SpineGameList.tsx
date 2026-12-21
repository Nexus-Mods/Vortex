import { VortexGameId } from "@vortex/shared";
import React, { type FC, useCallback, useRef, useState } from "react";
import { useDragLayer, useDrop } from "react-dnd";

import type { IDiscoveryResult, IGameStored } from "@/types/IState";

import { dropSlot } from "../game_order/gameOrder.util";
import { DraggableGame, type IDraggedGame, SPINE_GAME } from "./DraggableGame";

interface ISpineGameListProps {
  activeGameId: VortexGameId | undefined;
  discovered: { [gameId: string]: IDiscoveryResult };
  games: IGameStored[];
  onMove: (gameId: VortexGameId, beforeId: VortexGameId | undefined) => void;
  onSelect: (gameId: VortexGameId) => void;
}

/** A drop that would leave the game where it is. */
const staysPut = (item: IDraggedGame, slot: number) =>
  slot === item.index || slot === item.index + 1;

/** The spine's games, which the user can drag into their own order. */
export const SpineGameList: FC<ISpineGameListProps> = ({
  activeGameId,
  discovered,
  games,
  onMove,
  onSelect,
}) => {
  const listRef = useRef<HTMLDivElement | null>(null);
  const [slot, setSlot] = useState<number | undefined>();
  const isDragging = useDragLayer((monitor) => monitor.isDragging());

  const slotAt = (cursorY: number) => {
    const icons = listRef.current?.querySelectorAll<HTMLElement>("[data-spine-game]") ?? [];
    const midpoints = [...icons].map((icon) => {
      const { top, height } = icon.getBoundingClientRect();
      return top + height / 2;
    });
    return dropSlot(midpoints, cursorY);
  };

  const [{ isOver }, drop] = useDrop<IDraggedGame, void, { isOver: boolean }>(
    {
      accept: SPINE_GAME,
      hover: (item, monitor) => {
        const cursor = monitor.getClientOffset();
        if (cursor !== null) {
          const next = slotAt(cursor.y);
          setSlot(staysPut(item, next) ? undefined : next);
        }
      },
      drop: (item, monitor) => {
        const cursor = monitor.getClientOffset();
        setSlot(undefined);
        if (cursor === null) {
          return;
        }
        const target = slotAt(cursor.y);
        if (!staysPut(item, target)) {
          const before = games[target];
          onMove(item.gameId, before === undefined ? undefined : VortexGameId(before.id));
        }
      },
      collect: (monitor) => ({ isOver: monitor.isOver() }),
    },
    [games, onMove],
  );

  const clearSlot = useCallback(() => setSlot(undefined), []);

  const shownSlot = isOver ? slot : undefined;

  return (
    <div
      className="flex flex-col gap-y-3"
      data-testid="spine-game-list"
      ref={(node) => {
        listRef.current = node;
        drop(node);
      }}
    >
      {games.map((game, index) => (
        <DraggableGame
          discovery={discovered[game.id]}
          dropEdge={
            shownSlot === index
              ? "before"
              : shownSlot === games.length && index === games.length - 1
                ? "after"
                : undefined
          }
          game={game}
          index={index}
          isActive={activeGameId === game.id}
          key={game.id}
          tooltipDisabled={isDragging}
          onDragEnd={clearSlot}
          onSelect={onSelect}
        />
      ))}
    </div>
  );
};

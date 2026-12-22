import type { VortexGameId } from "@vortex/shared";
import React, { type FC, useCallback, useEffect, useRef, useState } from "react";
import { type DropTargetMonitor, useDragLayer, useDrop } from "react-dnd";
import { useTranslation } from "react-i18next";

import type { ISettingsGameMode } from "@/types/IState";
import {
  dropSlot,
  type ISpineGame,
  type MoveSpineGame,
} from "@/views/components/Spine/game_order/gameOrder.util";
import { formatGameDisplayName } from "@/views/components/Spine/utils";

import { DraggableGame, type IDraggedGame, SPINE_GAME } from "./DraggableGame";

interface ISpineGameListProps {
  activeGameId: VortexGameId | undefined;
  discovered: ISettingsGameMode["discovered"];
  games: ISpineGame[];
  onMove: MoveSpineGame;
  onSelect: (gameId: VortexGameId) => void;
}

/** Children go after the games; a drop on or below them moves the game to the bottom. */
export const SpineGameList: FC<React.PropsWithChildren<ISpineGameListProps>> = ({
  activeGameId,
  children,
  discovered,
  games,
  onMove,
  onSelect,
}) => {
  const { t } = useTranslation(["gamemode_management"]);
  const listRef = useRef<HTMLDivElement | null>(null);
  const [slot, setSlot] = useState<number | undefined>();
  const [announcement, setAnnouncement] = useState("");
  const movedByKey = useRef<VortexGameId | undefined>(undefined);
  const isDragging = useDragLayer(
    (monitor) => monitor.isDragging() && monitor.getItemType() === SPINE_GAME,
  );

  const gameIcons = () => [
    ...(listRef.current?.querySelectorAll<HTMLElement>("[data-spine-game]") ?? []),
  ];

  const moveToSlot = (gameId: VortexGameId, slot: number) => {
    onMove(gameId, games[slot]?.gameId);
  };

  const slotAt = (cursorY: number) => {
    const midpoints = gameIcons().map((icon) => {
      const { top, height } = icon.getBoundingClientRect();
      return top + height / 2;
    });
    return dropSlot(midpoints, cursorY);
  };

  /** Where a drop at the cursor would move the game, or undefined when it would stay put. */
  const targetSlot = (item: IDraggedGame, monitor: DropTargetMonitor) => {
    const cursor = monitor.getClientOffset();
    if (cursor === null) {
      return undefined;
    }
    const target = slotAt(cursor.y);
    return target === item.index || target === item.index + 1 ? undefined : target;
  };

  const [{ isOver }, drop] = useDrop<IDraggedGame, void, { isOver: boolean }>(
    {
      accept: SPINE_GAME,
      hover: (item, monitor) => setSlot(targetSlot(item, monitor)),
      drop: (item, monitor) => {
        setSlot(undefined);
        const target = targetSlot(item, monitor);
        if (target !== undefined) {
          moveToSlot(item.gameId, target);
        }
      },
      collect: (monitor) => ({ isOver: monitor.isOver() }),
    },
    [games, onMove],
  );

  const clearSlot = useCallback(() => setSlot(undefined), []);

  const moveByKey = useCallback(
    (gameId: VortexGameId, offset: -1 | 1) => {
      const from = games.findIndex((entry) => entry.gameId === gameId);
      const to = from + offset;
      if (from === -1 || to < 0 || to >= games.length) {
        return;
      }
      movedByKey.current = gameId;
      moveToSlot(gameId, offset < 0 ? to : to + 1);
      setAnnouncement(
        t("gamemode_management:spine.gameMoved", {
          nsSeparator: ":",
          keySeparator: ".",
          game: formatGameDisplayName(games[from].game.name),
          position: to + 1,
          total: games.length,
        }),
      );
    },
    [games, onMove, t],
  );

  // Reordering moves the game's element, which drops focus in Chromium.
  useEffect(() => {
    const gameId = movedByKey.current;
    movedByKey.current = undefined;
    gameIcons()
      .find((icon) => icon.dataset.spineGame === gameId)
      ?.querySelector("button")
      ?.focus();
  }, [games]);

  const shownSlot = isOver ? slot : undefined;
  const dropEdgeAt = (index: number) => {
    if (shownSlot === index) {
      return "before";
    }
    return shownSlot === games.length && index === games.length - 1 ? "after" : undefined;
  };

  return (
    <>
      <div
        className="flex min-h-full flex-col gap-y-3 pb-6"
        data-testid="spine-game-list"
        ref={(node) => {
          listRef.current = node;
          drop(node);
        }}
      >
        {games.map(({ gameId, game }, index) => (
          <DraggableGame
            discovery={discovered[gameId]}
            dropEdge={dropEdgeAt(index)}
            game={game}
            gameId={gameId}
            index={index}
            isActive={activeGameId === gameId}
            key={gameId}
            tooltipDisabled={isDragging}
            onDragEnd={clearSlot}
            onKeyMove={moveByKey}
            onSelect={onSelect}
          />
        ))}

        {children}
      </div>

      <div className="sr-only" role="status">
        {announcement}
      </div>
    </>
  );
};

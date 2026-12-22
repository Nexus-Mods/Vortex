import { VortexGameId } from "@vortex/shared";
import React, { type FC, useCallback, useEffect, useRef, useState } from "react";
import { useDragLayer, useDrop } from "react-dnd";
import { useTranslation } from "react-i18next";

import type { IGameStored, ISettingsGameMode } from "@/types/IState";

import { dropSlot } from "../game_order/gameOrder.util";
import { formatGameDisplayName } from "../utils";
import { DraggableGame, type IDraggedGame, SPINE_GAME } from "./DraggableGame";

interface ISpineGameListProps {
  activeGameId: VortexGameId | undefined;
  discovered: ISettingsGameMode["discovered"];
  games: IGameStored[];
  onMove: (gameId: VortexGameId, beforeId: VortexGameId | undefined) => void;
  onSelect: (gameId: VortexGameId) => void;
}

/** A drop that would leave the game where it is. */
const staysPut = (item: IDraggedGame, slot: number) =>
  slot === item.index || slot === item.index + 1;

/**
 * The spine's games, which the user can drag into their own order. Children come after the games,
 * and a drop on them or below them moves the game to the bottom.
 */
export const SpineGameList: FC<React.PropsWithChildren<ISpineGameListProps>> = ({
  activeGameId,
  children,
  discovered,
  games,
  onMove,
  onSelect,
}) => {
  const { t } = useTranslation(["common"]);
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
    const before = games[slot];
    onMove(gameId, before === undefined ? undefined : VortexGameId(before.id));
  };

  const slotAt = (cursorY: number) => {
    const midpoints = gameIcons().map((icon) => {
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
      const from = games.findIndex((game) => game.id === gameId);
      const to = from + offset;
      if (from === -1 || to < 0 || to >= games.length) {
        return;
      }
      movedByKey.current = gameId;
      moveToSlot(gameId, offset < 0 ? to : to + 1);
      setAnnouncement(
        t("common:spine.gameMoved", {
          nsSeparator: ":",
          keySeparator: ".",
          game: formatGameDisplayName(games[from].name),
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
        {games.map((game, index) => (
          <DraggableGame
            discovery={discovered[game.id]}
            dropEdge={dropEdgeAt(index)}
            game={game}
            index={index}
            isActive={activeGameId === game.id}
            key={game.id}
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

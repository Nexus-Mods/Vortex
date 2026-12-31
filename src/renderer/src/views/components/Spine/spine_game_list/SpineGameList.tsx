import type { VortexGameId } from "@vortex/shared";
import React, { type FC, useRef } from "react";
import { useDragLayer } from "react-dnd";

import type { ISettingsGameMode } from "@/types/IState";
import type { IContextMenuPosition } from "@/ui/components/context_menu/ContextMenu";
import type { ISpineGame, MoveSpineGame } from "@/views/components/Spine/game_order/gameOrder.util";

import { DraggableGame, SPINE_GAME } from "./DraggableGame";
import { useDropSlot } from "./useDropSlot.hook";
import { useKeyboardMove } from "./useKeyboardMove.hook";

interface ISpineGameListProps {
  activeGameId: VortexGameId | undefined;
  discovered: ISettingsGameMode["discovered"];
  games: ISpineGame[];
  /** A right-click on a game, and where to open its menu. */
  onContextMenu: (gameId: VortexGameId, position: IContextMenuPosition) => void;
  onMove: MoveSpineGame;
  onSelect: (gameId: VortexGameId) => void;
}

/** Children go after the games; a drop on or below them moves the game to the bottom. */
export const SpineGameList: FC<React.PropsWithChildren<ISpineGameListProps>> = ({
  activeGameId,
  children,
  discovered,
  games,
  onContextMenu,
  onMove,
  onSelect,
}) => {
  const listRef = useRef<HTMLDivElement | null>(null);
  const { drop, dropEdgeAt, clearSlot } = useDropSlot(games, onMove, listRef);
  const { moveByKey, announcement } = useKeyboardMove(games, onMove, listRef);
  const isDragging = useDragLayer(
    (monitor) => monitor.isDragging() && monitor.getItemType() === SPINE_GAME,
  );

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
            onContextMenu={onContextMenu}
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

import type { VortexGameId } from "@vortex/shared";
import React, { type FC } from "react";
import { useDrag } from "react-dnd";

import type { IDiscoveryResult, IGameStored } from "@/types/IState";
import {
  contextMenuPosition,
  type IContextMenuPosition,
} from "@/ui/components/context_menu/ContextMenu";
import { joinClasses } from "@/ui/utils/joinClasses";
import type { MoveOffset } from "@/views/components/Spine/game_order/gameOrder.util";
import { GameButton } from "@/views/components/Spine/GameButton";
import { formatGameDisplayName, getGameImageUrls } from "@/views/components/Spine/utils";

export const SPINE_GAME = "spine-game";

/** The game icons in a list, top to bottom. */
export const gameIconsIn = (list: HTMLElement | null): HTMLElement[] => [
  ...(list?.querySelectorAll<HTMLElement>("[data-spine-game]") ?? []),
];

export interface IDraggedGame {
  gameId: VortexGameId;
  index: number;
}

interface IDraggableGameProps {
  discovery: IDiscoveryResult | undefined;
  dropEdge?: "before" | "after";
  game: IGameStored;
  gameId: VortexGameId;
  index: number;
  isActive: boolean;
  tooltipDisabled: boolean;
  onContextMenu: (gameId: VortexGameId, position: IContextMenuPosition) => void;
  onDragEnd: () => void;
  /** Alt+ArrowUp or Alt+ArrowDown on the game. */
  onKeyMove: (gameId: VortexGameId, offset: MoveOffset) => void;
  onSelect: (gameId: VortexGameId) => void;
}

const KEY_OFFSETS: Partial<Record<string, MoveOffset>> = { ArrowUp: -1, ArrowDown: 1 };

export const DraggableGame: FC<IDraggableGameProps> = ({
  discovery,
  dropEdge,
  game,
  gameId,
  index,
  isActive,
  tooltipDisabled,
  onContextMenu,
  onDragEnd,
  onKeyMove,
  onSelect,
}) => {
  const [{ isDragging }, drag] = useDrag<IDraggedGame, void, { isDragging: boolean }>(
    {
      type: SPINE_GAME,
      item: { gameId, index },
      collect: (monitor) => ({ isDragging: monitor.isDragging() }),
      end: onDragEnd,
    },
    [gameId, index, onDragEnd],
  );

  const { cacheKey, sources, preferred } = getGameImageUrls(game, discovery);

  return (
    <div
      className={joinClasses("relative w-12 shrink-0", { "opacity-40": isDragging })}
      data-spine-game={gameId}
      ref={drag}
    >
      {dropEdge !== undefined && (
        <span
          aria-hidden
          className={joinClasses(
            "pointer-events-none absolute inset-x-0 h-0.5 rounded-full bg-primary-moderate",
            { "-top-1.75": dropEdge === "before", "-bottom-1.75": dropEdge === "after" },
          )}
          data-testid="spine-drop-indicator"
        />
      )}

      <GameButton
        cacheKey={cacheKey}
        isActive={isActive}
        preferred={preferred}
        sources={sources}
        store={discovery?.store}
        title={formatGameDisplayName(game.name)}
        aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
        tooltipDisabled={tooltipDisabled}
        onClick={() => onSelect(gameId)}
        onContextMenu={(event) => {
          event.preventDefault();
          onContextMenu(gameId, contextMenuPosition(event));
        }}
        onKeyDown={(event) => {
          const offset = KEY_OFFSETS[event.key];
          if (
            offset !== undefined &&
            event.altKey &&
            !event.ctrlKey &&
            !event.metaKey &&
            !event.shiftKey
          ) {
            event.preventDefault();
            onKeyMove(gameId, offset);
          }
        }}
      />
    </div>
  );
};

import { VortexGameId } from "@vortex/shared";
import React, { type FC } from "react";
import { useDrag } from "react-dnd";

import type { IDiscoveryResult, IGameStored } from "@/types/IState";
import { joinClasses } from "@/ui/utils/joinClasses";

import { GameButton } from "../GameButton";
import { formatGameDisplayName, getGameImageUrls } from "../utils";

export const SPINE_GAME = "spine-game";

export interface IDraggedGame {
  gameId: VortexGameId;
  index: number;
}

interface IDraggableGameProps {
  discovery: IDiscoveryResult | undefined;
  dropEdge?: "before" | "after";
  game: IGameStored;
  index: number;
  isActive: boolean;
  tooltipDisabled: boolean;
  onDragEnd: () => void;
  onSelect: (gameId: VortexGameId) => void;
}

const DropLine: FC<{ edge: "before" | "after" }> = ({ edge }) => (
  <span
    aria-hidden
    className={joinClasses(
      "pointer-events-none absolute inset-x-0 h-0.5 rounded-full bg-primary-moderate",
      { "-top-1.75": edge === "before", "-bottom-1.75": edge === "after" },
    )}
    data-testid="spine-drop-indicator"
  />
);

export const DraggableGame: FC<IDraggableGameProps> = ({
  discovery,
  dropEdge,
  game,
  index,
  isActive,
  tooltipDisabled,
  onDragEnd,
  onSelect,
}) => {
  const gameId = VortexGameId(game.id);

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
      data-spine-game
      ref={drag}
    >
      {dropEdge !== undefined && <DropLine edge={dropEdge} />}

      <GameButton
        cacheKey={cacheKey}
        isActive={isActive}
        preferred={preferred}
        sources={sources}
        store={discovery?.store}
        title={formatGameDisplayName(game.name)}
        tooltipDisabled={tooltipDisabled}
        onClick={() => onSelect(gameId)}
      />
    </div>
  );
};

import { type RefObject, useCallback, useState } from "react";
import { type ConnectDropTarget, type DropTargetMonitor, useDrop } from "react-dnd";

import {
  dropSlot,
  type ISpineGame,
  type MoveSpineGame,
} from "@/views/components/Spine/game_order/gameOrder.util";

import { gameIconsIn, type IDraggedGame, SPINE_GAME } from "./DraggableGame";

type DropEdge = "before" | "after" | undefined;

/** Where the dragged game would land in the list, and the drop that moves it there. */
export function useDropSlot(
  games: ISpineGame[],
  onMove: MoveSpineGame,
  listRef: RefObject<HTMLElement | null>,
): { drop: ConnectDropTarget; dropEdgeAt: (index: number) => DropEdge; clearSlot: () => void } {
  const [slot, setSlot] = useState<number | undefined>();

  /** Where a drop at the cursor would move the game, or undefined when it would stay put. */
  const targetSlot = (item: IDraggedGame, monitor: DropTargetMonitor) => {
    const cursor = monitor.getClientOffset();
    if (cursor === null) {
      return undefined;
    }
    const midpoints = gameIconsIn(listRef.current).map((icon) => {
      const { top, height } = icon.getBoundingClientRect();
      return top + height / 2;
    });
    const target = dropSlot(midpoints, cursor.y);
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
          onMove(item.gameId, games[target]?.gameId);
        }
      },
      collect: (monitor) => ({ isOver: monitor.isOver() }),
    },
    [games, onMove],
  );

  const clearSlot = useCallback(() => setSlot(undefined), []);

  const shownSlot = isOver ? slot : undefined;
  const dropEdgeAt = (index: number): DropEdge => {
    if (shownSlot === index) {
      return "before";
    }
    return shownSlot === games.length && index === games.length - 1 ? "after" : undefined;
  };

  return { drop, dropEdgeAt, clearSlot };
}

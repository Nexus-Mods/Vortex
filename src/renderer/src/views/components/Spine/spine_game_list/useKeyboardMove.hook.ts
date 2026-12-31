import type { VortexGameId } from "@vortex/shared";
import { type RefObject, useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import type {
  ISpineGame,
  MoveOffset,
  MoveSpineGame,
} from "@/views/components/Spine/game_order/gameOrder.util";
import { formatGameDisplayName } from "@/views/components/Spine/utils";

import { gameIconsIn } from "./DraggableGame";

/** Moves a game one place with the keyboard, keeps focus on it, and words the move for screen readers. */
export function useKeyboardMove(
  games: ISpineGame[],
  onMove: MoveSpineGame,
  listRef: RefObject<HTMLElement | null>,
): { moveByKey: (gameId: VortexGameId, offset: MoveOffset) => void; announcement: string } {
  const { t } = useTranslation(["gamemode_management"]);
  const [announcement, setAnnouncement] = useState("");
  const movedByKey = useRef<VortexGameId | undefined>(undefined);

  const moveByKey = useCallback(
    (gameId: VortexGameId, offset: MoveOffset) => {
      const from = games.findIndex((entry) => entry.gameId === gameId);
      const to = from + offset;
      if (from === -1 || to < 0 || to >= games.length) {
        return;
      }
      movedByKey.current = gameId;
      onMove(gameId, games[offset < 0 ? to : to + 1]?.gameId);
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
    gameIconsIn(listRef.current)
      .find((icon) => icon.dataset.spineGame === gameId)
      ?.querySelector("button")
      ?.focus();
  }, [games, listRef]);

  return { moveByKey, announcement };
}

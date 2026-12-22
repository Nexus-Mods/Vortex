import type { VortexGameId } from "@vortex/shared";
import { useCallback, useEffect, useMemo } from "react";
import { useDispatch, useSelector } from "react-redux";

import { setSpineGameOrder } from "@/extensions/settings_interface/actions/interface";
import { spineGameOrder } from "@/extensions/settings_interface/selectors";

import {
  type ISpineGame,
  type MoveSpineGame,
  moveSpineGame,
  reconcileSpineGameOrder,
  sortBySavedOrder,
} from "./gameOrder.util";

/** The spine's games in the saved order, which follows the games shown as they change. */
export function useSpineGameOrder(
  games: ISpineGame[],
  profiled: ReadonlySet<VortexGameId>,
): { games: ISpineGame[]; moveGame: MoveSpineGame } {
  const dispatch = useDispatch();
  const saved = useSelector(spineGameOrder);

  const order = useMemo(
    () =>
      reconcileSpineGameOrder(
        saved,
        games.map(({ gameId }) => gameId),
        profiled,
      ),
    [saved, games, profiled],
  );

  useEffect(() => {
    if (order !== undefined && order !== saved) {
      dispatch(setSpineGameOrder(order));
    }
  }, [dispatch, order, saved]);

  const moveGame = useCallback<MoveSpineGame>(
    (gameId, beforeId) => {
      const current = order ?? [];
      const moved = moveSpineGame(current, gameId, beforeId);
      if (moved !== current) {
        dispatch(setSpineGameOrder(moved));
      }
    },
    [dispatch, order],
  );

  const sorted = useMemo(() => sortBySavedOrder(games, order), [games, order]);

  return { games: sorted, moveGame };
}

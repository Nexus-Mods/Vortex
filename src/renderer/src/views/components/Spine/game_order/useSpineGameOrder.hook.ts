import { VortexGameId } from "@vortex/shared";
import { useEffect, useMemo } from "react";
import { useDispatch, useSelector } from "react-redux";

import { setSpineGameOrder } from "@/extensions/settings_interface/actions/interface";
import { spineGameOrder } from "@/extensions/settings_interface/selectors";

import { reconcileSpineGameOrder, sortBySavedOrder } from "./gameOrder.util";

/**
 * The spine's games in the user's order. Keeps the saved order in step with the games shown:
 * new ones go to the bottom, and a game with no profile left is forgotten.
 */
export function useSpineGameOrder<T extends { id: string }>(
  games: T[],
  profiled: ReadonlySet<VortexGameId>,
): T[] {
  const dispatch = useDispatch();
  const saved = useSelector(spineGameOrder);

  const order = useMemo(
    () =>
      reconcileSpineGameOrder(
        saved,
        games.map((game) => VortexGameId(game.id)),
        profiled,
      ),
    [saved, games, profiled],
  );

  useEffect(() => {
    if (order !== undefined && order !== saved) {
      dispatch(setSpineGameOrder(order));
    }
  }, [dispatch, order, saved]);

  return useMemo(() => sortBySavedOrder(games, order), [games, order]);
}

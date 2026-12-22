import type { VortexGameId } from "@vortex/shared";
import { useCallback, useEffect, useState } from "react";
import { useDispatch, useSelector } from "react-redux";

import { useMainContext } from "@/contexts";
import { useDeployMods } from "@/extensions/mod_management/hooks/useDeployMods.hook";
import type { IState } from "@/types/IState";
import { showError } from "@/util/message";
import { activeGameId, activeProfileId, nextProfileId, profileById } from "@/util/selectors";
import { type ShowErrorCallback, useTools } from "@/views/layout/menu/hooks/use_tools/useTools";

import { useSpineContext } from "../SpineContext";

/** A game being switched to, to be played once it's active. */
interface IPendingPlay {
  gameId: VortexGameId;
  /** The profile that was next when it was asked for, to tell when another one is. */
  previousNextId: string | undefined;
  /** Whether the switch to the game has started. */
  isSwitching: boolean;
  /**
   * Whether the game has been set up. Its profile is active a moment before that, and is
   * dropped again if the setup fails.
   */
  isSetUp: boolean;
}

/**
 * Plays any managed game, as the menu's Play button does the active one. Another game is
 * switched to first, and starts once it's set up. It doesn't start if that fails, or the switch
 * goes to some other game instead. The switch leaves the game's undeployed changes alone, but
 * launching asks about them, as it does for the active game.
 */
export const usePlayGame = () => {
  const { api } = useMainContext();
  const dispatch = useDispatch();
  const { selectGame } = useSpineContext();

  const onShowError: ShowErrorCallback = useCallback(
    (message, details, allowReport) => {
      showError(dispatch, message, details, { allowReport });
    },
    [dispatch],
  );
  const {
    gameId: toolsGameId,
    primaryStarter,
    isPrimaryRunning,
    exclusiveRunning,
    handlePlay,
  } = useTools(onShowError, api);
  const { isDeploying, isPurging } = useDeployMods();

  const activeGame = useSelector(activeGameId);
  const activeId = useSelector(activeProfileId);
  const nextId = useSelector(nextProfileId);
  const nextGame = useSelector((state: IState) =>
    nextId === undefined ? undefined : profileById(state, nextId)?.gameId,
  );

  const [pending, setPending] = useState<IPendingPlay | undefined>(undefined);

  useEffect(() => {
    const onActivated = (gameId: string) =>
      setPending((prev) => (prev?.gameId === gameId ? { ...prev, isSetUp: true } : prev));

    api.events.on("gamemode-activated", onActivated);
    return () => {
      api.events.removeListener("gamemode-activated", onActivated);
    };
  }, [api]);

  const isBusy = exclusiveRunning || isDeploying || isPurging;

  useEffect(() => {
    if (pending === undefined) {
      return;
    }

    if (nextGame !== pending.gameId) {
      // The switch failed, or went elsewhere. Until it starts, as while the user is still
      // choosing a profile, the next one is what it was.
      if (pending.isSwitching || nextId !== pending.previousNextId) {
        setPending(undefined);
      }
      return;
    }

    if (!pending.isSwitching) {
      setPending({ ...pending, isSwitching: true });
      return;
    }

    const isActive = activeId === nextId && toolsGameId === pending.gameId;
    if (isActive && pending.isSetUp && !isBusy) {
      setPending(undefined);
      handlePlay();
    }
  }, [pending, nextGame, nextId, activeId, toolsGameId, isBusy, handlePlay]);

  const playGame = useCallback(
    (gameId: VortexGameId) => {
      if (gameId === activeGame && activeId === nextId) {
        handlePlay();
        return;
      }

      setPending({ gameId, previousNextId: nextId, isSwitching: false, isSetUp: false });
      selectGame(gameId);
    },
    [activeGame, activeId, nextId, handlePlay, selectGame],
  );

  /** Whether the game can't be played just now. */
  const isPlayDisabled = (gameId: VortexGameId): boolean =>
    isBusy ||
    activeId !== nextId ||
    (gameId === activeGame && (isPrimaryRunning || primaryStarter === undefined));

  /** Forgets a game waiting to be played, once the user has gone for something else. */
  const cancelPlay = useCallback(() => setPending(undefined), []);

  return { playGame, isPlayDisabled, cancelPlay };
};

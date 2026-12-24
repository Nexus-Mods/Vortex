import type { GameStoreId, VortexGameId } from "@vortex/shared";
import { createAction } from "redux-act";

import { gameStoreIdFrom } from "@/util/gameStoreId";

import type { IDiscoveredTool } from "../../../types/IDiscoveredTool";
import type { IDiscoveryResult } from "../types/IDiscoveryResult";

/**
 * add info about a discovered game
 */
export const addDiscoveredGame = createAction(
  "ADD_DISCOVERED_GAME",
  (id: string, result: IDiscoveryResult) => ({
    id,
    // extensions dispatch this too, and a JS one can pass any string as the store
    result:
      result.store === undefined
        ? result
        : { ...result, store: gameStoreIdFrom(result.store, "addDiscoveredGame") },
  }),
);

// undiscover game that's no longer found
export const clearDiscoveredGame = createAction("UNDISCOVER_GAME", (id: string) => ({ id }));

/**
 * override the path of a game that's already been discovered
 */
export const setGamePath = createAction(
  "SET_GAME_PATH",
  (gameId: string, gamePath: string, store: GameStoreId | undefined, exePath: string) => ({
    gameId,
    gamePath,
    store: gameStoreIdFrom(store, "setGamePath"),
    exePath,
  }),
);

/**
 * add info about a discovered tool
 */
export const addDiscoveredTool = createAction(
  "ADD_DISCOVERED_TOOL",
  (gameId: string, toolId: string, result: IDiscoveredTool, manual: boolean) => ({
    gameId,
    toolId,
    result,
    manual,
  }),
);

/**
 * set visibility of a tool. Tools that have been added by the user will be removed entirely whereas
 * discovered tools (those where we have code to discover them) are merely hidden
 */
export const setToolVisible = createAction(
  "SET_TOOL_VISIBLE",
  (gameId: VortexGameId, toolId: string, visible: boolean) => ({
    gameId,
    toolId,
    visible,
  }),
);

/** Unlike setToolVisible this never deletes, since editing a built-in tool marks it custom too. */
export const hideBuiltInTool = createAction(
  "HIDE_BUILT_IN_TOOL",
  (gameId: VortexGameId, toolId: string) => ({ gameId, toolId }),
);

/**
 * change parameters for a game (i.e. call arguments, environment, ...)
 */
export const setGameParameters = createAction(
  "SET_GAME_PARAMETERS",
  (gameId: string, parameters: any) => ({ gameId, parameters }),
);

/**
 * hide or unhide a game
 */
export const setGameHidden = createAction("SET_GAME_HIDDEN", (gameId: string, hidden: boolean) => ({
  gameId,
  hidden,
}));

export const setGameSearchPaths = createAction("SET_GAME_SEARCH_PATHS", (paths: string[]) => paths);

export const setPickerLayout = createAction(
  "SET_GAMEPICKER_LAYOUT",
  (layout: "list" | "small" | "large") => ({ layout }),
);

export const setSortManaged = createAction("SET_SORT_MANAGED", (order: string) => order);
export const setSortUnmanaged = createAction("SET_SORT_UNMANAGED", (order: string) => order);
export const setSortDetected = createAction("SET_SORT_DETECTED", (order: string) => order);

/**
 * whether to show the experimental-support dialog before managing a Tier 0 game
 */
export const setConfirmTierZero = createAction(
  "SET_CONFIRM_TIER_ZERO",
  (confirm: boolean) => confirm,
);

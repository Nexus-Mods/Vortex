import type { VortexGameId } from "@vortex/shared";
import * as reduxAct from "redux-act";

import safeCreateAction from "../../../actions/safeCreateAction";

/**
 * change the user interface language
 */
export const setLanguage = safeCreateAction("SET_USER_LANGUAGE", (lang: string) => lang);

/**
 * enable or disable advanced mode
 */
export const setAdvancedMode = safeCreateAction("SET_ADVANCED_MODE", (advanced: boolean) => ({
  advanced,
}));

export const setProfilesVisible = safeCreateAction("SET_PROFILES_VISIBLE", (visible: boolean) => ({
  visible,
}));

export const setDesktopNotifications = safeCreateAction(
  "SET_DESKTOP_NOTIFICATIONS",
  (enabled: boolean) => enabled,
);

export const setHideTopLevelCategory = safeCreateAction(
  "SET_HIDE_TOPLEVEL_CATEGORY",
  (hide: boolean) => ({ hide }),
);

export const showUsageInstruction = safeCreateAction(
  "SHOW_USAGE_INSTRUCTION",
  (usageId: string, show: boolean) => ({ usageId, show }),
);

export const setRelativeTimes = safeCreateAction(
  "SET_RELATIVE_TIMES",
  (enabled: boolean) => enabled,
);

export const setForegroundDL = safeCreateAction("SET_FOREGROUND_DL", (enabled: boolean) => enabled);

/**
 * keep page headers in their compact (scrolled) form at all times
 */
export const setAlwaysCompactHeaders = safeCreateAction(
  "SET_ALWAYS_COMPACT_HEADERS",
  (enabled: boolean) => enabled,
);

/**
 * show the open game's artwork behind the layout
 */
export const setShowGameArt = safeCreateAction("SET_SHOW_GAME_ART", (enabled: boolean) => enabled);

/**
 * turn non-essential animation down. Dispatching this records an explicit choice; until
 * then the setting is absent and the operating system's preference is followed.
 */
export const setReduceMotion = safeCreateAction("SET_REDUCE_MOTION", (enabled: boolean) => enabled);

/**
 * remember the order the user put the spine's games in
 */
export const setSpineGameOrder = safeCreateAction(
  "SET_SPINE_GAME_ORDER",
  (order: VortexGameId[]) => order,
);

/** The page to remember, and whether it was on Home or in a game. */
export interface ILastPage {
  /** The page chosen. */
  pageId: string;
  /** Whether it was chosen on Home or in a game. */
  scope: "home" | "game";
}

/**
 * remember the page chosen on Home, or in a game: one page for every game
 */
export const setLastPage = reduxAct.createAction("SET_LAST_PAGE", (page: ILastPage) => page);

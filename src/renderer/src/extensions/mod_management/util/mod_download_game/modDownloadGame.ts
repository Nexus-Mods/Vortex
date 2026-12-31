import { VortexGameId } from "@vortex/shared";

import type { IMod } from "@/extensions/mod_management/types/IMod";

/** The game a mod was downloaded for, a legacy array's first; the active game's where that's empty. */
export const modDownloadGame = (mod: IMod, gameId: VortexGameId): VortexGameId => {
  const stored: unknown = mod.attributes?.downloadGame;
  const [downloadGame]: unknown[] = Array.isArray(stored) ? stored : [stored];

  return typeof downloadGame === "string" && downloadGame !== ""
    ? VortexGameId(downloadGame)
    : gameId;
};

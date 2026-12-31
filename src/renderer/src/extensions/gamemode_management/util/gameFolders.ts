import * as path from "path";

import { getErrorMessageOrDefault, type VortexGameId } from "@vortex/shared";

import { log } from "../../../logging";
import type { IDiscoveryResult } from "../types/IDiscoveryResult";
import { getGame } from "./getGame";

/** The trailing separator makes the shell open the folder rather than select it. */
const asFolder = (folder: string): string =>
  folder.endsWith(path.sep) ? folder : folder + path.sep;

/** Where the game is installed; undefined if it hasn't been found. */
export const gameFolder = (discovery: IDiscoveryResult | undefined): string | undefined =>
  discovery?.path ? asFolder(discovery.path) : undefined;

/** Where the game's default mod type deploys to; undefined if the game can't say. */
export const modFolder = (
  gameId: VortexGameId,
  discovery: IDiscoveryResult | undefined,
): string | undefined => {
  if (!discovery?.path) {
    return undefined;
  }

  try {
    return asFolder(getGame(gameId).getModPaths(discovery.path)[""]);
  } catch (err) {
    log("warn", "failed to determine mod directory", getErrorMessageOrDefault(err));
    return undefined;
  }
};

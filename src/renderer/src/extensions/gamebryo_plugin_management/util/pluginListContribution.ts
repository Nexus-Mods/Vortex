import { readFile } from "node:fs/promises";
import * as path from "node:path";

import { getErrorCode, type VortexGameId } from "@vortex/shared";

import { withFileRetry } from "../../../util/fileRetry";
import type {
  IGeneratedFile,
  LockfileContribution,
} from "../../mod_management/util/lockfileContributions";
import { pluginPath } from "./gameSupport";

/** The plugin lists the persistor rendered for the game; undefined while it has rendered none. */
type RenderedPluginListsOf = (gameMode: VortexGameId) => IGeneratedFile[] | undefined;

/**
 * Declares a Gamebryo game's loadorder.txt and plugins.txt as the persistor rendered them, or as
 * they are on disk while it has rendered none.
 */
export const pluginListContribution =
  (renderedPluginLists: RenderedPluginListsOf): LockfileContribution =>
  async (_state, gameMode) => {
    const rendered = renderedPluginLists(gameMode);
    if (rendered !== undefined) {
      return rendered;
    }
    const files: IGeneratedFile[] = [];
    for (const fileName of ["loadorder.txt", "plugins.txt"]) {
      const destinationPath = path.join(pluginPath(gameMode), fileName);
      try {
        files.push({
          destinationPath,
          content: await withFileRetry(() => readFile(destinationPath)),
        });
      } catch (err) {
        if (getErrorCode(err) !== "ENOENT") {
          throw err;
        }
      }
    }
    return files;
  };

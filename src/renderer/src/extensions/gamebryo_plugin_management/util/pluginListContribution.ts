import * as path from "node:path";

import type { VortexGameId } from "@vortex/shared";

import {
  filesOnDisk,
  type IGeneratedFile,
  type LockfileContribution,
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
  async (_state, gameMode) =>
    renderedPluginLists(gameMode) ??
    filesOnDisk(
      ["loadorder.txt", "plugins.txt"].map((fileName) => path.join(pluginPath(gameMode), fileName)),
    );

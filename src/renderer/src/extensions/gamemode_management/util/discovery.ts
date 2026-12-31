import { stat } from "node:fs/promises";
import * as path from "node:path";

import type { VortexGameId } from "@vortex/shared";
import { getErrorCode, getErrorMessageOrDefault, unknownToError } from "@vortex/shared";
import Bluebird from "bluebird";
import * as fsExtra from "fs-extra";
import turbowalk from "turbowalk";

import { log } from "@/logging";

import type { IDiscoveredTool } from "../../../types/IDiscoveredTool";
import type { IExtensionApi } from "../../../types/IExtensionContext";
import type { IGame } from "../../../types/IGame";
import { GameEntryNotFound } from "../../../types/IGameStore";
import type { IGameStoreEntry } from "../../../types/IGameStoreEntry";
import type { ITool } from "../../../types/ITool";
import { ProcessCanceled, SetupError } from "../../../util/CustomErrors";
import extractExeIcon from "../../../util/exeIcon";
import * as fs from "../../../util/fs";
import type { Normalize } from "../../../util/getNormalizeFunc";
import getNormalizeFunc from "../../../util/getNormalizeFunc";
import { getVolumePath } from "../../../util/getVolumePath";
import getVortexPath from "../../../util/getVortexPath";
import StarterInfo from "../../../util/StarterInfo";
import { getSafe } from "../../../util/storeHelper";
import * as storeLookup from "../../../util/storeLookup";
import { truthy } from "../../../util/util";
import { modPathsForGame } from "../../mod_management/selectors";
import type { IDiscoveryResult } from "../types/IDiscoveryResult";
import type { IToolStored } from "../types/IToolStored";
import { getGameStores, getGameStoresSafe } from "./getGame";
import { identifyStore } from "./identifyStore";
import Progress from "./Progress";

export type DiscoveredCB = (gameId: string, result: IDiscoveryResult) => void;
export type DiscoveredToolCB = (gameId: string, result: IDiscoveredTool) => void;

interface IFileEntry {
  fileName: string;
  gameId: string;
  application: ITool;
}

export async function quickDiscoveryTools(
  gameId: string,
  tools: ITool[] | undefined,
  onDiscoveredTool: DiscoveredToolCB,
): Promise<void> {
  if (!tools) return;

  const promises = tools.map(async (tool) => {
    if (!tool.queryPath) return;

    try {
      // TODO: Bluebird to native
      const toolPath = await Promise.resolve(tool.queryPath());
      if (typeof toolPath !== "string") throw new Error("Invalid return type");

      if (toolPath) {
        try {
          // TODO: Bluebird to native
          await Promise.resolve(autoGenIcon(tool, toolPath, gameId));
        } catch (err) {
          log("debug", "failed to generate tool icon", {
            err,
            gameId,
            toolId: tool.id,
            toolName: tool.name,
            toolPath,
          });
        }

        onDiscoveredTool(gameId, {
          ...tool,
          path: path.join(toolPath, tool.executable(toolPath)),
          hidden: false,
          parameters: tool.parameters || [],
          custom: false,
        });
      } else {
        log("debug", "tool not found", {
          gameId,
          toolId: tool.id,
          toolName: tool.name,
        });
      }
    } catch (err) {
      log("error", "failed to determine tool setup", {
        err,
        gameId,
        toolId: tool.id,
        toolName: tool.name,
      });
    }
  });

  await Promise.all(promises);
}

/**
 * The executable to store for an install, undefined if it's the game's default one.
 */
function customExecutable(game: IGame, gamePath: string): string | undefined {
  const exe = game.executable(gamePath);
  return exe !== game.executable() ? exe : undefined;
}

async function updateManuallyConfigured(
  discoveredGames: { [id: string]: IDiscoveryResult },
  game: IGame,
  onDiscoveredGame: DiscoveredCB,
): Promise<void> {
  const discoveredGame = discoveredGames[game.id];
  if (discoveredGame?.path === undefined) return;

  let { executable, store } = discoveredGame;

  try {
    // a game update can rename the executable without the path changing.
    // Some extensions derive their default from the discovered install, so an executable that
    // still matches is kept rather than compared to that default.
    if (game.executable(discoveredGame.path) !== executable) {
      executable = customExecutable(game, discoveredGame.path);
    }
  } catch (err) {
    log("error", "failed to determine executable for game", {
      gameId: game.id,
      error: getErrorMessageOrDefault(err),
    });
  }

  if (store === undefined) {
    try {
      store = (await identifyStore(discoveredGame.path, getGameStores())) || undefined;
    } catch (err) {
      log("error", "failed to identify store for game", getErrorMessageOrDefault(err));
    }
  }

  // discoveredGame is from the start of the scan, so only what changed is reported. Without
  // pathSetManually, the update is ignored if the user has picked another path since.
  const update: IDiscoveryResult = { path: discoveredGame.path };
  if (executable !== discoveredGame.executable) update.executable = executable;
  if (store !== discoveredGame.store) update.store = store;
  if (Object.keys(update).length === 1) return;

  log("debug", "updating previously discovered game", { gameId: game.id, store, executable });
  onDiscoveredGame(game.id, update);
}

/**
 * The store the user picked a game from. Priority only ranks installs when nothing was
 * picked, so discovery for this game looks at this store's install and no other.
 */
export interface IStorePreference {
  gameId: VortexGameId;
  store: string;
}

async function queryByArgs(
  discoveredGames: { [id: string]: IDiscoveryResult },
  game: IGame,
  store?: string,
): Promise<IGameStoreEntry | undefined> {
  const results = await storeLookup.find(getGameStoresSafe(), game.queryArgs);
  const filtered = (
    await Promise.all(
      results
        .filter((res) => store === undefined || res.gameStoreId === store)
        .map<Promise<IGameStoreEntry | undefined>>((res) =>
          stat(res.gamePath)
            .then(() => res)
            .catch(() => undefined),
        ),
    )
  ).filter(Boolean);

  if (filtered.length === 0) return undefined;

  const discoveredStore = discoveredGames[game.id]?.store;
  const prio = (entry: IGameStoreEntry) => {
    if (discoveredStore !== undefined && entry.gameStoreId === discoveredStore) {
      return 0;
    } else {
      return entry.priority ?? 100;
    }
  };

  return filtered.sort((lhs, rhs) => prio(lhs) - prio(rhs))[0];
}

async function queryByCB(
  game: IGame,
  preferredStore?: string,
): Promise<Partial<IGameStoreEntry> | undefined> {
  let gamePath: string | Bluebird<string | IGameStoreEntry>;

  try {
    gamePath = game.queryPath();
    if (typeof gamePath === "function") {
      throw new SetupError("queryPath must be a string or a promise that resolves to a string");
    }
  } catch (err) {
    log("warn", "failed to query game location", {
      game: game.id,
      error: getErrorMessageOrDefault(err),
    });

    return undefined;
  }

  // TODO: Bluebird to native
  const resolvedInfo: string | IGameStoreEntry | undefined =
    typeof gamePath === "string" ? gamePath : await Promise.resolve(gamePath);

  if (resolvedInfo === undefined) {
    throw new GameEntryNotFound(game.id, "unknown");
  }

  let resolvedPath: string;
  let store: string | undefined;
  if (typeof resolvedInfo === "string") {
    try {
      store = await identifyStore(resolvedInfo, getGameStores());
      resolvedPath = resolvedInfo;
    } catch (err) {
      log("error", "failed to identify store for game", getErrorMessageOrDefault(err));
      // storeDetected may be undefined, in that case we use default handling
      store = undefined;
      resolvedPath = resolvedInfo;
    }
  } else {
    store = resolvedInfo.gameStoreId;
    resolvedPath = resolvedInfo.gamePath;
  }

  if (!resolvedPath) return undefined;

  // queryPath resolves one path, so another store's install can't be swapped in; one
  // that's identifiably in a different store than the user picked is not theirs. A path
  // no store claims can't be told apart, so it stays.
  if (preferredStore !== undefined && store !== undefined && store !== preferredStore) {
    log("info", "rejecting game discovery, install is in another store than the one picked", {
      game: game.id,
      store,
      preferredStore,
    });
    return undefined;
  }

  try {
    await stat(resolvedPath);
  } catch (err) {
    if (getErrorCode(err) === "ENOENT") {
      log("warn", "rejecting game discovery, directory doesn't exist", resolvedPath);
      return undefined;
    }

    return undefined;
  }

  return { gamePath: resolvedPath, gameStoreId: store };
}

async function handleDiscoveredGame(
  game: IGame,
  resolvedPath: string | undefined,
  store: string,
  discoveredGames: { [id: string]: IDiscoveryResult },
  onDiscoveredGame: DiscoveredCB,
  onDiscoveredTool: DiscoveredToolCB,
): Promise<string | undefined> {
  if (!resolvedPath) return undefined;
  log("info", "found game", { name: game.name, location: resolvedPath, store });

  const discovery: IDiscoveryResult = {
    path: resolvedPath,
    executable: customExecutable(game, resolvedPath),
    store,
  };

  onDiscoveredGame(game.id, discovery);

  try {
    // TODO: Bluebird to native
    const normalize = await Promise.resolve(getNormalizeFunc(resolvedPath));

    // TODO: Bluebird to native
    await Promise.resolve(
      discoverRelativeTools(game, resolvedPath, discoveredGames, onDiscoveredTool, normalize),
    );

    return game.id;
  } catch (err) {
    onDiscoveredGame(game.id, undefined);

    log("debug", "game not found", {
      id: game.id,
      err,
    });

    return undefined;
  }
}

/**
 * run the "quick" discovery using functions provided by the game extension
 *
 * @export
 * @param {IGame[]} knownGames
 * @param {DiscoveredCB} onDiscoveredGame
 * @return the list of gameIds that were discovered
 */
export async function quickDiscovery(
  knownGames: IGame[],
  discoveredGames: { [id: string]: IDiscoveryResult },
  onDiscoveredGame: DiscoveredCB,
  onDiscoveredTool: DiscoveredToolCB,
  signal?: AbortSignal,
  preference?: IStorePreference,
): Promise<string[]> {
  const promises = knownGames.map(async (game) => {
    await quickDiscoveryTools(game.id, game.supportedTools, onDiscoveredTool);

    if (signal?.aborted) return undefined;
    if (discoveredGames[game.id]?.pathSetManually) {
      // don't override manually set game location but maybe update some settings
      await updateManuallyConfigured(discoveredGames, game, onDiscoveredGame);
      return undefined;
    }

    // only the game the user picked a store for is held to it, a scan of every game isn't
    const preferredStore = preference?.gameId === game.id ? preference.store : undefined;

    log("debug", "discovering game", game.id);

    try {
      if (game.queryArgs) {
        const result = await queryByArgs(discoveredGames, game, preferredStore);
        if (!result) return undefined;

        return await handleDiscoveredGame(
          game,
          result.gamePath,
          result.gameStoreId,
          discoveredGames,
          onDiscoveredGame,
          onDiscoveredTool,
        );
      } else if (game.queryPath !== undefined) {
        const result = await queryByCB(game, preferredStore);
        if (!result) return undefined;

        return await handleDiscoveredGame(
          game,
          result.gamePath,
          result.gameStoreId,
          discoveredGames,
          onDiscoveredGame,
          onDiscoveredTool,
        );
      } else {
        return undefined;
      }
    } catch (err) {
      const error = unknownToError(err);

      log("error", "failed to use game support plugin", {
        id: game.id,
        err: error.message,
        stack: error.stack,
      });

      return undefined;
    }
  });

  const gameNames = await Promise.all(promises);
  return gameNames.filter(Boolean);
}

/**
 * recursively walk the specified directory, calling
 * the resultCB whenever a file or directory from the
 * matchList was hit.
 *
 * @param {string} searchPath
 * @param {Set<string>} matchList
 * @param {(path: string) => void} resultCB
 * @param {Progress} progress
 * @param {Normalize} normalize a function to normalize a filename for the
 *                    search folder, i.e. in a case-insensitive fs
 *                    it will upper-case the input. the entries of
 *                    matchList and blackList will be normalized within
 *                    the same function.
 * @returns number of directories read
 */
function walk(
  searchPath: string,
  matchList: Set<string>,
  resultCB: (path: string) => void,
  progress: Progress,
  normalize: Normalize,
): Bluebird<number> {
  // we can't actually know the progress percentage because for
  // that we'd need to search the disk twice, first to know the number of directories
  // just so we can show progress for the second run.
  // So instead we start with an extremely high directory total and gradually converge
  // towards an extrapolation based on progress so far, to get a smoother progress.
  let estimatedDirectories: number = Math.pow(2, 24);
  const seenTL = new Set<string>();
  let processedTL: number = 0;
  let seenDirectories: number = 0;
  let isTL = true;
  return turbowalk(
    searchPath,
    (entries) => {
      let doneCount = 0;
      let lastCompleted;
      entries.forEach((entry) => {
        if (entry.isTerminator) {
          if (seenTL.has(entry.filePath)) {
            ++processedTL;
            // 80% of previous estimate plus a bit more than 20% of new estimate.
            // this will estimate a bit more than it mathematically should,
            // so the progress doesn't hang at 100%
            const estPerTL = seenDirectories / processedTL;
            estimatedDirectories =
              Math.max(estimatedDirectories, seenDirectories) * 0.8 +
              estPerTL * seenTL.size * 0.202;
            log("debug", "updated estimate", {
              searchPath,
              estimatedDirectories,
              seenDirectories,
              topLevelTotal: seenTL.size,
              processedTL,
            });
            if (progress) {
              progress.setStepCount(estimatedDirectories);
            }
          }
          ++doneCount;
          lastCompleted = entry.filePath;
        } else if (entry.isDirectory) {
          ++seenDirectories;
          if (isTL) {
            if (path.relative(searchPath, entry.filePath).indexOf(path.sep) !== -1) {
              isTL = false;
            } else {
              seenTL.add(entry.filePath);
            }
          }
        } else if (matchList.has(normalize(path.basename(entry.filePath)))) {
          log("info", "potential match", entry.filePath);
          // notify that a searched file was found. If the CB says so
          // we stop looking at this directory
          resultCB(entry.filePath);
        }
      });
      if (progress) {
        // count number of directories to be used as the step counter in the progress bar
        if (estimatedDirectories < seenDirectories) {
          estimatedDirectories = seenDirectories * ((seenTL.size + 1) / Math.max(processedTL, 1));
          progress.setStepCount(estimatedDirectories);
        }
        progress.completed(lastCompleted, doneCount);
      }
    },
    { terminators: true },
  ).then(() => seenDirectories);
}

function verifyToolDir(tool: ITool, testPath: string): Bluebird<void> {
  return Bluebird.mapSeries(
    tool.requiredFiles,
    // our fs overload would try to acquire access to the directory if it's locked, which
    // is not something we want at this point because we don't even know yet if the user
    // wants to manage the game at all.
    (fileName: string) =>
      fsExtra.stat(path.join(testPath, fileName)).catch((err) => {
        return Bluebird.reject(err);
      }),
  ).then(() => undefined);
}

export function assertToolDir(tool: ITool, testPath: string): Bluebird<string> {
  if (!truthy(testPath)) {
    return Bluebird.resolve(undefined);
  }

  return verifyToolDir(tool, testPath)
    .then(() => testPath)
    .catch((err) => {
      if (err.code === "ENOENT") {
        log("warn", "game directory not valid", {
          game: tool.name,
          testPath,
          missing: err.path,
        });
      } else if (err.code === "EPERM") {
        log("warn", "game directory can't be read due to file permissions", {
          game: tool.name,
          testPath,
        });
        return testPath;
      } else {
        log("error", "failed to verify game directory", {
          testPath,
          error: err.message,
        });
      }
      return Bluebird.reject(err);
    });
}

const nop = () => undefined;

export function discoverRelativeTools(
  game: IGame,
  gamePath: string,
  discoveredGames: { [id: string]: IDiscoveryResult },
  onDiscoveredTool: DiscoveredToolCB,
  normalize: Normalize,
): Bluebird<void> {
  log("info", "discovering relative tools", gamePath);
  const start = Date.now();
  const discoveredTools: { [id: string]: IToolStored } = getSafe(
    discoveredGames[game.id],
    ["tools"],
    {},
  );
  const relativeTools = (game.supportedTools || [])
    .filter((tool) => tool.relative === true)
    .filter(
      (tool) =>
        discoveredTools[tool.id] === undefined || discoveredTools[tool.id].executable === undefined,
    );

  if (relativeTools.length === 0) {
    return Bluebird.resolve();
  }

  const files: IFileEntry[] = relativeTools.reduce((prev: IFileEntry[], tool: ITool) => {
    for (const required of tool.requiredFiles) {
      prev.push({
        fileName: normalize(required),
        gameId: game.id,
        application: tool,
      });
    }
    return prev;
  }, []);

  const matchList: Set<string> = new Set(files.map((entry) => path.basename(entry.fileName)));

  const onFileCB = (filePath) =>
    onFile(filePath, files, normalize, discoveredGames, nop, onDiscoveredTool);
  return walk(gamePath, matchList, onFileCB, undefined, normalize).then(() => {
    log("debug", "done discovering relative tools", {
      elapsed: Date.now() - start,
    });
  });
}

function autoGenIcon(application: ITool, exePath: string, gameId: string): Bluebird<void> {
  const iconPath = StarterInfo.toolIconRW(gameId, application.id);
  return application.logo === "auto"
    ? fs
        .ensureDirWritableAsync(path.dirname(iconPath), () => Bluebird.resolve())
        .then(() => fs.statAsync(iconPath).then(() => null))
        .catch(() => extractExeIcon(exePath, iconPath))
        .catch((err) => log("warn", "failed to fetch exe icon", err.message))
    : Bluebird.resolve();
}

function testApplicationDirValid(
  application: ITool,
  testPath: string,
  gameId: string,
  discoveredGames: { [id: string]: IDiscoveryResult },
  onDiscoveredGame: DiscoveredCB,
  onDiscoveredTool: DiscoveredToolCB,
  normalize: Normalize,
): void {
  verifyToolDir(application, testPath)
    .then(() => {
      const game = application as IGame;
      if (game.queryModPath !== undefined) {
        const disco: IDiscoveryResult = {
          path: testPath,
          executable: customExecutable(game, testPath),
        };
        onDiscoveredGame(gameId, disco);

        return discoverRelativeTools(game, testPath, discoveredGames, onDiscoveredTool, normalize);
      } else {
        const exePath = path.join(testPath, application.executable(testPath));
        return autoGenIcon(application, exePath, gameId).then(() => {
          onDiscoveredTool(gameId, {
            ...application,
            path: exePath,
            hidden: false,
            custom: false,
          });
        });
      }
    })
    .catch(() => {
      log("info", "invalid", { game: application.id, path: testPath });
    });
}

function toolFilesForGame(
  game: IGame,
  discoveredTools: { [id: string]: IToolStored },
  normalize: Normalize,
) {
  const result: IFileEntry[] = [];
  if (game.supportedTools !== undefined) {
    // all the (non-relative) known tools for the game we haven't found already
    game.supportedTools
      .filter((tool) => tool.relative !== true)
      .forEach((tool: ITool) => {
        if (getSafe(discoveredTools, [tool.id, "path"], undefined) === undefined) {
          for (const required of tool.requiredFiles) {
            result.push({
              fileName: normalize(required),
              gameId: game.id,
              application: tool,
            });
          }
        }
      });
  }
  return result;
}

function onFile(
  filePath: string,
  files: IFileEntry[],
  normalize: Normalize,
  discoveredGames: { [id: string]: IDiscoveryResult },
  onDiscoveredGame: DiscoveredCB,
  onDiscoveredTool: DiscoveredToolCB,
) {
  const normalized = normalize(filePath);
  const matches: IFileEntry[] = files.filter((entry) => normalized.endsWith(entry.fileName));

  for (const match of matches) {
    const testPath: string = filePath.substring(0, filePath.length - match.fileName.length);
    testApplicationDirValid(
      match.application,
      testPath,
      match.gameId,
      discoveredGames,
      onDiscoveredGame,
      onDiscoveredTool,
      normalize,
    );
  }
  return false;
}

/**
 * run the "search"-discovery based on required files as specified by the game extension
 *
 * @export
 * @param {IGame[]} knownGames
 * @param {{ [id: string]: any }} discoveredGames
 * @param {string[]} searchPaths
 * @param {DiscoveredCB} onDiscoveredGame
 * @param {Progress} progressObj
 * @returns {Bluebird<any[]>}
 */
export function searchDiscovery(
  knownGames: IGame[],
  discoveredGames: { [id: string]: IDiscoveryResult },
  searchPaths: string[],
  onDiscoveredGame: DiscoveredCB,
  onDiscoveredTool: DiscoveredToolCB,
  onError: (title: string, message: string) => void,
  progressCB: (idx: number, percent: number, label: string) => void,
): Bluebird<any> {
  let totalRead = 0;

  return Bluebird.map(
    // windows has separate cwds per drive. If we used c: as the search path it would not actually
    // search in the root of drive c but in whatever is currently the working directory on c, so
    // we have to append a backslash. Damn you windows...
    searchPaths.map((searchPath) =>
      searchPath.endsWith(":") ? searchPath + path.sep : searchPath,
    ),
    (searchPath: string, index: number) => {
      log("info", "searching for games & tools", { searchPath });
      const progressObj = new Progress(0, 100, (percent, label) =>
        progressCB(index, percent, label),
      );
      // recurse through the search path and look for known files. use the appropriate file name
      // normalization
      return getNormalizeFunc(searchPath, {
        separators: true,
        unicode: false,
        relative: false,
      })
        .then((normalize: Normalize) => {
          // gather files to look for
          const files: IFileEntry[] = [];

          knownGames.forEach((knownGame: IGame) => {
            const discoveredGame = discoveredGames[knownGame.id];
            // the game itself
            if (discoveredGame?.path === undefined) {
              for (const required of knownGame.requiredFiles) {
                files.push({
                  fileName: normalize(required),
                  gameId: knownGame.id,
                  application: knownGame,
                });
              }
            }
            // and its tools
            files.push.apply(
              files,
              toolFilesForGame(knownGame, getSafe(discoveredGame, ["tools"], {}), normalize),
            );
          }, []);

          // retrieve only the basenames of required files because the walk only ever looks
          // at the last path component of a file
          const matchList: Set<string> = new Set(
            files.map((entry) => path.basename(entry.fileName)),
          );
          const onFileCB = (filePath: string) =>
            onFile(filePath, files, normalize, discoveredGames, onDiscoveredGame, onDiscoveredTool);
          return walk(searchPath, matchList, onFileCB, progressObj, normalize).then((numRead) => {
            totalRead += numRead;
          });
        })
        .then(() => {
          log("info", "finished game search", { searchPath });
        })
        .catch((err) => {
          log("error", "game search failed", {
            error: err.message,
            searchPath,
          });
          return err.code === "ENOENT"
            ? Bluebird.resolve(
                onError("A search path doesn't exist or is not connected", searchPath),
              )
            : Bluebird.resolve(onError(err.message, searchPath));
        })
        .then(() => {
          progressObj.completed(searchPath);
          return null;
        });
    },
  ).then(() => totalRead);
}

export async function suggestStagingPath(api: IExtensionApi, gameId: string): Promise<string> {
  const state = api.getState();
  const modPaths = modPathsForGame(state, gameId);

  let statModPath: fs.Stats;

  const idModPath = async (testPath: string) => {
    try {
      statModPath = await fs.statAsync(testPath);
    } catch (err) {
      const code = getErrorCode(err);
      if (code === "ENOENT") {
        await idModPath(path.dirname(testPath));
      } else {
        throw err;
      }
    }
  };

  await idModPath(modPaths[""]);
  const statUserData = await fs.statAsync(getVortexPath("userData"));

  let suggestion: string;

  if (statModPath.dev === statUserData.dev) {
    // main mod folder is on same drive as userdata, use a subdirectory below that
    suggestion = path.join("{USERDATA}", "{game}", "mods");
  } else {
    // different drives, suggest path on same drive
    const volume = getVolumePath(modPaths[""]);
    suggestion = path.join(volume, state.settings.mods.suggestInstallPathDirectory, "{game}");
  }

  return suggestion;
}

import * as path from "path";

import {
  type GameStoreId,
  getErrorCode,
  getErrorMessageOrDefault,
  type NexusGameId,
  unknownToError,
  VortexGameId,
} from "@vortex/shared";
import PromiseBB from "bluebird";
import * as fsExtra from "fs-extra";
import React from "react";
import type * as Redux from "redux";
import * as semver from "semver";

import { showDialog } from "../../actions/notifications";
import { setDialogVisible } from "../../actions/session";
import LazyComponent from "../../controls/LazyComponent";
import OptionsFilter, { type ISelectOption } from "../../controls/table/OptionsFilter";
import { FlagService } from "../../FlagService";
import { log } from "../../logging";
import ReduxProp from "../../ReduxProp";
import type { IExtensionDownloadInfo } from "../../types/extensions";
import type {
  GameInfoQuery,
  IExtensionApi,
  IExtensionContext,
} from "../../types/IExtensionContext";
import type { IGame } from "../../types/IGame";
import type { NotificationDismiss } from "../../types/INotification";
import type {
  IExtensionState,
  IProfile,
  IRunningTool,
  IState,
  ITierZeroGame,
} from "../../types/IState";
import type { IEditChoice, ITableAttribute } from "../../types/ITableAttribute";
import { DataInvalid, ProcessCanceled, SetupError, UserCanceled } from "../../util/CustomErrors";
import * as fs from "../../util/fs";
import GameStoreHelperInstance from "../../util/GameStoreHelper";
import { isContributed } from "../../util/isContributed";
import local from "../../util/local";
import { showError } from "../../util/message";
import { activeGameId, activeProfile } from "../../util/selectors";
import { getSafe } from "../../util/storeHelper";
import { batchDispatch } from "../../util/util";
import { setModType } from "../mod_management/actions/mods";
import type { IModWithState } from "../mod_management/views/CheckModVersionsButton";
import { isLoggedIn } from "../nexus_integration/selectors";
import { nexusGames, nexusGamesProm } from "../nexus_integration/util";
import { setNextProfile } from "../profile_management/actions/settings";
import { removeTierZeroGame, setGameInfo, setTierZeroGame } from "./actions/persistent";
import { clearFavouriteGames, setDetectedGamesStatus } from "./actions/session";
import {
  addDiscoveredGame,
  clearDiscoveredGame,
  setGamePath,
  setGameSearchPaths,
} from "./actions/settings";
import { GameModeManager } from "./GameModeManager";
import { type IGameStub } from "./GameModeManager";
import { discoveryReducer } from "./reducers/discovery";
import { persistentReducer } from "./reducers/persistent";
import { sessionReducer } from "./reducers/session";
import { settingsReducer } from "./reducers/settings/settings";
import { currentGame, currentGameDiscovery, discoveryByGame, gameById } from "./selectors";
import { catalogExtensionGameIds } from "./selectors";
import {
  makeTierZeroGame,
  synthesizePersistedTierZeroGames,
  unregisterTierZeroGame,
} from "./tiered/tierZero";
import { tierZeroGameId } from "./tiered/tierZeroGameId";
import type { IDiscoveryResult } from "./types/IDiscoveryResult";
import type { IGameStored } from "./types/IGameStored";
import type { IModType } from "./types/IModType";
import { requestDetectedGames, resetDetectedGamesHash } from "./util/detected_games/detectedGames";
import { listableDetectedIds } from "./util/detected_games/listableDetectedIds";
import getDriveList from "./util/getDriveList";
import { getGame, getGameStore, getGameStores, isGameRegistered } from "./util/getGame";
import { identifyStore } from "./util/identifyStore";
import { getModType, getModTypeExtensions, registerModType } from "./util/modTypeExtensions";
import ProcessMonitor from "./util/ProcessMonitor";
import queryGameInfo from "./util/queryGameInfo";
import {} from "./views/GamePicker";
import HideGameIcon from "./views/HideGameIcon";
import ModTypeWidget from "./views/ModTypeWidget";
import PathSelectionDialog from "./views/PathSelection";
import ProgressFooter from "./views/ProgressFooter";
import RecentlyManagedDashlet from "./views/RecentlyManagedDashlet";

const $ = local<{
  gameModeManager: GameModeManager;
  extensionGames: IGame[];
  extensionStubs: IGameStub[];
}>("gamemode-management", {
  gameModeManager: undefined,
  extensionGames: [],
  extensionStubs: [],
});

interface IProvider {
  id: string;
  priority: number;
  expireMS: number;
  keys: string[];
  query: GameInfoQuery;
}

declare module "@/types/IExtensionContext" {
  interface ApiEvents {
    /** `store` limits discovery to that store's install, for a game the user picked from it */
    "discover-game": (gameId: VortexGameId, store?: GameStoreId) => string[];
    "discover-tools": (gameId: string) => void;
    "register-tier-zero-game": (entry: ITierZeroGame) => void;
    "remove-tier-zero-game": (gameId: NexusGameId) => void;
  }
}

const gameInfoProviders: IProvider[] = [];

function refreshGameInfo(store: Redux.Store<IState>, gameId: string): PromiseBB<void> {
  interface IKeyProvider {
    [key: string]: { priority: number; provider: string };
  }

  // determine a dictionary of which keys we should have for the game
  const expectedKeys = gameInfoProviders.reduce((prev: IKeyProvider, value: IProvider) => {
    value.keys.forEach((key) => {
      if (prev[key] === undefined || prev[key].priority < value.priority) {
        prev[key] = {
          priority: value.priority,
          provider: value.id,
        };
      }
    });
    return prev;
  }, {});

  const gameInfo = store.getState().persistent.gameMode.gameInfo?.[gameId] || {};

  const now = Date.now();

  // find keys we need to update and which providers we have to query for that
  const missingKeys = Object.keys(expectedKeys).filter(
    (key) => gameInfo[key] === undefined || gameInfo[key].expires < now,
  );
  const providersToQuery = Array.from(
    new Set(
      missingKeys.map((key) =>
        gameInfoProviders.find((prov) => prov.id === expectedKeys[key].provider),
      ),
    ),
  );

  // do the queries
  const game: IGameStored = store
    .getState()
    .session.gameMode.known.find((iter) => iter.id === gameId);
  const gameDiscovery: IDiscoveryResult = store.getState().settings.gameMode.discovered[gameId];

  const filterResult = (key: string, provider: IProvider) => {
    if (expectedKeys[key] !== undefined) {
      return getSafe(expectedKeys, [key, "provider"], undefined) === provider.id;
    } else {
      // for unexpected keys, use the result if the key wasn't provided before or
      // if this provider has higher priority
      const provId = getSafe(gameInfo, [key, "provider"], provider.id);
      const previousProvider = gameInfoProviders.find((prov) => prov.id === provId);
      return previousProvider.priority <= provider.priority;
    }
  };

  return PromiseBB.map(providersToQuery, (prov) => {
    const expires = now + prov.expireMS;
    return Promise.resolve(prov.query({ ...game, ...gameDiscovery }))
      .then((details) => {
        const receivedKeys = Object.keys(details);
        const values = receivedKeys
          // TODO: this filters out "optional" info keys that
          // weren't expected
          .filter((key) => filterResult(key, prov))
          .map((key) => ({
            key,
            title: details[key].title,
            value: details[key].value,
            type: details[key].type,
          }));
        prov.keys.forEach((key) => {
          if (receivedKeys.indexOf(key) === -1) {
            values.push({
              key,
              title: "Unknown",
              value: null,
              type: undefined,
            });
          }
        });
        if (values.length > 0) {
          store.dispatch(setGameInfo(gameId, prov.id, prov.priority, expires, values));
        }
      })
      .catch((err) => {
        log("error", "failed to retrieve game info", {
          provider: prov.id,
          error: getErrorMessageOrDefault(err),
        });
      });
  }).then(() => undefined);
}

function verifyGamePath(game: IGame, gamePath: string): PromiseBB<void> {
  return PromiseBB.map(game.requiredFiles || [], (file) =>
    PromiseBB.resolve(fsExtra.stat(path.join(gamePath, file))),
  )
    .then(() => undefined)
    .catch((err) => {
      // if the error is anything other than "the file doesn't exist" we assume
      // the file is there and can't be accessed because of permissions or something.
      // If the game gets started through the launcher, that may be completely valid
      // so this isn't the place to report an error.
      if (err.code !== "ENOENT") {
        return undefined;
      }
      return PromiseBB.reject(err);
    });
}

function searchDepth(files: string[]): number {
  return files.reduce((prev, filePath) => {
    const len =
      process.platform === "win32"
        ? filePath.split(/[/\\]/).length
        : filePath.split(path.sep).length;
    return Math.max(prev, len);
  }, 0);
}

// based on a path the user selected, traverse the directory tree upwards because
// if the game contains a directory hierarchy like Game/Binaries/Win64/foobar.exe, the user
// may have selected the "Win64" directory instead of "Game"
function findGamePath(
  game: IGame,
  selectedPath: string,
  depth: number,
  maxDepth: number,
): PromiseBB<string> {
  if (depth > maxDepth) {
    return PromiseBB.reject(new ProcessCanceled("not found"));
  }

  return verifyGamePath(game, selectedPath)
    .then(() => selectedPath)
    .catch({ code: "ENOENT" }, () =>
      findGamePath(game, path.dirname(selectedPath), depth + 1, maxDepth),
    );
}

async function manualGameStoreSelection(
  api: IExtensionApi,
  correctedGamePath: string,
): Promise<GameStoreId | undefined> {
  const gameStores = getGameStores();

  const storeId = await identifyStore(correctedGamePath, gameStores);

  const detectedStore = gameStores.find((store) => store.id === storeId);

  // TODO: Bluebird to native
  const res = await Promise.resolve(
    api.showDialog(
      "question",
      "Choose a Game Store",
      {
        bbcode: api.translate(
          'The currently identified game store for your selected game directory is: "{{gameStore}}".[br][/br][br][/br]' +
            "If this is not the correct game store, please choose below. (Games can have game store specific folder structures)[br][/br][br][/br]",
          { replace: { gameStore: detectedStore?.name || "Unknown" } },
        ),
        choices: gameStores
          .map((store): { id: string; text: string; value: boolean } => ({
            id: store.id,
            text: store.name,
            value: store.id === storeId,
          }))
          .concat({
            id: "other",
            text: "Other",
            value: storeId === undefined,
          }),
      },
      [{ label: "Select" }],
    ),
  );

  const selected = Object.keys(res.input).find((iter) => res.input[iter]);
  if (selected === undefined) throw new UserCanceled();

  if (selected === "other") {
    return storeId;
  }
  return gameStores.find((store) => store.id === selected)?.id;
}

async function browseGameLocation(api: IExtensionApi, gameId: string): Promise<void> {
  const state = api.getState();

  if (gameById(state, gameId) === undefined) {
    // TODO: Bluebird to native
    await Promise.resolve(
      api.showDialog(
        "question",
        "Game support not installed",
        {
          text:
            "Support for this game is provided through an extension. " +
            'Please click "Manage" to install the extension and set it up.',
        },
        [{ label: "Close" }],
      ),
    );

    return;
  }

  const game = getGame(gameId);
  if (game === undefined) return;

  const discovery = state.settings.gameMode.discovered[gameId];
  const defaultPath = discovery?.path;

  // TODO: Bluebird to native
  const selectedDirectory = await Promise.resolve(
    api.selectDir(defaultPath !== undefined ? { defaultPath } : {}),
  );
  if (!selectedDirectory) return;

  try {
    // TODO: Bluebird to native
    const correctedGamePath = await Promise.resolve(
      findGamePath(game, selectedDirectory, 0, searchDepth(game.requiredFiles || [])),
    );

    let store: GameStoreId | undefined = undefined;

    if (process.env.VORTEX_E2E === "1") {
      log(
        "debug",
        "browseGameLocation: skipping store selection (VORTEX_E2E), store detection is irrelevant in test environments",
        { gameId },
      );
    } else {
      store = await manualGameStoreSelection(api, correctedGamePath);
    }

    let executable = game.executable(correctedGamePath);
    if (executable === game.executable()) {
      executable = undefined;
    }
    // different paths depending on whether the game was previously detected
    // or not so that we don't overwrite user settings
    if (defaultPath !== undefined) {
      api.store.dispatch(setGamePath(game.id, correctedGamePath, store, executable));
    } else {
      api.store.dispatch(
        addDiscoveredGame(game.id, {
          path: correctedGamePath,
          tools: {},
          hidden: false,
          environment: game.environment,
          executable,
          pathSetManually: true,
          store,
        }),
      );
    }

    const previousStore = discovery?.store;
    if (previousStore === undefined || previousStore === store) return;

    const storeChangedDialog = () =>
      api.showDialog(
        "info",
        "Game Store Changed",
        {
          text: api.translate(
            'The game store has changed from "{{oldStore}}" to "{{newStore}}".\n\n' +
              "Some mods, mod loaders, and tools such as UE4SS or Script Extenders " +
              "install files into store-specific directories (e.g. win64 for Steam " +
              "vs winGDK for Xbox). These may need to be re-installed for the game " +
              "to function correctly at the new location.",
            { replace: { oldStore: previousStore, newStore: store ?? "unknown" } },
          ),
        },
        [{ label: "Close" }],
      );

    api.sendNotification({
      id: `game-store-changed-${game.id}`,
      type: "warning",
      allowSuppress: true,
      message: api.translate(
        "Game store changed - mod loaders and tools " + "(e.g. UE4SS) may need to be re-installed.",
      ),
      actions: [
        {
          title: "More",
          action: (dismiss: NotificationDismiss) => {
            void storeChangedDialog()
              .then(() => dismiss())
              .catch(() => undefined);
          },
        },
      ],
    });
  } catch (err) {
    const dialogPromise = new Promise<void>((resolve) => {
      api.showDialog(
        "error",
        "Game not found",
        {
          text: api.translate(
            "This directory doesn't appear to contain the game.\n" +
              "Usually you need to select the top-level game directory, " +
              "containing the following files:\n{{ files }}",
            { replace: { files: game.requiredFiles.join("\n") } },
          ),
        },
        [
          {
            label: "Cancel",
            action: () => resolve(),
          },
          {
            label: "Try Again",
            action: () => browseGameLocation(api, gameId).then(() => resolve()),
          },
        ],
      );
    });

    log("warn", "browseGameLocation: failed to locate game", { gameId, err: err });
    await dialogPromise;
  }
}

function installGameExtension(
  api: IExtensionApi,
  gameId: string,
  dlInfo: IExtensionDownloadInfo,
): PromiseBB<void> {
  if (dlInfo !== undefined) {
    log("info", "installing missing game extension", { gameId });
    const name = dlInfo.name.replace(/^Game: /, "");
    return api
      .showDialog(
        "info",
        dlInfo.name,
        {
          text:
            'In an older version of Vortex you were managing "{{name}}", however, ' +
            "the extension for this game is no longer included in the main Vortex release. " +
            "A new version of this extension is available from a community developer.\n\n" +
            'If you wish to continue to manage "{{name}}" you will need to install the latest ' +
            "community release of the extension. " +
            "Alternatively, you can unmanage this game which will remove it from Vortex and " +
            "delete all installed mods.",
          parameters: {
            name,
          },
        },
        [{ label: "Ask later" }, { label: "Stop managing" }, { label: "Install" }],
      )
      .then((result) => {
        if (result.action === "Install") {
          return api.emitAndAwait("install-extension", dlInfo);
        } else if (result.action === "Stop managing") {
          return api.ext.unmanageGame?.(gameId, dlInfo.name);
        } else {
          return PromiseBB.resolve(false);
        }
      })
      .catch((err) => {
        if (err instanceof UserCanceled || err instanceof ProcessCanceled) {
          return PromiseBB.resolve();
        }
        api.showErrorNotification("Failed to install game extension", err);
      });
  } else {
    return PromiseBB.resolve();
  }
}

function awaitProfileSwitch(api: IExtensionApi): PromiseBB<string> {
  const { activeProfileId, nextProfileId } = api.getState().settings.profiles;
  log("info", "wait for profile switch to complete", {
    nextProfileId,
    activeProfileId,
  });
  if (activeProfileId !== nextProfileId) {
    return new PromiseBB((resolve) => api.events.once("profile-did-change", resolve));
  } else {
    return PromiseBB.resolve(activeProfileId);
  }
}

function removeDisappearedGames(
  api: IExtensionApi,
  discoveredGames: Set<string>,
  gameStubs?: { [gameId: string]: IExtensionDownloadInfo },
): PromiseBB<void> {
  let state: IState = api.getState();
  const discovered = state.settings.gameMode.discovered;
  const known = state.session.gameMode.known;
  let gameMode = activeGameId(state);
  const managedGames = new Set(Object.values(state.persistent.profiles).map((prof) => prof.gameId));

  log("info", "remove disappeared games");

  const assertRequiredFiles = (requiredFiles: string[], gameId: string): PromiseBB<void> => {
    if (requiredFiles === undefined) {
      return PromiseBB.resolve();
    }
    return PromiseBB.map(requiredFiles, (file) =>
      fsExtra.stat(path.join(discovered[gameId].path, file)),
    )
      .then(() => undefined)
      .catch((err) => {
        if (err.code === "ENOENT") {
          return PromiseBB.reject(err);
        } else {
          return PromiseBB.resolve();
        }
      });
  };

  return PromiseBB.map(
    Object.keys(discovered).filter((gameId) => discovered[gameId].path !== undefined),
    (gameId) => {
      const stored = known.find((iter) => iter.id === gameId);
      return fsExtra
        .stat(discovered[gameId].path)
        .then(() => assertRequiredFiles(stored?.requiredFiles, gameId))
        .catch((err) => {
          const code = getErrorCode(err);
          if (code === "ENOENT") {
            return PromiseBB.reject(err);
          }
          // if we can't stat the game directory for any other reason than it being missing
          // (almost certainly permission error) we just assume the game is installed and
          // can be launched through the store because that's how it works with the xbox store
          // and we have to support that.
          return PromiseBB.resolve();
        })
        .catch((err) => {
          const gameName = stored?.name ?? discovered[gameId].name;
          if (discoveredGames.has(gameId)) {
            log("info", "game no longer found", {
              gameName: gameName ?? "Unknown",
              reason: getErrorMessageOrDefault(err),
            });
            if (gameName !== undefined) {
              api.sendNotification({
                type: "info",
                message: api.translate("{{gameName}} no longer found", {
                  replace: { gameName },
                }),
              });
            }
          } else {
            log("debug", "game discovery found invalid game path", {
              gameName,
              path: discovered[gameId].path,
            });
          }

          const batchedActions = [];
          if (gameId === gameMode) {
            batchedActions.push(setNextProfile(undefined));
          }

          batchedActions.push(clearDiscoveredGame(gameId));
          batchDispatch(api.store, batchedActions);
        });
    },
  )
    .then(() => awaitProfileSwitch(api))
    .then(() => {
      state = api.getState();
      gameMode = activeGameId(state);
      if (known.find((game) => game.id === gameMode) === undefined) {
        log("info", "the active game is no longer known, resetting", {
          activeGame: gameMode ?? "none",
          known,
        });
        api.store.dispatch(setNextProfile(undefined));
      }

      if (gameStubs !== undefined) {
        const knownGameIds = new Set(known.map((game) => game.id));
        return PromiseBB.all(
          Array.from(managedGames).map((gameId) => {
            if (knownGameIds.has(gameId)) {
              return PromiseBB.resolve();
            }
            return installGameExtension(api, gameId, gameStubs[gameId]);
          }),
        ).then(() => PromiseBB.resolve());
      } else {
        return PromiseBB.resolve();
      }
    });
}

function genModTypeAttribute(api: IExtensionApi): ITableAttribute<IModWithState> {
  const modTypes = (): ISelectOption[] => {
    const gameMode = activeGameId(api.store.getState());
    return getModTypeExtensions()
      .filter((type: IModType) => type.isSupported(gameMode))
      .map((ext) => {
        const value = ext.options?.name ?? ext.typeId;
        return {
          value,
          label: value,
        };
      });
  };

  const copyToClipboard = (value: string) => {
    if (value) {
      window.api.clipboard
        .writeText(value)
        .then(() =>
          api.sendNotification({
            type: "success",
            message: api.translate("Copied mod type id to clipboard"),
            displayMS: 2000,
          }),
        )
        .catch((err) =>
          api.showErrorNotification("Failed to access clipboard", err, {
            allowReport: false,
          }),
        );
    }
  };

  const modTypeCalc = (mods: IModWithState | IModWithState[]) => {
    const mod: IModWithState = Array.isArray(mods) ? mods[0] : mods;

    const modType = getModType(mod.type);
    if (modType === undefined) {
      return mod.type;
    }
    return modType.options.name || mod.type;
  };

  return {
    id: "modType",
    name: "Mod Type",
    description: "Type of the mod (decides where it gets deployed to)",
    placement: "both",
    calc: modTypeCalc,
    customRenderer: (mods, detailCell) =>
      detailCell
        ? React.createElement(ModTypeWidget, { mods, copyToClipboard })
        : React.createElement("span", {}, [modTypeCalc(mods)]),
    cssClass: (mod) => (mod.type !== "" ? `mod-modtype-${mod.type}` : undefined),
    help:
      "The mod type controls where (and maybe even how) a mod gets deployed. " +
      "Leave empty (default) unless you know what you're doing.",
    supportsMultiple: true,
    isSortable: true,
    isDefaultVisible: false,
    isToggleable: true,
    isGroupable: true,
    filter: new OptionsFilter(modTypes, true, false),
    edit: {
      placeholder: () => api.translate("Default"),
      choices: () => {
        const gameMode = activeGameId(api.store.getState());
        return getModTypeExtensions()
          .filter((type: IModType) => type.isSupported(gameMode))
          .map(
            (type: IModType): IEditChoice => ({
              key: type.typeId,
              text: type.options.name || type.typeId || "Default",
            }),
          );
      },
      onChangeValue: (mods, newValue) => {
        const gameMode = activeGameId(api.store.getState());
        const setModId = (mod: IModWithState) => {
          api.store.dispatch(setModType(gameMode, mod.id, newValue || ""));
        };
        if (Array.isArray(mods)) {
          mods.forEach(setModId);
          api.events.emit(
            "recalculate-modtype-conflicts",
            mods.map((mod) => mod.id),
          );
        } else {
          setModId(mods);
          api.events.emit("recalculate-modtype-conflicts", [mods.id]);
        }
      },
    },
  };
}

function init(context: IExtensionContext): boolean {
  const activity = new ReduxProp(
    context.api,
    [["session", "discovery"]],
    (discovery: any) => discovery.running,
  );

  const onRefreshGameInfo = (gameId: string) => refreshGameInfo(context.api.store, gameId);
  const onBrowseGameLocation = (gameId: string) => browseGameLocation(context.api, gameId);

  context.registerReducer(["session", "discovery"], discoveryReducer);
  context.registerReducer(["session", "gameMode"], sessionReducer);
  context.registerReducer(["settings", "gameMode"], settingsReducer);
  context.registerReducer(["persistent", "gameMode"], persistentReducer);

  context.registerMainPage(
    "game",
    "Games",
    LazyComponent(() => require("./views/GamePicker")),
    {
      priority: 10,
      hotkey: "G",
      group: "global",
      newLayout: true,
      props: () => ({
        onRefreshGameInfo,
        onBrowseGameLocation,
        nexusGames: nexusGames(),
      }),
      activity,
      menuIcon: "stadia_controller",
    },
  );
  context.registerFooter("discovery-progress", ProgressFooter);

  context.registerTableAttribute("mods", genModTypeAttribute(context.api));

  // TODO: hack, we need the extension path to get at the assets but this parameter
  //   is only added internally and not part of the public api
  context.registerGame = ((game: IGame, extensionPath: string) => {
    // the type says VortexGameId, but JavaScript extensions or ones built against older typings
    // can pass anything
    if (!game.id) {
      context.api.showErrorNotification("Game Extension not loaded", "The game has no id", {
        allowReport: false,
        message: game.name,
      });
      return;
    }
    try {
      game.extensionPath = extensionPath;
      const infoPath = path.join(extensionPath, "info.json");
      if (fsExtra.existsSync(infoPath)) {
        const gameExtInfo = JSON.parse(
          fs.readFileSync(infoPath, {
            encoding: "utf8",
          }),
        );
        game.contributed = isContributed(gameExtInfo.author) ? gameExtInfo.author : undefined;
        game.final = semver.gte(gameExtInfo.version, "1.0.0");
        game.version = gameExtInfo.version;
      } else {
        // No info.json: use sensible defaults so the game still appears.
        game.final = true;
        game.version = "1.0.0";
      }
      $.extensionGames.push(game);
    } catch (err) {
      context.api.showErrorNotification("Game Extension not loaded", err, {
        allowReport: false,
        message: game.name,
      });
    }
  }) as any;

  context.registerGameStub = (game: IGame, ext: IExtensionDownloadInfo) => {
    // a stub only stands in for a game that's gone; one without an id is skipped rather than
    // failing the extension that registers it
    if (!game.id) {
      log("warn", "skipping game stub without an id", { name: game.name });
      return;
    }
    // If a full game extension already registered this game ID, skip the
    // stub so it doesn't trigger the "game extension no longer included"
    // dialog.
    if ($.extensionGames.some((g) => g.id === game.id)) {
      return;
    }
    $.extensionStubs.push({ ext, game });
  };

  context.registerGameInfoProvider = (
    id: string,
    priority: number,
    expireMS: number,
    keys: string[],
    query: GameInfoQuery,
  ) => {
    gameInfoProviders.push({ id, priority, expireMS, keys, query });
  };

  context.registerModType = registerModType;

  context.registerGameInfoProvider(
    "game-path",
    0,
    1000,
    ["path"],
    (game: IGame & IDiscoveryResult) =>
      game.path == null || typeof game.path !== "string"
        ? PromiseBB.resolve({})
        : PromiseBB.resolve({
            path: {
              title: "Path",
              value: path.normalize(game.path),
              type: "path",
            },
          }),
  );

  context.registerGameInfoProvider(
    "game-store",
    15,
    60 * 1000,
    ["store"],
    (game: IGame & IDiscoveryResult) =>
      PromiseBB.resolve({
        store: {
          title: "Game Store",
          value: getGameStore(game.store)?.name ?? context.api.translate("Unknown"),
          type: "string",
        },
      }),
  );

  context.registerGameInfoProvider("main", 30, 86400000, ["size", "size_nolinks"], queryGameInfo);

  const openGameFolder = (instanceIds: string[]) => {
    const discoveredGames = context.api.store.getState().settings.gameMode.discovered;
    let gamePath = getSafe(discoveredGames, [instanceIds[0], "path"], undefined);

    if (gamePath != null) {
      if (!gamePath.endsWith(path.sep)) {
        gamePath += path.sep;
      }
      window.api.shell.openFile(gamePath);
    }
  };

  const openModFolder = (instanceIds: string[]) => {
    const discoveredGames = context.api.store.getState().settings.gameMode.discovered;
    const discovered = getSafe(discoveredGames, [instanceIds[0]], undefined);
    if (discovered !== undefined) {
      try {
        let targetPath = getGame(instanceIds[0]).getModPaths(discovered.path)[""];
        if (!targetPath.endsWith(path.sep)) {
          targetPath += path.sep;
        }
        window.api.shell.openFile(targetPath);
      } catch (err) {
        log("warn", "failed to open mod directory", getErrorMessageOrDefault(err));
      }
    }
  };

  const gameIsDiscovered = (gameIds: string[]) =>
    context.api.getState().settings.gameMode.discovered[gameIds[0]]?.path !== undefined;

  context.registerAction("game-managed-buttons", 100, HideGameIcon, {});
  context.registerAction("game-unmanaged-buttons", 100, HideGameIcon, {});
  context.registerAction(
    "game-managed-buttons",
    105,
    "open-ext",
    {},
    "Open Game Folder",
    openGameFolder,
  );
  context.registerAction(
    "game-unmanaged-buttons",
    105,
    "open-ext",
    {},
    "Open Game Folder",
    openGameFolder,
    gameIsDiscovered,
  );
  context.registerAction(
    "game-managed-buttons",
    110,
    "open-ext",
    {},
    "Open Mod Folder",
    openModFolder,
  );
  context.registerAction(
    "game-unmanaged-buttons",
    110,
    "open-ext",
    {},
    "Open Mod Folder",
    openModFolder,
    gameIsDiscovered,
  );
  context.registerAction(
    "game-managed-buttons",
    120,
    "browse",
    {},
    "Manually Set Location",
    (instanceIds: string[]) => {
      browseGameLocation(context.api, instanceIds[0]);
    },
  );

  context.registerAction(
    "game-unmanaged-buttons",
    120,
    "browse",
    {},
    "Manually Set Location",
    (instanceIds: string[]) => {
      browseGameLocation(context.api, instanceIds[0]);
    },
  );

  context.registerDashlet(
    "Recently Managed",
    2,
    2,
    175,
    RecentlyManagedDashlet,
    (state: IState) => !state.settings.window.useModernLayout,
    undefined,
    undefined,
  );

  const onScan = (paths: string[]) => $.gameModeManager.startSearchDiscovery(paths);
  const onSelectPath = (basePath: string): PromiseBB<string> =>
    PromiseBB.resolve(
      context.api.selectDir({
        defaultPath: basePath,
      }),
    );

  context.registerDialog("game-search-paths", PathSelectionDialog, () => ({
    onScan,
    onSelectPath,
  }));

  context.once(() => {
    const store: Redux.Store<IState> = context.api.store;
    const events = context.api.events;

    context.api.ext["awaitProfileSwitch"] = () => awaitProfileSwitch(context.api);

    const gameModeManager = new GameModeManager(
      context.api,
      $.extensionGames,
      $.extensionStubs,
      (gameMode: string) => {
        log("debug", "gamemode activated", gameMode);
        events.emit("gamemode-activated", gameMode);
      },
    );
    $.gameModeManager = gameModeManager;
    // the extension API's GameStoreHelper is a dumb adapter; hand it the
    // manager's store list once the manager exists
    GameStoreHelperInstance.attach(() => gameModeManager.gameStores);

    // synthesize the persisted Tier 0 games before the store attaches so
    // getGame consumers never see a window without them. Deliberately not
    // flag-gated: the flag only gates the management flows, the games
    // themselves must reappear on every startup.
    synthesizePersistedTierZeroGames(
      store.getState().persistent.gameMode.tier0,
      gameModeManager.games,
      (games) => gameModeManager.addGames(games),
    );

    context.api.onAsync<"register-tier-zero-game">("register-tier-zero-game", (entry) => {
      // persisting comes first: a crash between the steps resurfaces through the
      // startup synthesis above on the next run
      store.dispatch(setTierZeroGame(entry.gameId, entry));
      gameModeManager.addGames([makeTierZeroGame(entry)]);

      return Promise.resolve();
    });

    // the cleanup path of un-managing: registered without the flag so an
    // opt-in from before a flag flip can still be torn down
    context.api.onAsync<"remove-tier-zero-game">("remove-tier-zero-game", (gameId) => {
      const entry = store.getState().persistent.gameMode.tier0[gameId];
      if (entry === undefined) return Promise.resolve();

      store.dispatch(removeTierZeroGame(gameId));
      gameModeManager.removeGames([tierZeroGameId(entry.gameId)]);
      unregisterTierZeroGame(gameId);
      return Promise.resolve();
    });

    $.gameModeManager.attachToStore(store);

    // a stored game's Nexus Mods game comes from the installed extension, which the catalog
    // backfills once it has loaded, and from the Nexus Mods games list; store the games again
    // when either arrives
    context.api.onStateChange(
      ["app", "extensions"],
      (prev: Record<string, IExtensionState>, current: Record<string, IExtensionState>) => {
        const changed = Object.entries(current ?? {}).some(
          ([key, extension]) =>
            extension.nexus?.gameId !== prev?.[key]?.nexus?.gameId ||
            extension.nexus?.gameDomain !== prev?.[key]?.nexus?.gameDomain,
        );
        if (changed) {
          gameModeManager.dispatchKnownGames();
        }
      },
    );
    void nexusGamesProm().then(() => gameModeManager.dispatchKnownGames());

    // kick the first store scan eagerly; store snapshots are then populated
    // independently of quick discovery (which triggers its own reload)
    void $.gameModeManager.startInitialScan();
    {
      const { discovered } = store.getState().settings.gameMode;
      const discoveredGames = new Set(
        Object.keys(discovered).filter((gameId) => discovered[gameId].path !== undefined),
      );
      if (process.env.VORTEX_E2E === "1") {
        log(
          "debug",
          "startup quick discovery disabled: VORTEX_E2E=1, tests manage game paths explicitly to ensure deterministic behaviour across machines",
        );
      } else {
        $.gameModeManager.startQuickDiscovery().then(() =>
          removeDisappearedGames(
            context.api,
            discoveredGames,
            $.extensionStubs.reduce((prev, stub) => {
              prev[stub.game.id] = stub.ext;
              return prev;
            }, {}),
          ),
        );
      }
    }

    context.api.onAsync<"discover-game">("discover-game", (gameId, store) => {
      if (process.env.VORTEX_E2E === "1") {
        log(
          "debug",
          "discover-game suppressed: VORTEX_E2E=1, tests manage game paths explicitly to ensure deterministic behaviour across machines",
          { gameId },
        );
        return Promise.resolve<string[]>([]);
      }

      const game = getGame(gameId);
      if (game !== undefined) {
        return $.gameModeManager.startQuickDiscovery(
          [game],
          store !== undefined ? { gameId, store } : undefined,
        );
      } else {
        return Promise.resolve<string[]>([]);
      }
    });

    // Reports the detected games' ids once the scan and its detection are done, with an
    // error saying which step failed if one did.
    events.on(
      "start-quick-discovery",
      (cb?: (detectedIds: string[], err?: Error, failure?: "discovery" | "detection") => void) => {
        const { discovered } = store.getState().settings.gameMode;
        const discoveredGames = new Set(
          Object.keys(discovered).filter((gameId) => discovered[gameId].path !== undefined),
        );
        // read after the scan, so it sees what the scan discovered
        const detectedIds = () => {
          const current = store.getState();
          const addedGameIds = new Set(
            Object.values(current.persistent.profiles).map((profile) => profile.gameId),
          );

          return listableDetectedIds(
            current.session.gameMode.detectedGames,
            current.session.gameMode.known,
            current.settings.gameMode.discovered,
            addedGameIds,
            {
              // same gating the detected section lists with, so a game doesn't
              // get reported as "new" when the section doesn't show it
              allowTierZero:
                FlagService.instance?.getFlag("vortex-tier-0-game-support") !== undefined,
              extensionGameIds: catalogExtensionGameIds(current),
            },
          );
        };

        $.gameModeManager
          .startQuickDiscovery()
          .then(() => removeDisappearedGames(context.api, discoveredGames))
          .then(() => {
            if (store.getState().session.gameMode.detectedGamesStatus === "failed") {
              cb?.(detectedIds(), new Error("Game detection failed"), "detection");
            } else {
              cb?.(detectedIds());
            }
          })
          .catch((err) => {
            const error = unknownToError(err);

            error["attachLogOnReport"] = true;
            context.api.showErrorNotification("Discovery failed", err);
            cb?.(detectedIds(), error, "discovery");
          });
      },
    );

    context.api.onAsync<"discover-tools">("discover-tools", (gameId) =>
      $.gameModeManager.startToolDiscovery(gameId),
    );

    events.on("start-discovery", () => {
      try {
        const state = context.api.getState();
        const initPromise: PromiseBB<void> =
          state.settings.gameMode.searchPaths.length > 0
            ? PromiseBB.resolve()
            : PromiseBB.resolve(getDriveList(context.api))
                .catch(() => [])
                .then((drives) => {
                  context.api.store.dispatch(setGameSearchPaths(drives));
                });

        initPromise.then(() => {
          context.api.store.dispatch(setDialogVisible("game-search-paths"));
        });
      } catch (err) {
        context.api.showErrorNotification("Failed to search for games", err);
      }
    });
    events.on("cancel-game-scan", () => {
      log("info", "received cancel game scan");
      $.gameModeManager.stopQuickDiscovery();
      $.gameModeManager.stopSearchDiscovery();
    });

    events.on("cancel-discovery", () => {
      log("info", "received cancel discovery");
      $.gameModeManager.stopSearchDiscovery();
    });

    events.on("refresh-game-info", (gameId: string, callback: (err: Error) => void) => {
      refreshGameInfo(store, gameId)
        .then(() => callback(null))
        .catch((err) => callback(err));
    });

    events.on("manually-set-game-location", (gameId: string, callback: (err: Error) => void) => {
      browseGameLocation(context.api, gameId)
        .then(() => callback(null))
        .catch((err) => callback(unknownToError(err)));
    });

    const prepareGameMode = (
      oldGameId: string,
      newGameId: string,
      currentProfileId: string,
    ): Promise<void> => {
      if (newGameId === undefined) {
        return Promise.resolve();
      }
      log("debug", "change game mode", { oldGameId, newGameId });

      if (getGame(newGameId) === undefined) {
        return Promise.reject(new Error(`Attempt to switch to unknown game "${newGameId}"`));
      }

      const id = context.api.sendNotification({
        title: "Preparing game for modding",
        message: getGame(newGameId).name,
        type: "activity",
      });

      // Important: This happens after the profile has already been activated
      //   and while the ui is usable again so at this point the user can already
      //   switch the game/profile again. The code below has to be able to deal with that
      return Promise.resolve($.gameModeManager.setupGameMode(newGameId))
        .then(() => {
          // only calling to check if it works, some game extensions might discover
          // a setup-error when trying to resolve the mod path
          const discovery = discoveryByGame(store.getState(), newGameId);
          if (discovery === undefined || discovery.path === undefined) {
            return Promise.reject(new ProcessCanceled("The game is no longer discovered"));
          }
          getGame(newGameId).getModPaths(discovery.path);
        })
        .then(() => $.gameModeManager.setGameMode(oldGameId, newGameId, currentProfileId))
        .catch((err) => {
          if (err instanceof UserCanceled || err instanceof ProcessCanceled) {
            // The other branches all surface the failure via showError /
            // sendNotification (which log themselves). UserCanceled and
            // ProcessCanceled are intentionally silent for the user, but
            // they still cause setNextProfile(undefined) below, so log
            // here. Otherwise the resulting profile clear is invisible
            // when diagnosing reports of "Vortex bounced me back to the
            // dashboard".
            log("info", "game mode change canceled", {
              newGameId,
              reason: err instanceof UserCanceled ? "UserCanceled" : "ProcessCanceled",
              error: err.message,
            });
          } else if (err instanceof SetupError || err instanceof DataInvalid) {
            showError(store.dispatch, "Failed to set game mode", err, {
              allowReport: false,
              message: newGameId,
              id: "failed-to-set-gamemode",
            });
          } else {
            const error = unknownToError(err);
            if (getErrorCode(error) === "ENOENT") {
              context.api.sendNotification({
                message: "Failed to set game mode",
                type: "error",
                actions: [
                  {
                    title: "More",
                    action: (dismiss) => {
                      context.api.showDialog(
                        "error",
                        "Failed to set game mode",
                        {
                          bbcode: context.api.translate(
                            "Vortex attempted to manage the game and has " +
                              'encountered a missing file:[br][/br]"{{errPath}}".[br][/br][br][/br]' +
                              "Depending on recent changes on your environment and/or the game store through " +
                              "which the game has been purchased, this error could be due to several factors:[br][/br][list]" +
                              "[*]The game might be only partially installed/uninstalled or in a corrupt state" +
                              "[*]The game store through which you purchased the game might require additional steps " +
                              "to enable modding capabilities" +
                              "[*]You may have to run the game at least once for certain folders to be created/unlocked" +
                              "[*]You might have installed an unrecognized game variant. Please inform the game extension developer[/list]",
                            { replace: { errPath: (error as NodeJS.ErrnoException).path } },
                          ),
                        },
                        [{ label: "Close" }],
                      );
                    },
                  },
                ],
              });
            } else {
              error["attachLogOnReport"] = true;
              showError(store.dispatch, "Failed to set game mode", error, {
                message: newGameId,
                id: "failed-to-set-gamemode",
              });
            }
          }
          // unset profile
          store.dispatch(setNextProfile(undefined));
        })
        .finally(() => {
          context.api.dismissNotification(id);
        });
    };

    // Switching profiles is itself a settings change, which queues the "settings-changed" checks.
    // The deployment check fails until the game's setup has created the mod folders, so hold those
    // checks until setup is done. They run once afterwards.
    const changeGameMode = (
      oldGameId: string,
      newGameId: string,
      currentProfileId: string,
    ): Promise<void> => {
      // async so a synchronous throw becomes a rejection, withSuppressedTests only releases its hold
      // once the promise settles
      const prepare = async () => prepareGameMode(oldGameId, newGameId, currentProfileId);
      const { withSuppressedTests } = context.api.ext;
      return withSuppressedTests !== undefined
        ? withSuppressedTests(["settings-changed"], prepare)
        : prepare();
    };

    context.api.onStateChange(
      ["settings", "profiles", "activeProfileId"],
      (prev: string, current: string) => {
        const state = store.getState();
        const oldGameId = getSafe(state, ["persistent", "profiles", prev, "gameId"], undefined);
        const newGameId = getSafe(state, ["persistent", "profiles", current, "gameId"], undefined);
        log("debug", "active profile id changed", {
          prev,
          current,
          oldGameId,
          newGameId,
        });
        const prom =
          oldGameId !== newGameId
            ? changeGameMode(oldGameId, newGameId, current)
            : Promise.resolve();

        prom.then(() => {
          const game = {
            ...currentGame(state),
            ...currentGameDiscovery(state),
          };

          if (oldGameId !== newGameId && game.name !== undefined) {
            const t = context.api.translate;

            // context.api.sendNotification({
            //   type: 'info',
            //   title: 'Game',
            //   message: game.name,
            //   displayMS: 4000,
            // });
          }
          return null;
        });
      },
    );

    const processMonitor = new ProcessMonitor(context.api);
    interface IRunningMap {
      [exePath: string]: IRunningTool;
    }
    context.api.onStateChange(
      ["session", "base", "toolsRunning"],
      (prev: IRunningMap, current: IRunningMap) => {
        const exePaths = Object.keys(current);
        if (exePaths.length > 0) {
          // no effect if it's already running
          processMonitor.start();
        } else {
          processMonitor.end();
        }
      },
    );

    {
      // login/logout transitions: favourites are user-scoped, so they are cleared
      // on logout and (re)requested on login. A different account may have
      // different favourites even though the machine payload is unchanged, which
      // is why the unchanged-payload skip has to be reset on login.
      let loggedIn = isLoggedIn(store.getState());
      context.api.onStateChange(["confidential", "account", "nexus"], () => {
        const nowLoggedIn = isLoggedIn(store.getState());
        if (loggedIn && !nowLoggedIn) {
          store.dispatch(clearFavouriteGames());
          if (store.getState().session.gameMode.detectedGamesStatus === "failed") {
            store.dispatch(setDetectedGamesStatus(undefined));
          }
        } else if (!loggedIn && nowLoggedIn) {
          resetDetectedGamesHash();
          void requestDetectedGames(context.api).catch((err) =>
            log("warn", "detected-games: unexpected failure", { err }),
          );
        }

        loggedIn = nowLoggedIn;
      });
    }

    {
      const profile: IProfile = activeProfile(store.getState());
      const { commandLine } = store.getState().session.base;
      if (
        profile !== undefined &&
        commandLine.game === undefined &&
        commandLine.profile === undefined
      ) {
        const gameMode = VortexGameId(profile.gameId);
        const discovery = store.getState().settings.gameMode.discovered[gameMode];
        if (discovery !== undefined && discovery.path !== undefined && isGameRegistered(gameMode)) {
          changeGameMode(undefined, gameMode, profile.id).then(() => null);
        } else if (isGameRegistered(gameMode)) {
          // Game extension is loaded but the game is no longer discovered
          // (e.g. uninstalled) — clear the active profile
          store.dispatch(setNextProfile(undefined));
        }
        // If the game isn't registered the extension may not be installed yet
        // (e.g. community extension pending install). Don't clear the profile —
        // removeDisappearedGames/stubs will handle offering to install it.
      }
    }
  });

  return true;
}

export default init;

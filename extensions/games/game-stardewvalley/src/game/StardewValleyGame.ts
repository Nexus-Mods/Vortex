/**
 * Implements Vortex game integration for Stardew Valley.
 */
import path from "path";

import { fs, util, VortexGameId } from "@nexusmods/vortex-api";
import type { types } from "@nexusmods/vortex-api";

import { GAME_ID, MODS_REL_PATH } from "../common";
import { SMAPI_EXE } from "../installers/smapi";
import { deploySMAPI } from "../smapi/lifecycle";
import { findSMAPIMod } from "../smapi/selectors";
import { downloadAndInstallSMAPI } from "../smapi/workflow";

type QueryPath = NonNullable<types.IGame["queryPath"]>;
type Setup = NonNullable<types.IGame["setup"]>;

/**
 * Vortex `IGame` implementation for Stardew Valley.
 *
 * This class defines how Vortex discovers and launches the game, where mods
 * should be deployed, and what setup should happen when the game mode is
 * activated.
 *
 * Key responsibilities:
 * - game discovery and executable metadata
 * - default mod path and setup flow
 * - SMAPI presence checks and install/deploy recommendation prompt
 */
export default class StardewValleyGame implements types.IGame {
  public context: types.IExtensionContext;
  public id: VortexGameId = GAME_ID;
  public name: string;
  public logo: string = "assets/gameart.jpg";
  public requiredFiles: string[];
  public environment: { [key: string]: string } = {
    SteamAPPId: "413150",
  };
  public details: { [key: string]: any } = {
    steamAppId: 413150,
  };
  public supportedTools: any[] = [
    {
      id: "smapi",
      name: "SMAPI",
      logo: "assets/smapi.png",
      executable: () => SMAPI_EXE,
      requiredFiles: [SMAPI_EXE],
      shell: true,
      exclusive: true,
      relative: true,
      defaultPrimary: true,
    },
  ];
  public mergeMods: boolean = true;
  public requiresCleanup: boolean = true;
  // Keep the existing Windows shell-launch behaviour and use the same path for
  // Linux/macOS, where `StardewValley` is a wrapper script.
  public shell: boolean = true;
  // Fallback locations to search for the game, if store discovery fails.
  public defaultPaths: string[];

  /**
   * Construct an instance.
   * @param context The Vortex extension context.
   */
  constructor(context: types.IExtensionContext, declaration: types.ExtensionDeclaration) {
    this.context = context;
    this.name = declaration.games[GAME_ID]!.name;
    this.requiredFiles = process.platform == "win32" ? ["Stardew Valley.exe"] : ["StardewValley"];

    this.defaultPaths = [
      // Linux
      process.env.HOME + "/GOG Games/Stardew Valley/game",
      process.env.HOME + "/.local/share/Steam/steamapps/common/Stardew Valley",

      // Mac
      "/Applications/Stardew Valley.app/Contents/MacOS",
      process.env.HOME +
        "/Library/Application Support/Steam/steamapps/common/Stardew Valley/Contents/MacOS",

      // Windows
      "C:\\Program Files (x86)\\GalaxyClient\\Games\\Stardew Valley",
      "C:\\Program Files (x86)\\GOG Galaxy\\Games\\Stardew Valley",
      "C:\\Program Files (x86)\\Steam\\steamapps\\common\\Stardew Valley",
    ];
  }

  /**
   * Query known stores/default locations for the install path.
   */
  public queryPath: QueryPath = (async () => {
    // First try querying the known game stores, by their known IDs
    const game = await Promise.resolve(
      util.GameStoreHelper.findByAppId([
        "413150",
        "1453375253",
        "ConcernedApe.StardewValleyPC",
      ]).catch(() => undefined),
    );

    if (game !== undefined) {
      return game.gamePath;
    }

    // If that doesn't work, try the default locations for each platform
    for (const defaultPath of this.defaultPaths) {
      if (await this.getPathExistsAsync(defaultPath)) {
        return defaultPath;
      }
    }

    throw new Error("Stardew Valley install path not found");
  }) as unknown as QueryPath;

  public executable() {
    return process.platform == "win32" ? "Stardew Valley.exe" : "StardewValley";
  }

  public queryModPath() {
    return MODS_REL_PATH;
  }

  /**
   * Runs when Stardew Valley is selected in Vortex.
   * Ensures the Mods folder is writable and, if SMAPI is missing from the
   * game install folder, shows an install/deploy recommendation.
   */
  public setup: Setup = (async (discovery) => {
    if (discovery.path === undefined) {
      throw new Error("Stardew Valley install path is not set");
    }

    await fs.ensureDirWritableAsync(path.join(discovery.path, MODS_REL_PATH));

    const smapiPath = path.join(discovery.path, SMAPI_EXE);
    const smapiFound = await this.getPathExistsAsync(smapiPath);
    if (!smapiFound) {
      this.recommendSmapi();
    }
  }) as unknown as Setup;

  /**
   * Shows a SMAPI warning with a one-click Deploy/Get action.
   */
  private recommendSmapi() {
    const smapiMod = findSMAPIMod(this.context.api);
    const title = smapiMod ? "SMAPI is not deployed" : "SMAPI is not installed";
    const actionTitle = smapiMod ? "Deploy" : "Get SMAPI";
    const action = () =>
      (smapiMod ? deploySMAPI(this.context.api) : downloadAndInstallSMAPI(this.context.api)).then(
        () => this.context.api.dismissNotification?.("smapi-missing"),
      );

    this.context.api.sendNotification?.({
      id: "smapi-missing",
      type: "warning",
      title,
      message: "SMAPI is required to mod Stardew Valley.",
      actions: [
        {
          title: actionTitle,
          action,
        },
      ],
    });
  }

  /**
   * Asynchronously check whether a file or directory path exists.
   */
  private async getPathExistsAsync(inputPath: string): Promise<boolean> {
    try {
      await fs.statAsync(inputPath);
      return true;
    } catch (err) {
      return false;
    }
  }
}

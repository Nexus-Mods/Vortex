const Bluebird = require("bluebird");
const path = require("path");
const winapi = require("winapi-bindings");
const { fs, util } = require("@nexusmods/vortex-api");

const executable = process.platform === "linux" ? "PrisonArchitect" : "Prison Architect64.exe";

const MODS_LOCAL =
  process.platform === "linux"
    ? path.join(util.getVortexPath("home"), ".Prison Architect", "mods")
    : path.resolve(
        util.getVortexPath("appData"),
        "..",
        "Local",
        "Introversion",
        "Prison Architect",
        "mods",
      );

const GAME_ID = "prisonarchitect";
const STEAM_ID = 233450;
const STEAM_DLL = "steam_api64.dll";

function requiresLauncher(gamePath) {
  return fs
    .readdirAsync(gamePath)
    .then((files) =>
      files.find((file) => file.endsWith(STEAM_DLL)) !== undefined
        ? Bluebird.resolve({ launcher: "steam" })
        : Bluebird.resolve(undefined),
    )
    .catch((err) => Bluebird.reject(err));
}

function findGame() {
  try {
    const instPath = winapi.RegGetValue(
      "HKEY_LOCAL_MACHINE",
      "SOFTWARE\\Introversion Software\\Prison Architect",
      "Install Dir",
    );
    if (!instPath) {
      throw new Error("empty registry key");
    }
    return Bluebird.resolve(instPath.value);
  } catch (err) {
    return util.GameStoreHelper.findByAppId(STEAM_ID.toString(), "steam").then(
      (game) => game.gamePath,
    );
  }
}

async function getGameVersion(discoveryPath) {
  try {
    const fileData = await fs.readFileAsync(
      path.join(discoveryPath, "Launcher", "launcher-settings.json"),
      { encoding: "utf8" },
    );
    const data = JSON.parse(fileData);
    return Bluebird.resolve(data.version);
  } catch (err) {
    return Bluebird.reject(new util.DataInvalid("Failed to parse game version"));
  }
}

function setup(discovery) {
  return fs.ensureDirWritableAsync(MODS_LOCAL, () => Bluebird.resolve());
}

function main(context, declaration) {
  context.registerGame({
    id: GAME_ID,
    name: declaration.games[GAME_ID].name,
    logo: "gameart.jpg",
    mergeMods: true,
    queryPath: findGame,
    queryModPath: () => MODS_LOCAL,
    //requiresLauncher,
    executable: () => executable,
    getGameVersion,
    requiredFiles: [executable],
    environment: {
      SteamAPPId: STEAM_ID.toString(),
    },
    details: {
      steamAppId: STEAM_ID,
    },
    setup,
  });

  return true;
}

module.exports = {
  default: main,
};

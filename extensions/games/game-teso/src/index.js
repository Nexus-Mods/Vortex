const { log, util } = require("@nexusmods/vortex-api");

const path = require("path");
const winapi = require("winapi-bindings");

function findGame() {
  try {
    let regKey =
      process.arch === "x32"
        ? "Software\\Zenimax_Online\\Launcher"
        : "Software\\Wow6432Node\\Zenimax_Online\\Launcher";

    const instPath = winapi.RegGetValue("HKEY_LOCAL_MACHINE", regKey, "InstallPath");
    if (!instPath) {
      throw new Error("empty registry key");
    }
    return Promise.resolve(path.join(instPath.value, "Launcher"));
  } catch (err) {
    return util.GameStoreHelper.findByName("The Elder Scrolls Online", "steam").then(
      (game) => game.gamePath,
    );
  }
}

function modPath() {
  return path.join(util.getVortexPath("documents"), "Elder Scrolls Online", "live", "Addons");
}

function main(context, declaration) {
  context.registerGame({
    id: "teso",
    name: declaration.games.teso.name,
    mergeMods: true,
    queryPath: findGame,
    queryModPath: modPath,
    logo: "gameart.jpg",
    executable: () => "Bethesda.net_Launcher.exe",
    requiredFiles: [],
    environment: {
      SteamAPPId: "306130",
    },
    details: {
      steamAppId: 306130,
      nexusPageId: "elderscrollsonline",
      hashFiles: [
        "../The Elder Scrolls Online/game/game_player.version",
        "../The Elder Scrolls Online/depot/depot.version",
        "Bethesda.net_Launcher.version",
      ],
    },
  });

  return true;
}

module.exports = {
  default: main,
};

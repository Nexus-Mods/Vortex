const Bluebird = require("bluebird");
const path = require("path");
const { fs, log, util } = require("@nexusmods/vortex-api");

function findGame() {
  return util.GameStoreHelper.findByName("Factorio", "steam").then((game) => game.gamePath);
}

function modPath() {
  return process.platform === "win32"
    ? path.join(util.getVortexPath("appData"), "Factorio", "mods")
    : path.join(util.getVortexPath("home"), ".factorio", "mods");
}

function gameExecutable() {
  return process.platform === "win32" ? "bin/x64/Factorio.exe" : "bin/x64/factorio";
}

function prepareForModding() {
  return fs.ensureDirAsync(modPath());
}

function main(context, declaration) {
  context.registerGame({
    id: "factorio",
    name: declaration.games.factorio.name,
    mergeMods: true,
    queryPath: findGame,
    queryModPath: modPath,
    logo: "gameart.jpg",
    executable: gameExecutable,
    requiredFiles: ["data/core/graphics/factorio.ico"],
    setup: prepareForModding,
    environment: {
      SteamAPPId: "427520",
    },
    details: {
      steamAppId: 427520,
    },
  });

  return true;
}

module.exports = {
  default: main,
};

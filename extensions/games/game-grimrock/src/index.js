const { fs, log, util } = require("@nexusmods/vortex-api");
const path = require("path");

const executable = process.platform == "linux" ? "Grimrock.bin.x86" : "grimrock.exe";

function findGame() {
  return util.GameStoreHelper.findByName("Legend of Grimrock", "steam").then(
    (game) => game.gamePath,
  );
}

function modPath() {
  return path.join(
    util.getVortexPath("documents"),
    "Almost Human",
    "Legend of Grimrock",
    "Dungeons",
  );
}

function prepareForModding() {
  return fs.ensureDirAsync(modPath());
}

function main(context, declaration) {
  context.registerGame({
    id: "grimrock",
    name: declaration.games.grimrock.name,
    mergeMods: true,
    queryPath: findGame,
    queryModPath: modPath,
    logo: "gameart.jpg",
    executable: () => executable,
    requiredFiles: [executable],
    setup: prepareForModding,
    environment: {
      SteamAPPId: "207170",
    },
    details: {
      steamAppId: 207170,
    },
  });

  return true;
}

module.exports = {
  default: main,
};

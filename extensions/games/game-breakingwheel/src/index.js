const { log, util } = require("@nexusmods/vortex-api");

const path = require("path");

function findGame() {
  return util.GameStoreHelper.findByName("Breaking Wheel", "steam").then((game) => game.gamePath);
}

function main(context, declaration) {
  context.registerGame({
    id: "breakingwheel",
    name: declaration.games.breakingwheel.name,
    mergeMods: true,
    queryPath: findGame,
    queryModPath: () => "ModdingTools",
    logo: "gameart.jpg",
    executable: () => "Ellie_Ball_Project.exe",
    requiredFiles: ["Ellie_Ball_Project.exe"],
    environment: {
      SteamAPPId: "545890",
    },
    details: {
      steamAppId: 545890,
    },
  });

  return true;
}

module.exports = {
  default: main,
};

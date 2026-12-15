const path = require("path");
const { log, util } = require("@nexusmods/vortex-api");

function findGame() {
  return util.GameStoreHelper.findByName("State of Decay: Year-One", "steam")
    .catch((err) =>
      err instanceof util.GameNotFound
        ? util.GameStoreHelper.findByName("State of Decay", "steam")
        : Promise.reject(err),
    )
    .then((game) => game.gamePath);
}

function main(context, declaration) {
  context.registerGame({
    id: "stateofdecay",
    name: declaration.games.stateofdecay.name,
    mergeMods: true,
    queryPath: findGame,
    queryModPath: () => "game",
    logo: "gameart.jpg",
    executable: () => "StateOfDecay.exe",
    requiredFiles: ["StateOfDecay.exe"],
    environment: {
      SteamAPPId: "241540",
    },
    details: {
      steamAppId: 241540,
    },
  });

  return true;
}

module.exports = {
  default: main,
};

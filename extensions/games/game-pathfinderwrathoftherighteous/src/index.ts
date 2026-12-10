import path from "node:path";

import { fs, types, util } from "@nexusmods/vortex-api";

const GAME_ID = "pathfinderwrathoftherighteous";
const STEAM_ID = "1184370";
const GOG_ID = "1207187357";

function findGame() {
  return util.GameStoreHelper.findByAppId([STEAM_ID, GOG_ID]).then((game) => game.gamePath);
}

function setup(discovery) {
  return fs.ensureDirWritableAsync(path.join(discovery.path, "Mods"));
}

async function resolveGameVersion(discoveryPath: string) {
  const versionFilepath = path.join(discoveryPath, "Wrath_Data", "StreamingAssets", "Version.info");
  try {
    const data = await fs.readFileAsync(versionFilepath, { encoding: "utf8" });
    const segments = data.split(" ");
    return segments[3]
      ? Promise.resolve(segments[3])
      : Promise.reject(new util.DataInvalid("Failed to resolve version"));
  } catch (err) {
    return Promise.reject(err);
  }
}

export default function main(context, declaration: types.ExtensionDeclaration) {
  context.requireExtension("modtype-umm");
  context.registerGame({
    id: GAME_ID,
    name: declaration.games[GAME_ID].name,
    logo: "gameart.jpg",
    mergeMods: true,
    queryPath: findGame,
    queryModPath: () => "Mods",
    executable: () => "Wrath.exe",
    getGameVersion: resolveGameVersion,
    requiredFiles: ["Wrath.exe"],
    environment: {
      SteamAPPId: STEAM_ID,
    },
    details: {
      steamAppId: +STEAM_ID,
    },
    setup,
  });
  context.once(() => {
    if (context.api.ext.ummAddGame !== undefined) {
      context.api.ext.ummAddGame({
        gameId: GAME_ID,
        autoDownloadUMM: true,
      });
    }
  });

  return true;
}

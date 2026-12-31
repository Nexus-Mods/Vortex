const Bluebird = require("bluebird");
const path = require("path");
const { fs, selectors, util } = require("@nexusmods/vortex-api");

const GAME_ID = "battletech";
const APPID = 637090;

function findGame() {
  return util.GameStoreHelper.findByAppId(APPID.toString(), "steam").then((game) => game.gamePath);
}

function prepareForModding(discovery) {
  return fs.ensureDirWritableAsync(path.join(discovery.path, "Mods"), () => Bluebird.resolve());
}

function gameExecutable() {
  return "BattleTech.exe";
}

function modPath() {
  return path.join(util.getVortexPath("documents"), "My Games", "BattleTech", "mods");
}

function resolveGameVersion(discoveryPath) {
  const versionPath = path.join(
    discoveryPath,
    "BattleTech_Data",
    "StreamingAssets",
    "version.json",
  );
  return fs.readFileAsync(versionPath, { encoding: "utf8" }).then((res) => {
    try {
      const data = JSON.parse(res);
      return data?.ProductVersion
        ? Bluebird.resolve(data.ProductVersion)
        : Bluebird.reject(new util.DataInvalid("Cannot resolve version"));
    } catch (err) {
      return Bluebird.reject(err);
    }
  });
}

function main(context, declaration) {
  context.registerGame({
    id: GAME_ID,
    name: declaration.games[GAME_ID].name,
    mergeMods: true,
    queryPath: findGame,
    queryModPath: modPath,
    logo: "gameart.jpg",
    executable: gameExecutable,
    getGameVersion: resolveGameVersion,
    requiredFiles: [gameExecutable(), "BattleTechLauncher.exe"],
    setup: prepareForModding,
    directoryCleaning: "all",
    environment: {
      SteamAPPId: APPID.toString(),
    },
    details: {
      steamAppId: APPID,
    },
  });

  context.once(() => {
    context.api.onAsync("added-files", async (profileId, files) => {
      const state = context.api.store.getState();
      const profile = selectors.profileById(state, profileId);
      if (profile?.gameId !== GAME_ID) {
        // don't care about any other games
        return;
      }
      const game = util.getGame(GAME_ID);
      const discovery = selectors.discoveryByGame(state, GAME_ID);
      const modPaths = game.getModPaths(discovery.path);
      const installPath = selectors.installPathForGame(state, GAME_ID);

      await Bluebird.map(files, async (entry) => {
        // only act if we definitively know which mod owns the file
        if (entry.candidates.length === 1) {
          const mod = util.getSafe(
            state.persistent.mods,
            [GAME_ID, entry.candidates[0]],
            undefined,
          );
          if (mod?.type === undefined) {
            // Mod no longer installed ?
            return Bluebird.resolve();
          }
          const relPath = path.relative(modPaths[mod.type ?? ""], entry.filePath);
          const targetPath = path.join(installPath, mod.id, relPath);
          // copy the new file back into the corresponding mod, then delete it. That way, vortex will
          // create a link to it with the correct deployment method and not ask the user any questions
          try {
            await fs.ensureDirAsync(path.dirname(targetPath));
            await fs.copyAsync(entry.filePath, targetPath);
            await fs.removeAsync(entry.filePath);
          } catch (err) {
            if (err instanceof util.UserCanceled || err.message.includes("are the same file")) {
              // Identical file already there? smells like user tampering to me!
              //  Either way, if the file is already there then we have no problems.
            } else {
              context.api.showErrorNotification("Failed to re-import mod file", err);
            }
          }
        }
      });
    });
  });

  return true;
}

module.exports = {
  default: main,
};

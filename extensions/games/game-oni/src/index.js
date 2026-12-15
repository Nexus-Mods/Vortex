const Bluebird = require("bluebird");
const path = require("path");
const winapi = require("winapi-bindings");
const { actions, fs, util } = require("@nexusmods/vortex-api");

const IsWin = process.platform === "win32";

const NexusId = "oxygennotincluded";
const Name = "Oxygen Not Included";
const ExeName = "OxygenNotIncluded";
const SteamId = 457140;

const UMM_DLL = "UnityModManager.dll";

function main(context, declaration) {
  context.requireExtension("modtype-umm");
  context.registerGame({
    id: NexusId,
    name: declaration.games[NexusId].name,
    logo: "gameart.jpg",
    mergeMods: true,
    queryPath: findGame,
    queryModPath: () => "Mods",
    executable: () => ExeName + ".exe",
    requiredFiles: [ExeName + ".exe"],
    environment: {
      SteamAPPId: SteamId.toString(),
    },
    details: {
      steamAppId: SteamId,
    },
    setup: setup,
  });

  function findGame() {
    return util.GameStoreHelper.findByAppId(SteamId.toString(), "steam").then(
      (game) => game.gamePath,
    );
  }

  function readRegistryKey(hive, key, name) {
    if (!IsWin) {
      return Bluebird.reject(new util.ProcessCanceled("registry is only available on Windows"));
    }

    try {
      const instPath = winapi.RegGetValue(hive, key, name);
      if (!instPath) {
        throw new Error("empty registry key");
      }
      return Bluebird.resolve(instPath.value);
    } catch (err) {
      return Bluebird.reject(new util.ProcessCanceled(err));
    }
  }

  function findUnityModManager() {
    return readRegistryKey("HKEY_CURRENT_USER", "Software\\UnityModManager", "Path").then((value) =>
      fs.statAsync(path.join(value, UMM_DLL)),
    );
  }

  function setup(discovery) {
    return fs
      .ensureDirWritableAsync(path.join(discovery.path, "Mods"), () => Bluebird.resolve())
      .then(() =>
        findUnityModManager().catch((err) => {
          return new Bluebird((resolve, reject) => {
            context.api.store.dispatch(
              actions.showDialog(
                "question",
                "Action required",
                { message: "You must install Unity Mod Manager to use mods with " + Name + "." },
                [
                  { label: "Cancel", action: () => reject(new util.UserCanceled()) },
                  {
                    label: "Go to the Unity Mod Manager page",
                    action: () => {
                      util.opn("https://www.nexusmods.com/site/mods/21/").catch((err) => undefined);
                      reject(new util.UserCanceled());
                    },
                  },
                ],
              ),
            );
          });
        }),
      );
  }

  return true;
}

module.exports = {
  default: main,
};

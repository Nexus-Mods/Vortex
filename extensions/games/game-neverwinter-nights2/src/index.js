const Bluebird = require("bluebird");
const path = require("path");
const winapi = require("winapi-bindings");
const { fs, util } = require("@nexusmods/vortex-api");

const GAME_ID = "neverwinter2";
const MODULE_EXT = ".mod";

function findGame() {
  if (process.platform !== "win32") {
    return Bluebird.reject(new Error("Currently only discovered on windows"));
  }
  try {
    const instPath = winapi.RegGetValue(
      "HKEY_LOCAL_MACHINE",
      "Software\\Wow6432Node\\obsidian\\nwn 2\\neverwinter",
      "Location",
    );
    if (!instPath) {
      throw new Error("empty registry key");
    }
    return Bluebird.resolve(instPath.value);
  } catch (err) {
    return Bluebird.reject(err);
  }
}

function modPath() {
  return path.join(util.getVortexPath("documents"), "Neverwinter Nights 2");
}

function overrideModPath() {
  return path.join(util.getVortexPath("documents"), "Neverwinter Nights 2", "override");
}

function modulesModPath() {
  return path.join(util.getVortexPath("documents"), "Neverwinter Nights 2", "modules");
}

function install(files) {
  const instructions = files
    .filter((file) => path.extname(path.basename(file)) === MODULE_EXT)
    .map((file) => ({
      type: "copy",
      source: file,
      destination: path.join("modules", path.basename(file)),
    }));

  return Bluebird.resolve({ instructions });
}

function testSupported(files, gameId) {
  if (GAME_ID !== gameId) {
    // Not NWN2
    return Bluebird.resolve({ supported: false, requiredFiles: [] });
  }

  // Only allow mods which contain .mod files - we "allow" .txt and .doc files in case the mod
  //  author included a readme file.
  const unsupportedFiles = files.filter(
    (file) =>
      path.extname(path.basename(file)) !== "" &&
      [".txt", ".doc", MODULE_EXT].indexOf(path.extname(file)) === -1,
  );

  return Bluebird.resolve({
    supported: unsupportedFiles.length === 0,
    requiredFiles: [],
  });
}

async function prepareForModding(discovery) {
  try {
    await fs.ensureDirWritableAsync(modulesModPath());
    await fs.ensureDirWritableAsync(overrideModPath());
  } catch (err) {
    return Bluebird.reject(err);
  }
}

function main(context, declaration) {
  context.registerGame({
    id: GAME_ID,
    name: declaration.games[GAME_ID].name,
    mergeMods: true,
    queryPath: findGame,
    queryModPath: modPath,
    logo: "gameart.jpg",
    executable: () => "nwn2.exe",
    requiredFiles: ["nwn2.exe"],
    setup: prepareForModding,
  });

  // This installer will only support mods with .mod files.
  context.registerInstaller("moduleinstaller", 25, testSupported, install);

  context.registerModType(
    "nwn2-override-mod",
    25,
    (gameId) => gameId === GAME_ID,
    () => overrideModPath(),
    () => Bluebird.resolve(false),
    { name: "NWN2 Override Mod" },
  );

  return true;
}

module.exports = {
  default: main,
};

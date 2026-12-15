import * as path from "path";

import { actions, fs, log, types, util } from "@nexusmods/vortex-api";
import Bluebird from "bluebird";
import {} from "redux-thunk";
import * as winapi from "winapi-bindings";

import { gameSupported, getPath } from "./gameSupport";

let gedosatoPath: string;

function getLocation(): Bluebird<string> {
  try {
    const instPath = winapi.RegGetValue(
      "HKEY_LOCAL_MACHINE",
      "Software\\Wow6432Node\\Durante\\GeDoSaTo",
      "InstallPath",
    );
    if (!instPath) {
      throw new Error("empty registry key");
    }
    return fs.statAsync(instPath.value as string).then(() => instPath.value as string);
  } catch (err) {
    return Bluebird.reject(err);
  }
}

function isTexture(file: string) {
  return file.endsWith(path.sep) || [".dds", ".png"].includes(path.extname(file).toLowerCase());
}

function allTextures(files: string[]): boolean {
  return files.find((file) => !isTexture(file)) === undefined;
}

let askGeDoSaTo: () => Bluebird<boolean>;

function testSupported(files: string[], gameId: string): Bluebird<types.ISupportedResult> {
  const isGeDoSaTo = gameSupported(gameId) && allTextures(files);
  const prom =
    !isGeDoSaTo || gedosatoPath !== undefined ? Bluebird.resolve(isGeDoSaTo) : askGeDoSaTo();

  return prom.then((choice) =>
    Bluebird.resolve({
      supported: isGeDoSaTo && choice,
      requiredFiles: [],
    }),
  );
}

function makeCopy(basePath: string, filePath: string): types.IInstruction {
  return {
    type: "copy",
    source: filePath,
    destination: basePath !== "." ? filePath.substring(basePath.length + 1) : filePath,
  };
}

function install(
  files: string[],
  destinationPath: string,
  gameId: string,
  progressDelegate: types.ProgressDelegate,
): Bluebird<types.IInstallResult> {
  const basePath = path.dirname(files.find(isTexture));
  const instructions: types.IInstruction[] = files
    .filter(
      (filePath) =>
        !filePath.endsWith(path.sep) &&
        (basePath === "." || filePath.startsWith(basePath + path.sep)),
    )
    .map((filePath) => makeCopy(basePath, filePath));

  return Bluebird.resolve({ instructions });
}

function isSupported(gameId: string): boolean {
  return gameSupported(gameId);
}

function init(context: types.IExtensionContext) {
  const getOutputPath = (game: types.IGame): string => {
    if (gedosatoPath !== undefined) {
      return path.join(gedosatoPath, "textures", getPath(game.id));
    } else {
      return undefined;
    }
  };

  const testGeDoSaTo = (instructions: types.IInstruction[]) =>
    Bluebird.resolve(
      allTextures(
        instructions
          .filter((instruction) => instruction.type === "copy")
          .map((instruction) => instruction.destination),
      ),
    );

  context.registerModType("gedosato", 50, isSupported, getOutputPath, testGeDoSaTo as any);
  context.registerInstaller("gedosato", 50, testSupported as any, install as any);

  askGeDoSaTo = (): Bluebird<boolean> => {
    return context.api.store
      .dispatch(
        actions.showDialog(
          "question",
          "GeDoSaTo not installed",
          {
            bbcode:
              "This looks like a mod that requires the tool GeDoSaTo<br />" +
              "To use it, you should cancel this installation now, get GeDoSaTo and then retry. " +
              "If you continue now, the mod may not be installed correctly and will not work " +
              "even after you install GeDoSaTo.<br />" +
              "Download from here: [url]https://community.pcgamingwiki.com/files/file/897-gedosato/[/url]<br />",
          },
          [{ label: "Cancel", default: true }, { label: "Ignore" }],
        ),
      )
      .then((result) =>
        result.action === "Ignore"
          ? Bluebird.resolve(true)
          : Bluebird.reject(new util.UserCanceled()),
      );
  };

  context.once(() => {
    return getLocation()
      .then((location) => {
        if (location === undefined) {
          log("info", "gedosato not installed or not found");
          return;
        }
        gedosatoPath = location;
      })
      .catch({ systemCode: 2 }, (err) => {
        log("info", "GeDoSaTo not installed");
      })
      .catch((err) => {
        log("warn", "failed to look for GeDoSaTo", { err: err.message });
      }) as any;
  });

  return true;
}

export default init;

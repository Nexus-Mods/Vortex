import { stat, rename, rm, writeFile, readdir, readFile } from "node:fs/promises";
import * as path from "node:path";

import { getErrorMessageOrDefault, unknownToError } from "@vortex/shared";
import * as _ from "lodash";
import SevenZip from "node-7z";

import { addExtension, forgetExtension, removeExtension } from "../../actions";
import { isValidBcp47 } from "../../bcp47";
import ExtensionManager from "../../ExtensionManager";
import { log } from "../../logging";
import type {
  ExtensionType,
  IExtension,
  ExtensionInfo,
  IAvailableExtension,
} from "../../types/extensions";
import type { IExtensionApi, IExtensionContext } from "../../types/IExtensionContext";
import type { IExtensionState, IState } from "../../types/IState";
import { DataInvalid } from "../../util/CustomErrors";
import { withTrackedActivity } from "../../util/errorHandling";
import getVortexPath from "../../util/getVortexPath";
import { INVALID_FILENAME_RE } from "../../util/util";
import { webpackRequireHack } from "../../util/webpack-hacks";
import {
  emitExtensionInstalled,
  type ExtensionInstallSource,
} from "../analytics/mixpanel/extensionInstallAnalytics";
import { toExtensionDeclaration } from "./extensionDeclaration";
import { parseExtensionInfo } from "./extensionInfo";
import {
  findDependencyInCatalog,
  findPreviousVersions,
  isAlreadyInstalled,
  findInstalledDependency,
} from "./queries";
import _sessionReducer from "./reducers";

class ContextProxyHandler implements ProxyHandler<any> {
  private mDependencies: string[] = [];

  public get(target, key: PropertyKey): any {
    if (key === "requireExtension") {
      return (dependencyId: string) => {
        this.mDependencies.push(dependencyId);
      };
    } else if (key === "optional") {
      return new Proxy(
        {},
        {
          get() {
            return () => undefined;
          },
        },
      );
    } else if (key === "api") {
      return {
        translate: (input) => input,
      };
    } else {
      return () => undefined;
    }
  }

  public get dependencies(): string[] {
    return this.mDependencies;
  }
}

async function installExtensionDependencies(api: IExtensionApi, extPath: string): Promise<void> {
  const handler = new ContextProxyHandler();
  const context = new Proxy<IExtensionContext>({} as IExtensionContext, handler);

  try {
    const extension: unknown = webpackRequireHack(path.join(extPath, "index.js"));
    const initFunc = ExtensionManager.getExtensionInitFunc(extension);
    if (initFunc === undefined) {
      log("warn", "extension has no init function, skipping dependency scan", {
        extPath,
      });

      return;
    }

    // an init function may read its declaration before it gets to its requireExtension calls
    const { contributes } = parseExtensionInfo(
      JSON.parse(await readFile(path.join(extPath, "info.json"), { encoding: "utf8" })),
    );
    initFunc(context, toExtensionDeclaration(contributes));

    const state = api.getState();
    const promises = handler.dependencies.map(async (dependencyId) => {
      if (findInstalledDependency(state.app.extensions, dependencyId) !== undefined) return;

      const toInstall = findDependencyInCatalog(state.session.extensions.available, dependencyId);
      if (!toInstall) return;

      if (isAlreadyInstalled(state.app.extensions, toInstall)) return;
      await api.emitAndAwait<"install-extension">("install-extension", toInstall);
    });

    await Promise.all(promises);
  } catch (unknownErr) {
    const err = unknownToError(unknownErr);
    // TODO: can't check for dependencies if the extension is already loaded
    //   and registers actions
    if (err.name === "TypeError" && err.message.startsWith("Duplicate action type")) return;
    throw err;
  }
}

function sanitize(input: string): string {
  const temp = input.replace(INVALID_FILENAME_RE, "_");
  const ext = path.extname(temp);
  if ([".7z", ".zip", ".rar"].includes(ext.toLowerCase())) {
    return path.basename(temp, path.extname(temp));
  } else {
    return path.basename(temp);
  }
}

/**
 * Clears the post-install `remove: true` flag for entries whose folder the new
 * install just renamed into place. Entries pointing at distinct, still-on-disk
 * folders keep their flag so the next startup's cleanup deletes them (#23295).
 */
export function clearStaleRemovalFlags(
  api: IExtensionApi,
  removedKeys: string[],
  destPath: string,
): void {
  const state: IState = api.getState();
  const extState = state.app.extensions ?? {};
  // Compare paths, not key strings: info.json `id` can decouple the state key
  // from the folder basename, and the archive-name fallback differs again.
  const normalizedDest = path.normalize(destPath).toLowerCase();
  removedKeys.forEach((key) => {
    const prevPath = extState[key]?.path;
    if (prevPath !== undefined && path.normalize(prevPath).toLowerCase() === normalizedDest) {
      api.store.dispatch(forgetExtension(key));
    }
  });
}

function removeOldVersion(api: IExtensionApi, modId: number): string[] {
  const state = api.getState();
  const previousVersions = findPreviousVersions(state.app.extensions ?? {}, { modId });

  if (previousVersions.length > 0) {
    log("info", "removing previous versions of the extension", {
      previousVersions,
    });
  }

  previousVersions.forEach(({ key }) => api.store.dispatch(removeExtension(key)));
  return previousVersions.map(({ key }) => key);
}

const requiredThemeFiles = ["variables.scss", "style.scss", "fonts.scss"];

/**
 * validate a theme extension. A theme extension can contain multiple themes, one directory
 * per theme, each is expected to contain at least one of
 * "variables.scss", "style.scss" or "fonts.scss"
 */
export async function validateTheme(extPath: string): Promise<void> {
  const entries = await readdir(extPath, { recursive: false, withFileTypes: true });
  const directories = entries.filter((entry) => entry.isDirectory());

  if (directories.length === 0)
    throw new DataInvalid("Expected a subdirectory containing the stylesheets");
  const promises = directories.map(async (dir) => {
    const files = await readdir(path.join(dir.parentPath, dir.name), {
      recursive: false,
      withFileTypes: true,
    });
    const hasOneRequiredFile = !!requiredThemeFiles.find((required) =>
      files.find((x) => x.name === required),
    );
    if (!hasOneRequiredFile) throw new DataInvalid("Theme not found");
  });

  await Promise.all(promises);
}

/**
 * validate a translation extension. Can only contain one BCP 47 named directory
 * (other directories are ignored) which needs to contain at least one json file
 */
export async function validateTranslation(extPath: string): Promise<void> {
  const entries = await readdir(extPath, { withFileTypes: true });
  const languageDirectories = entries.filter(
    (entry) => entry.isDirectory() && isValidBcp47(entry.name),
  );
  if (languageDirectories.length !== 1)
    throw new DataInvalid("Expected exactly one language subdirectory");

  const languageDirectory = languageDirectories[0];

  const languageEntries = await readdir(
    path.join(languageDirectory.parentPath, languageDirectory.name),
    { withFileTypes: true },
  );
  const hasJSONFile = languageEntries.find((x) => x.isFile() && path.extname(x.name) === ".json");
  if (!hasJSONFile) throw new DataInvalid("No translation files");
}

/**
 * validate an extension. It has to contain an index.js and info.json on the top-level
 */
export async function validateExtension(extPath: string): Promise<void> {
  await Promise.all([stat(path.join(extPath, "index.js")), stat(path.join(extPath, "info.json"))]);
}

interface InstallData {
  catalogEntry?: IAvailableExtension;
  // the ids of the downloaded file, for when the catalog has no entry for it
  nexusIds?: { modId: number; fileId?: number };
  analytics?: InstallAnalytics;
}

interface InstallAnalytics {
  source: ExtensionInstallSource;
  gameDomain?: string;
  gameName?: string;
}

// Concurrent install attempts of the same archive (e.g. the update check firing
// more than once) would extract into the same ".installing" directory
// simultaneously and fail with "Cannot delete output file ... being used by
// another process" (#23454). Dedupe them onto a single in-flight promise.
const activeInstalls: Map<string, Promise<void>> = new Map();

function installExtension(
  api: IExtensionApi,
  archivePath: string,
  data?: InstallData,
): Promise<void> {
  const key = path.basename(archivePath).toLowerCase();
  const active = activeInstalls.get(key);

  if (active !== undefined) {
    return active;
  }

  const result = installExtensionImpl(api, archivePath, data).finally(() => {
    activeInstalls.delete(key);
  });

  activeInstalls.set(key, result);
  return result;
}

async function installExtensionImpl(
  api: IExtensionApi,
  archivePath: string,
  data?: InstallData,
): Promise<void> {
  const extensionsPath = path.join(getVortexPath("userData"), "plugins");
  let destPath: string;
  const tempPath = path.join(extensionsPath, path.basename(archivePath)) + ".installing";

  const extractor = new SevenZip();

  // the download's own ids name the file actually installed
  const modId = data?.nexusIds?.modId ?? data?.catalogEntry?.modId;
  const fileId = data?.nexusIds?.fileId ?? data?.catalogEntry?.fileId;

  await withTrackedActivity(
    "vortex.extension-manager",
    "extension.install",
    {
      "extension.archive": path.basename(archivePath),
      "extension.name": data?.catalogEntry?.name,
      "extension.type": data?.catalogEntry?.type,
    },
    async () => {
      try {
        await rm(tempPath, { recursive: true, force: true, maxRetries: 3 });
      } catch (err) {
        throw new DataInvalid(
          "Failed to remove files left over from a previous install attempt: " +
            `${getErrorMessageOrDefault(err)}. They may be locked by another process ` +
            "(e.g. an antivirus scan); please try again or restart your computer.",
        );
      }

      const result = await Promise.resolve(
        extractor.extractFull(archivePath, tempPath, { ssc: false }),
      );

      // node-7z can resolve (not reject) with a non-zero exit code or
      // a populated errors array on partial/failed extraction. Without
      // this check, validateInstall runs against an empty or partial
      // tempPath and we surface a misleading "needs index.js and
      // info.json on top-level" error instead of the real cause
      // (locked file, AV quarantine, corrupt download, etc.).
      const code = result?.code ?? 0;
      const errors = result?.errors ?? [];
      if (code !== 0 || errors.length > 0) {
        log(code !== 0 ? "error" : "warn", "extension extraction reported issues", {
          archivePath,
          tempPath,
          code,
          errors: errors.join("; "),
        });
      }

      if (code !== 0) {
        const detail = errors.length > 0 ? errors.join("; ") : `exit code ${code}`;
        throw new DataInvalid(`Failed to extract extension archive: ${detail}`);
      }

      const infoJsonPath = path.join(tempPath, "info.json");
      const isJavaScriptExtension = await validateExtension(tempPath)
        .then(() => true)
        .catch(() => false);

      let extensionInfo: ExtensionInfo | undefined = undefined;
      let guessedType: ExtensionType | undefined = undefined;

      // NOTE(erri120): themes and translations don't have an info.json file
      // only JavaScript extensions have one.
      if (isJavaScriptExtension) {
        const contents = await readFile(infoJsonPath, { encoding: "utf8" });
        extensionInfo = parseExtensionInfo(JSON.parse(contents));
      } else {
        const isTheme = await validateTheme(tempPath)
          .then(() => true)
          .catch(() => false);
        if (isTheme) {
          guessedType = "theme";
        } else {
          const isTranslation = await validateTranslation(tempPath)
            .then(() => true)
            .catch(() => false);
          if (isTranslation) {
            guessedType = "translation";
          } else {
            throw new DataInvalid(
              "Doesn't seem to contain a correctly packaged extension, theme or translation",
            );
          }
        }
      }

      const dirName = sanitize(extensionInfo?.id ?? path.basename(archivePath));
      destPath = path.join(extensionsPath, dirName);

      // Keys whose previous-version state entries were marked for removal during
      // this install. Cleared after the rename succeeds so the next launch's
      // state-flag-driven removal path in ExtensionManager doesn't wipe the
      // just-installed folder (#19527).
      const removedKeys = modId !== undefined ? removeOldVersion(api, modId) : [];

      // we don't actually expect the output directory to exist
      await rm(destPath, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
      await rename(tempPath, destPath);

      clearStaleRemovalFlags(api, removedKeys, destPath);

      const state: IExtensionState = {
        name: data?.catalogEntry?.name ?? extensionInfo?.name ?? path.basename(destPath),
        author: data?.catalogEntry?.author ?? extensionInfo?.author ?? "<unknown>",
        description: extensionInfo?.description ?? "<missing>",
        version: data?.catalogEntry?.version ?? extensionInfo?.version ?? "0.0.1",

        endorsed: "Undecided",
        remove: false,
        enabled: true,
        path: destPath,

        infoJsonId: extensionInfo?.id,

        modId,
        fileId,
        nexus:
          data?.catalogEntry?.gameId !== undefined && data.catalogEntry.gameDomain !== undefined
            ? { gameId: data.catalogEntry.gameId, gameDomain: data.catalogEntry.gameDomain }
            : undefined,
        type: data?.catalogEntry?.type ?? guessedType,
      };

      api.store.dispatch(addExtension(state));

      emitExtensionInstalled(api, state, {
        source: data?.analytics?.source,
        isUpdate: removedKeys.length > 0,
        gameDomain: data?.analytics?.gameDomain,
        gameName: data?.analytics?.gameName,
      });

      if (state.type === "theme" || state.type === "translation") return;

      // don't install dependencies for extensions that are already loaded because
      // doing so could cause an exception
      if (api.getLoadedExtensions().find((ext) => ext.path === destPath) === undefined) {
        await installExtensionDependencies(api, destPath);
      }
    },
  );
}

export default installExtension;

import * as path from "path";

import { getErrorCode, unknownToError } from "@vortex/shared";
import Bluebird from "bluebird";
import SevenZip from "node-7z";

import { setModAttribute } from "../../../extensions/mod_management/actions/mods";
import type { IInstallResult } from "../../../extensions/mod_management/types/IInstallResult";
import type { IMod, IModRule } from "../../../extensions/mod_management/types/IMod";
import { findModByRef } from "../../../extensions/mod_management/util/findModByRef";
import renderModName from "../../../extensions/mod_management/util/modName";
import {
  findRuleByRef,
  isRequiredRule,
  ruleInstallSpec,
} from "../../../extensions/mod_management/util/testModReference";
import { convertGameIdReverse } from "../../../extensions/nexus_integration/util/convertGameId";
import { log } from "../../../logging";
import type { IDialogResult } from "../../../types/IDialog";
import type { IExtensionApi } from "../../../types/IExtensionContext";
import { DataInvalid, ProcessCanceled } from "../../../util/CustomErrors";
import * as fs from "../../../util/fs";
import * as selectors from "../../../util/selectors";
import { makeQueue } from "../../../util/util";
import { MAX_PATCH_SIZE, MOD_TYPE, PATCHES_PATH, PATCH_OVERHEAD } from "../constants";
import { diffFiles, patchFiles } from "./bsdiff";
import { fileCRC32 } from "./fileCRC";

async function validatePatch(srcFilePath: string, patchFilePath: string) {
  const srcStats: fs.Stats = await fs.statAsync(srcFilePath);
  const patchStats: fs.Stats = await fs.statAsync(patchFilePath);
  if (patchStats.size - PATCH_OVERHEAD > srcStats.size * MAX_PATCH_SIZE) {
    throw new DataInvalid("patch too large");
  }
}

const queue = makeQueue();

export function scanForDiffs(
  api: IExtensionApi,
  gameId: string,
  modId: string,
  destPath: string,
  onProgress: (percent: number, text: string) => void,
): Bluebird<{ [filePath: string]: string }> {
  const state = api.getState();
  const mod = state.persistent.mods[gameId][modId];

  const stagingPath = selectors.installPathForGame(state, gameId);

  const localPath = path.join(stagingPath, mod.installationPath);
  const archive = state.persistent.downloads.files[mod.archiveId];

  if (archive === undefined) {
    throw new ProcessCanceled("Archive not found");
  }

  const choices = mod.attributes?.installerChoices;

  return queue(
    () =>
      new Bluebird((resolve, reject) => {
        api.events.emit(
          "simulate-installer",
          gameId,
          mod.archiveId,
          { choices },
          async (instRes: IInstallResult, tempPath: string) => {
            try {
              const rawGame = Array.isArray(archive.game) ? archive.game[0] : archive.game;
              const internalId = rawGame
                ? convertGameIdReverse(selectors.knownGames(state), rawGame) || rawGame
                : rawGame;
              const dlPath = selectors.downloadPathForGame(state, internalId);
              const archivePath = path.join(dlPath, archive.localPath);

              const sourceChecksums: { [fileName: string]: string } = {};
              const szip = new SevenZip();
              await szip.list(archivePath, undefined, async (entries) => {
                for (const entry of entries) {
                  if (entry.attr !== "D") {
                    try {
                      sourceChecksums[entry.name] = entry["crc"].toUpperCase();
                    } catch (err) {
                      api.showErrorNotification(
                        "Failed to determine checksum for file",
                        unknownToError(err),
                        {
                          message: entry.name,
                        },
                      );
                    }
                  }
                }
              });

              const result: { [filePath: string]: string } = {};

              for (const file of instRes.instructions.filter((instr) => instr.type === "copy")) {
                const srcCRC = sourceChecksums[file.source];
                const dstFilePath = path.join(localPath, file.destination);
                const dstCRC = await fileCRC32(dstFilePath);
                if (srcCRC !== dstCRC) {
                  onProgress(
                    undefined,
                    api.translate("Creating patch for {{fileName}}", {
                      replace: {
                        fileName: path.basename(file.source),
                      },
                    }),
                  );
                  log("debug", "found modified file", {
                    filePath: file.source,
                    srcCRC,
                    dstCRC,
                  });
                  const srcFilePath = path.join(tempPath, file.source);
                  const patchPath = path.join(destPath, file.destination + ".diff");
                  await fs.ensureDirWritableAsync(path.dirname(patchPath));
                  await diffFiles(srcFilePath, dstFilePath, patchPath);
                  try {
                    await validatePatch(srcFilePath, patchPath);
                    result[file.destination] = srcCRC;
                  } catch (err) {
                    await fs.removeAsync(patchPath);

                    const res: IDialogResult = await api.showDialog(
                      "error",
                      "Can't save local edits",
                      {
                        text:
                          'The local modifications to file "{{fileName}}" can not be included in ' +
                          "the collection.\n" +
                          "We don't allow edits that exceed a certain percentage " +
                          "of the original file size.\n" +
                          "If you continue anyway this file will be installed unmodified for users.",
                        parameters: {
                          fileName: file.source,
                        },
                      },
                      [{ label: "Cancel" }, { label: "Continue" }],
                    );

                    if (res.action === "Cancel") {
                      err["mayIgnore"] = false;
                      throw err;
                    }
                  }
                  log("debug", "patch created at", patchPath);
                }
              }
              resolve(result);
            } catch (err) {
              reject(err);
            }
          },
        );
      }),
    false,
  ) as Bluebird<{ [filePath: string]: string }>;
}

/**
 * The installed mods that a new revision of a collection patches differently than the old one
 * (`changed`) or no longer patches (`dropped`). The rules can't tell the changed ones: they hold the
 * checksum of the file before patching, which is the same for both. So this compares the patches
 * themselves, in the folders of the two revisions.
 *
 * Optional members are left out because an update doesn't install them again, and so are mods that
 * another collection patches too, because that would silently change the other collection's install.
 */
export async function findRepatchedMembers(
  mods: Record<string, IMod>,
  oldCollectionId: string,
  newRules: IModRule[],
  oldPath: string,
  newPath: string,
): Promise<{ changed: IMod[]; dropped: IMod[] }> {
  const patchedFiles = (rule: IModRule) => Object.keys(ruleInstallSpec(rule).patches ?? {});
  const patchCRC = async (collectionPath: string, rule: IModRule, filePath: string) => {
    try {
      const modPatches = path.join(collectionPath, PATCHES_PATH, rule.reference.description);
      return await fileCRC32(path.join(modPatches, filePath) + ".diff");
    } catch {
      return undefined;
    }
  };

  const oldRules = mods[oldCollectionId]?.rules ?? [];
  const newRequiredRules = newRules.filter(isRequiredRule);
  const otherPatchRules = Object.values(mods)
    .filter((mod) => mod.type === MOD_TYPE && mod.id !== oldCollectionId)
    .flatMap((collection) => collection.rules ?? [])
    .filter((rule) => rule.ignored !== true && patchedFiles(rule).length > 0);

  const changed: IMod[] = [];
  const dropped: IMod[] = [];
  for (const oldRule of oldRules.filter((rule) => patchedFiles(rule).length > 0)) {
    // with the install spec, because an unpatched copy of the mod can be installed next to this one
    const mod = findModByRef(oldRule.reference, mods, undefined, ruleInstallSpec(oldRule));
    const newRule = findRuleByRef(newRequiredRules, mod);
    if (newRule === undefined || findRuleByRef(otherPatchRules, mod) !== undefined) {
      continue;
    }
    if (patchedFiles(newRule).length === 0) {
      dropped.push(mod);
    }
    for (const filePath of patchedFiles(newRule)) {
      const newCRC = await patchCRC(newPath, newRule, filePath);
      if (newCRC !== undefined && newCRC !== (await patchCRC(oldPath, oldRule, filePath))) {
        changed.push(mod);
        break;
      }
    }
  }
  return { changed, dropped };
}

/**
 * What the file being patched looks like right after a failed patch, for the error report.
 * The patcher fails the same way for each of these, and each points at a different cause:
 * "missing" means it was moved or removed after its CRC was read (a move deployment, or a
 * reinstall), "symlink" means the patcher could not follow it, and "present" means it was
 * there but could not be opened, so something else held it.
 */
async function describeModFile(filePath: string): Promise<string> {
  try {
    const stats = await fs.lstatAsync(filePath);
    if (stats.isSymbolicLink()) {
      return "symlink";
    }
    return stats.isFile() ? "present" : "not a file";
  } catch (err) {
    const code = getErrorCode(err);
    return code === "ENOENT" ? "missing" : `unreadable (${code ?? "unknown"})`;
  }
}

// patch runs that have started and not finished yet
const pendingPatches = new Set<Promise<void>>();

/**
 * Resolves once no patch is running. Deployment waits on this: a deploy that runs while a mod
 * is being patched either moves the staged file away before the patcher opens it (move
 * deployment), or links the unpatched file into the game, which patching then replaces in
 * staging only (hardlink deployment). Patches that start while waiting are waited for too.
 */
export async function waitForPendingPatches(): Promise<void> {
  while (pendingPatches.size > 0) {
    await Promise.allSettled(pendingPatches);
  }
}

/**
 * Apply a collection's binary patches to an installed mod. Tracked from the moment it is
 * called, so a deployment that starts after this waits for it (see waitForPendingPatches).
 */
export function applyPatches(
  api: IExtensionApi,
  collection: IMod,
  gameId: string,
  modName: string,
  modId: string,
  patches: { [filePath: string]: string },
): Promise<void> {
  const run = applyPatchesNow(api, collection, gameId, modName, modId, patches);
  pendingPatches.add(run);
  run
    .finally(() => {
      pendingPatches.delete(run);
    })
    .catch(() => undefined);
  return run;
}

async function applyPatchesNow(
  api: IExtensionApi,
  collection: IMod,
  gameId: string,
  modName: string,
  modId: string,
  patches: { [filePath: string]: string },
): Promise<void> {
  const state = api.getState();
  const installPath = selectors.installPathForGame(state, gameId);
  const mod = state.persistent.mods[gameId][modId];
  const modPath = path.join(installPath, mod.installationPath);
  const patchesPath = path.join(installPath, collection.installationPath, PATCHES_PATH, modName);

  let anyFailed = false;
  for (const filePath of Object.keys(patches ?? {})) {
    const srcPath = path.join(modPath, filePath);
    try {
      const diffPath = path.join(patchesPath, filePath) + ".diff";
      // if the patch is missing, trigger the error here because bsdiff would produce a non-standard
      // string exception
      await fs.statAsync(diffPath);
      const srcCRC = await fileCRC32(srcPath);
      if (srcCRC === patches[filePath]) {
        await patchFiles(srcPath, srcPath + ".patched", diffPath);
        await fs.removeAsync(srcPath);
        await fs.renameAsync(srcPath + ".patched", srcPath);
        log("info", "patched", srcPath);
      } else {
        log("warn", "patch not applied because reference CRC differs", {
          filePath,
          srcCRC,
        });
      }
    } catch (err) {
      anyFailed = true;
      err["Collection"] = renderModName(collection);
      err["Mod file"] = await describeModFile(srcPath);
      api.showErrorNotification("failed to patch", unknownToError(err), {
        message: filePath,
      });
    }
  }

  if (anyFailed) {
    // The install and the collection driver record the patches on the mod before they are
    // applied, and a later collection pass treats a mod with matching patches as installed
    // correctly. Clearing the record makes that pass see the mod as not installed the way
    // the collection asks, so it installs it again and retries the patches instead of
    // keeping the unpatched files.
    log("warn", "clearing patch record after a failed patch", { modId });
    api.store.dispatch(setModAttribute(gameId, modId, "patches", undefined));
  }
}

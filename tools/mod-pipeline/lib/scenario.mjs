/** Building the scenario's folders and registering them with Vortex, and deleting them again. */

import { existsSync } from "node:fs";
import { chmod, mkdir, readdir, rename, rm, writeFile } from "node:fs/promises";
import * as path from "node:path";

import {
  ACTIVATOR_ID,
  GAME_ID,
  gameFiles,
  INI_FILE_NAMES,
  iniFolder,
  modsOf,
  PROFILE_EDGE_CASES,
  PROFILES,
  settingsFolders,
  STORE,
} from "../scenarios/skyrimse-edge-cases.mjs";
import { setPipelineFlag } from "./apply.mjs";
import { waitFor } from "./cdp.mjs";
import { isSetUp, MARKER } from "./context.mjs";
import { activeProfile, findStore, registerSetup } from "./renderer.mjs";
import { vortexAnswers } from "./vortex.mjs";

const STAGING_TAG = "__vortex_staging_folder";
const WRITES_AT_ONCE = 64;

/** Writes a file, making its folder first. */
async function write(filePath, content) {
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, content);
}

/**
 * `count` mods for runs at scale, each with a file of its own; each pair shares one more file, the
 * second set to load after the first, so a plan has conflicts to resolve.
 */
function scaleMods(count) {
  const idOf = (index) => `scale-${String(index).padStart(5, "0")}`;
  return Array.from({ length: count }, (_, index) => {
    const isSecond = index % 2 === 1;
    const hasPair = isSecond || index + 1 < count;
    const files = { [`scale/${String(index % 100).padStart(2, "0")}/mod-${index}.txt`]: null };
    if (hasPair) {
      files[`scale/shared/pair-${Math.floor(index / 2)}.txt`] = null;
    }
    return { id: idOf(index), after: isSecond ? idOf(index - 1) : undefined, files };
  });
}

/**
 * The mods to stage: the scenario's, a bulk mod with --files, scale mods with --mods, only one with
 * --mod.
 */
export function stagedMods(context) {
  const mods = modsOf(context);
  const bulkFiles = Number(context.option("files", "0"));
  if (bulkFiles > 0) {
    const files = {};
    for (let index = 0; index < bulkFiles; index++) {
      files[`bulk/${String(index % 100).padStart(2, "0")}/file-${index}.txt`] = null;
    }
    mods.push({ id: "bulk", files });
  }
  mods.push(...scaleMods(Number(context.option("mods", "0"))));
  const onlyId = context.option("mod");
  if (onlyId === undefined) {
    return mods;
  }
  const only = mods.find(({ id }) => id === onlyId);
  if (only === undefined) {
    throw new Error(`--mod is one of ${mods.map(({ id }) => id).join(", ")}`);
  }
  // the mod its rule names is not staged
  return [{ ...only, after: undefined }];
}

/** Throws when a settings folder exists that this tool did not make. */
export function checkSettingsFolders() {
  const realFolder = settingsFolders.find(
    (folder) => existsSync(folder) && !existsSync(path.join(folder, MARKER)),
  );
  if (realFolder !== undefined) {
    throw new Error(`${realFolder} exists; Vortex would write a real Epic Skyrim SE's settings`);
  }
}

/** Makes the settings folders, marked as this tool's, with the ini files Vortex expects. */
export async function buildSettingsFolders() {
  for (const folder of settingsFolders) {
    await write(path.join(folder, MARKER), "");
  }
  for (const iniName of INI_FILE_NAMES) {
    if (!existsSync(path.join(iniFolder, iniName))) {
      await write(path.join(iniFolder, iniName), "");
    }
  }
}

/** Deletes what an earlier run made: the root and the settings folders. */
export async function deleteLastSetup({ root, port, userDataPath }) {
  if (existsSync(root) && !isSetUp(root)) {
    throw new Error(`${root} was not made by this script; delete it yourself`);
  }
  if (await vortexAnswers(port)) {
    throw new Error(`a Vortex is running on debug port ${port}; close it first`);
  }
  try {
    // on Windows a running Vortex holds its user data open, so this fails with the setup whole
    if (existsSync(userDataPath)) {
      const doomed = `${userDataPath}.deleting`;
      await rm(doomed, { recursive: true, force: true });
      await rename(userDataPath, doomed);
    }
    // checkSettingsFolders has passed, so any settings folder that exists is this tool's
    for (const folder of [root, ...settingsFolders].filter((owned) => existsSync(owned))) {
      // the marker goes last, so a folder that couldn't be deleted whole is still this tool's
      for (const name of (await readdir(folder)).filter((child) => child !== MARKER)) {
        await rm(path.join(folder, name), { recursive: true, force: true });
      }
      await rm(folder, { recursive: true, force: true });
    }
  } catch (cause) {
    throw new Error(`couldn't delete the last setup; close its Vortex first (${cause.message})`, {
      cause,
    });
  }
}

/** Builds the game folder, the staged mods and the user data folders. */
export async function buildFolders(
  { root, gamePath, stagingPath, userDataPath, appDataPath },
  mods,
) {
  await write(path.join(root, MARKER), "");
  await Promise.all(
    gameFiles().map(({ relPath, content }) => write(path.join(gamePath, relPath), content)),
  );

  for (const mod of mods) {
    const files = Object.entries(mod.files).map(([relPath, content]) => ({
      filePath: path.join(stagingPath, mod.id, relPath),
      content: content ?? `${mod.id}/${relPath}`,
    }));
    for (const folder of new Set(files.map(({ filePath }) => path.dirname(filePath)))) {
      await mkdir(folder, { recursive: true });
    }
    for (let start = 0; start < files.length; start += WRITES_AT_ONCE) {
      await Promise.all(
        files.slice(start, start + WRITES_AT_ONCE).map(async ({ filePath, content }) => {
          await writeFile(filePath, content);
          if (mod.readOnly) {
            await chmod(filePath, 0o444);
          }
        }),
      );
    }
  }
  // the layout packages/e2e's prepareVortexInstance gives a Vortex with its own user data
  await mkdir(userDataPath, { recursive: true });
  await mkdir(path.join(appDataPath, "@vortex", "main"), { recursive: true });
}

/**
 * Registers the game, mods and profiles with the Vortex behind `session` and activates the first,
 * the pipeline flag set as `isPipelineOn` says.
 */
export async function registerWith(session, { gamePath, stagingPath }, mods, { isPipelineOn }) {
  const instanceId = await waitFor("Vortex to finish starting", () => session.evaluate(findStore));
  // before the profile's activation deploys it
  await setPipelineFlag(session, isPipelineOn);
  await write(
    path.join(stagingPath, STAGING_TAG),
    JSON.stringify({ instance: instanceId, game: GAME_ID }),
  );

  const installTime = new Date().toISOString();
  const profileOf = ({ id, name }) => ({
    id,
    gameId: GAME_ID,
    name,
    lastActivated: undefined,
    modState: Object.fromEntries(
      mods.map((mod) => [
        mod.id,
        { enabled: (mod.profile ?? PROFILE_EDGE_CASES) === id, enabledTime: 0 },
      ]),
    ),
  });
  await session.evaluate(registerSetup, {
    gameId: GAME_ID,
    store: STORE,
    activatorId: ACTIVATOR_ID,
    gamePath,
    stagingPath,
    mods: mods.map((mod) => ({
      id: mod.id,
      state: "installed",
      type: mod.type ?? "",
      installationPath: mod.id,
      attributes: { name: mod.id, installTime },
      rules: mod.after === undefined ? [] : [{ type: "after", reference: { id: mod.after } }],
      fileOverrides: mod.fileOverrides ?? [],
    })),
    profiles: PROFILES.map(profileOf),
  });

  // activating deploys the profile, which takes about 10 ms a mod at scale
  const result = await waitFor(
    "the Edge cases profile to activate",
    () => session.evaluate(activeProfile, PROFILE_EDGE_CASES),
    Math.max(120_000, mods.length * 30),
  );
  if (result.dialog !== undefined) {
    throw new Error(`Vortex is showing a dialog: "${result.dialog}"; answer it in the window`);
  }
}

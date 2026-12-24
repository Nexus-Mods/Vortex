import type { Dirent } from "node:fs";
import { lstat, readdir, rename, rm } from "node:fs/promises";
import * as path from "node:path";

import type { IGame } from "../../../types/IGame";

export function isWindowsGame(game: IGame | undefined, discoveryPath: string | undefined): boolean {
  if (!game || !discoveryPath) {
    return false;
  }
  try {
    const exe = game.executable(discoveryPath);
    return typeof exe === "string" && exe.toLowerCase().endsWith(".exe");
  } catch {
    return false;
  }
}

async function mergeDirectories(srcDir: string, dstDir: string): Promise<void> {
  const entries = await readdir(srcDir, { withFileTypes: true });
  for (const entry of entries) {
    const srcChild = path.join(srcDir, entry.name);
    const dstChild = path.join(dstDir, entry.name);
    let dstExists: boolean;
    let dstIsDir = false;
    try {
      const st = await lstat(dstChild);
      dstExists = true;
      dstIsDir = st.isDirectory();
    } catch {
      dstExists = false;
    }

    if (entry.isDirectory() && dstExists && dstIsDir) {
      await mergeDirectories(srcChild, dstChild);
    } else {
      if (dstExists) {
        await rm(dstChild, { recursive: true, force: true });
      }
      await rename(srcChild, dstChild);
    }
  }
  await rm(srcDir, { recursive: true, force: true });
}

async function moveEntryCaseSafe(
  parentDir: string,
  fromName: string,
  toName: string,
  isDir: boolean,
): Promise<void> {
  if (fromName === toName) {
    return;
  }
  const srcPath = path.join(parentDir, fromName);
  const dstPath = path.join(parentDir, toName);

  let dstExists: boolean;
  let dstIsDir = false;
  try {
    const st = await lstat(dstPath);
    dstExists = true;
    dstIsDir = st.isDirectory();
  } catch {
    dstExists = false;
  }

  if (dstExists) {
    if (isDir && dstIsDir) {
      await mergeDirectories(srcPath, dstPath);
    } else {
      await rm(dstPath, { recursive: true, force: true });
      await rename(srcPath, dstPath);
    }
    return;
  }

  await rename(srcPath, dstPath);
}

/**
 * Recursively collapses any case-colliding sibling entries inside `dir` itself
 * (e.g. an archive containing both `Textures/` and `textures/`).
 */
async function collapseInternalCaseCollisions(dir: string): Promise<number> {
  let renamedCount = 0;
  const entries = await readdir(dir, { withFileTypes: true });
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

  const canonicalByLower = new Map<string, { name: string; isDir: boolean }>();

  for (const entry of entries) {
    const low = entry.name.toLowerCase();
    const existing = canonicalByLower.get(low);
    if (existing && existing.name !== entry.name) {
      await moveEntryCaseSafe(dir, entry.name, existing.name, entry.isDirectory());
      renamedCount++;
    } else {
      canonicalByLower.set(low, { name: entry.name, isDir: entry.isDirectory() });
    }
  }

  const after = await readdir(dir, { withFileTypes: true });
  for (const entry of after) {
    if (entry.isDirectory()) {
      renamedCount += await collapseInternalCaseCollisions(path.join(dir, entry.name));
    }
  }
  return renamedCount;
}

async function alignWithDeployTarget(modDir: string, deployDir: string): Promise<number> {
  let deployEntries: Dirent[];
  try {
    deployEntries = await readdir(deployDir, { withFileTypes: true });
  } catch {
    return 0;
  }

  // Deterministic ASCII sort ensures capitalized canonical dirs (e.g. `Plugins`)
  // win over leftover lowercase siblings (e.g. `plugins`) if both exist in deployDir.
  deployEntries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

  const deployDirMap = new Map<string, string>();
  const deployFileMap = new Map<string, string>();
  for (const entry of deployEntries) {
    const low = entry.name.toLowerCase();
    if (entry.isDirectory()) {
      // Keep first seen if target already has duplicates; prefer capitalized standard if ambiguous
      if (!deployDirMap.has(low)) {
        deployDirMap.set(low, entry.name);
      }
    } else if (entry.isFile() || entry.isSymbolicLink()) {
      if (!deployFileMap.has(low)) {
        deployFileMap.set(low, entry.name);
      }
    }
  }

  let renamedCount = 0;
  const modEntries = await readdir(modDir, { withFileTypes: true });

  for (const entry of modEntries) {
    const low = entry.name.toLowerCase();
    let finalName = entry.name;

    if (entry.isDirectory()) {
      const targetName = deployDirMap.get(low);
      if (targetName && targetName !== entry.name) {
        await moveEntryCaseSafe(modDir, entry.name, targetName, true);
        finalName = targetName;
        renamedCount++;
      }
      if (targetName) {
        renamedCount += await alignWithDeployTarget(
          path.join(modDir, finalName),
          path.join(deployDir, targetName),
        );
      }
    } else if (entry.isFile()) {
      const targetName = deployFileMap.get(low);
      if (targetName && targetName !== entry.name) {
        await moveEntryCaseSafe(modDir, entry.name, targetName, false);
        renamedCount++;
      }
    }
  }

  return renamedCount;
}

/**
 * On case-sensitive filesystems (Linux), aligns an extracted Windows/Proton mod's
 * folder and file casing with existing folders/files in the game's deploy target so
 * Wine/Proton never sees split duplicate folders (e.g. `SFSE/plugins` vs `SFSE/Plugins`).
 */
export async function normalizeModDirectoryCase(
  modDir: string,
  deployTargetDir?: string,
): Promise<number> {
  let changes = await collapseInternalCaseCollisions(modDir);
  if (deployTargetDir) {
    changes += await alignWithDeployTarget(modDir, deployTargetDir);
  }
  return changes;
}

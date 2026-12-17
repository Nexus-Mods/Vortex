/** What the game and staging folders and the deployment manifests hold, and how two such differ. */

import { createHash } from "node:crypto";
import { readdir, readFile, stat } from "node:fs/promises";
import * as path from "node:path";

/** Every file under `folder` as its content hash, file id and link count; every folder as "folder". */
async function snapshotOf(folder) {
  const entries = new Map();
  for (const entry of await readdir(folder, { recursive: true, withFileTypes: true })) {
    const entryPath = path.join(entry.parentPath, entry.name);
    const relPath = path.relative(folder, entryPath);
    if (entry.isDirectory()) {
      entries.set(relPath, "folder");
    } else {
      try {
        const status = await stat(entryPath, { bigint: true });
        const hash = createHash("sha1")
          .update(await readFile(entryPath))
          .digest("hex");
        entries.set(relPath, `${hash}, file id ${status.ino}, ${status.nlink} links`);
      } catch (err) {
        // a file Vortex made and removed while the folder was listed, such as its write probe
        if (err?.code !== "ENOENT") {
          throw err;
        }
      }
    }
  }
  return entries;
}

/** The folders a proof compares, each with the name a report gives it. */
const snapshotFolders = ({ gamePath, stagingPath }) => [
  ["game folder", gamePath],
  ["staging", stagingPath],
];

/** Snapshots of every folder a proof compares, in `snapshotFolders` order. */
export const snapshotAll = (context) =>
  Promise.all(snapshotFolders(context).map(([, folder]) => snapshotOf(folder)));

/** How each folder of `after` differs from `before`, both from snapshotAll; a line per difference. */
export const folderDifferences = (context, before, after) =>
  snapshotFolders(context).flatMap(([name], index) =>
    differencesBetween(before[index], after[index]).map((line) => `${name} ${line}`),
  );

/** Each folder snapshotAll took, with its name and how many entries it holds. */
export const describeSnapshots = (context, snapshots) =>
  snapshotFolders(context)
    .map(([name], index) => `${snapshots[index].size} ${name} entries`)
    .join(" and ");

/** How `after` differs from `before`, one line per difference; a path is matched whatever its case. */
export function differencesBetween(before, after) {
  const differences = [];
  const afterByKey = new Map([...after.keys()].map((relPath) => [relPath.toLowerCase(), relPath]));
  for (const [relPath, entry] of before) {
    const nowAt = afterByKey.get(relPath.toLowerCase());
    if (nowAt === undefined) {
      differences.push(`gone: ${relPath}`);
      continue;
    }
    if (nowAt !== relPath) {
      differences.push(`renamed by letter case: ${relPath} is now ${nowAt}`);
    }
    if (after.get(nowAt) !== entry) {
      differences.push(`changed: ${relPath} (was ${entry}, is ${after.get(nowAt)})`);
    }
  }
  const beforeKeys = new Set([...before.keys()].map((relPath) => relPath.toLowerCase()));
  for (const relPath of after.keys()) {
    if (!beforeKeys.has(relPath.toLowerCase())) {
      differences.push(`new: ${relPath}`);
    }
  }
  return differences;
}

/** The game's manifests as one entry per manifest and per file it lists, without their save time. */
export async function manifestSnapshot({ gamePath, dataPath }) {
  const entries = new Map();
  for (const folder of [gamePath, dataPath]) {
    const names = (await readdir(folder)).filter((name) =>
      /^vortex\.deployment.*\.json$/.test(name),
    );
    for (const name of names) {
      const { files, ...header } = JSON.parse(await readFile(path.join(folder, name), "utf8"));
      delete header.deploymentTime;
      entries.set(name, JSON.stringify(header));
      for (const file of files) {
        entries.set(
          path.join(name, file.relPath),
          JSON.stringify(file, Object.keys(file).toSorted()),
        );
      }
    }
  }
  return entries;
}

/** The names today's deployment gives the tag in a folder it makes, by platform. */
const FOLDER_TAGS = new Set(["__folder_managed_by_vortex", ".__folder_managed_by_vortex"]);

/**
 * A disk snapshot without the manifests and their staging copies, which carry a save time, and
 * with each folder tag by its content only, as a run writes it anew.
 */
export const deployedEntriesIn = (snapshot) =>
  new Map(
    [...snapshot]
      .filter(([relPath]) => !path.basename(relPath).startsWith("vortex.deployment."))
      .map(([relPath, entry]) => [
        relPath,
        FOLDER_TAGS.has(path.basename(relPath)) ? entry.split(",")[0] : entry,
      ]),
  );

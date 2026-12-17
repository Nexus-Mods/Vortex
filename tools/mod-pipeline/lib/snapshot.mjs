/**
 * What the game and staging folders and the deployment manifests hold, as sorted lines that two
 * runs can compare as text, and how two such differ.
 */

import { createHash } from "node:crypto";
import { readdir, readFile, stat } from "node:fs/promises";
import * as path from "node:path";
import { diff } from "node:util";

/** The folders a snapshot holds, each with the name a report gives it. */
const snapshotFolders = ({ gamePath, stagingPath }) => [
  [gamePath, "game folder"],
  [stagingPath, "staging"],
];

/** A native relative path with forward slashes, the same on every platform. */
const withSlashes = (relPath) => relPath.split(path.sep).join("/");

/** A path relative to the setup's root, with forward slashes. */
const relPathOf = (root, entryPath) => withSlashes(path.relative(root, entryPath));

/**
 * Every entry under `folder` by its path relative to `root`: a folder as null, a file as its
 * content hash, file id, link count and whether it is read-only.
 */
async function entriesOf(root, folder) {
  const entries = new Map();
  for (const entry of await readdir(folder, { recursive: true, withFileTypes: true })) {
    const entryPath = path.join(entry.parentPath, entry.name);
    const relPath = relPathOf(root, entryPath);
    if (entry.isDirectory()) {
      entries.set(relPath, null);
    } else {
      try {
        const status = await stat(entryPath, { bigint: true });
        const hash = createHash("sha1")
          .update(await readFile(entryPath))
          .digest("hex");
        entries.set(relPath, {
          hash,
          fileId: status.ino,
          links: status.nlink,
          // without the owner's write bit
          readOnly: (status.mode & 0o200n) === 0n,
        });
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

/** The game and staging folders' entries, by their path relative to the setup's root. */
export async function takeSnapshot(context) {
  const folders = await Promise.all(
    snapshotFolders(context).map(([folder]) => entriesOf(context.root, folder)),
  );
  return new Map(folders.values().flatMap((entries) => entries));
}

/** How many entries of each folder a snapshot holds, such as "77 game folder and 80 staging entries". */
export function describeSnapshot(context, snapshot) {
  const relPaths = [...snapshot.keys()];
  const counts = snapshotFolders(context).map(([folder, name]) => {
    const prefix = `${relPathOf(context.root, folder)}/`;
    return `${relPaths.filter((relPath) => relPath.startsWith(prefix)).length} ${name}`;
  });
  return `${counts.join(" and ")} entries`;
}

/**
 * A snapshot for comparing two runs: without the manifests and their staging copies, which carry a
 * save time, and with a file id only where files are hardlinked, as a run writes the others anew.
 */
export const deployedEntriesIn = (snapshot) =>
  new Map(
    [...snapshot]
      .filter(([relPath]) => !path.posix.basename(relPath).startsWith("vortex.deployment."))
      .map(([relPath, entry]) => [
        relPath,
        entry?.links === 1n ? { ...entry, fileId: undefined } : entry,
      ]),
  );

/** The game's manifests as one entry per manifest and per file it lists, without their save time. */
export async function manifestSnapshot({ root, gamePath, dataPath }) {
  // the root as it appears inside JSON text
  const rootInJson = JSON.stringify(root).slice(1, -1);
  const textOf = (value, keys) => JSON.stringify(value, keys).replaceAll(rootInJson, "[ROOT]");
  const entries = new Map();
  for (const folder of [gamePath, dataPath]) {
    const names = (await readdir(folder)).filter((name) =>
      /^vortex\.deployment.*\.json$/.test(name),
    );
    for (const name of names) {
      const { files, ...header } = JSON.parse(await readFile(path.join(folder, name), "utf8"));
      delete header.deploymentTime;
      entries.set(name, textOf(header));
      for (const file of files) {
        entries.set(
          `${name}/${withSlashes(file.relPath)}`,
          textOf(file, Object.keys(file).toSorted()),
        );
      }
    }
  }
  return entries;
}

const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** The spreadsheet-column name of `index`: A to Z, then AA, AB and on. */
const letterName = (index) =>
  (index >= 26 ? letterName(Math.floor(index / 26) - 1) : "") +
  String.fromCharCode(65 + (index % 26));

/** Names each file id it is given with a letter, in the order it first sees them. */
function fileIdNamer() {
  const names = new Map();
  return (fileId) => {
    if (!names.has(fileId)) {
      names.set(fileId, letterName(names.size));
    }
    return names.get(fileId);
  };
}

/**
 * An entry's line: a folder as its path and a slash, a manifest entry as its path and text, a file
 * as its path, content hash, file id by the letter `nameOf` gives it, link count and `ro` when
 * read-only.
 */
function lineOf(relPath, entry, nameOf) {
  if (entry === null) {
    return `${relPath}/`;
  }
  if (typeof entry === "string") {
    return `${relPath}  ${entry}`;
  }
  return [
    relPath,
    `sha1:${entry.hash.slice(0, 8)}`,
    ...(entry.fileId === undefined ? [] : [`id ${nameOf(entry.fileId)}`]),
    `links ${entry.links}`,
    ...(entry.readOnly ? ["ro"] : []),
  ].join("  ");
}

/**
 * A snapshot as lines sorted by path whatever its case, so a path differing only in case sorts
 * beside it. Its file ids are named A, B and on in path order by `nameOf`, so the same disk gives
 * the same lines in any setup and files hardlinked to each other share a letter.
 */
export const snapshotLines = (snapshot, nameOf = fileIdNamer()) =>
  [...snapshot]
    .map(([relPath, entry]) => [relPath.toLowerCase(), relPath, entry])
    .toSorted(([aKey, a], [bKey, b]) => compare(aKey, bKey) || compare(a, b))
    .map(([, relPath, entry]) => lineOf(relPath, entry, nameOf));

/**
 * How `after` differs from `before`, both from takeSnapshot or both from manifestSnapshot: a `-`
 * line for each line gone and a `+` line for each line new, a changed entry giving one of each. A
 * file id keeps the letter it has in `before`.
 */
export function differencesBetween(before, after) {
  const nameOf = fileIdNamer();
  const was = snapshotLines(before, nameOf);
  const now = snapshotLines(after, nameOf);
  return diff(was, now)
    .filter(([change]) => change !== 0)
    .map(([change, line]) => `${change === 1 ? "-" : "+"} ${line}`);
}

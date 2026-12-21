/**
 * What an audit of the setup's disk finds, with no Vortex running: deployed files out of line with
 * the manifests and staging, files no manifest lists, game files that changed, generated files
 * that aren't as recorded, and what an Apply run left behind.
 */

import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import * as path from "node:path";

import { ACTIVATOR_ID, gameFiles, settingsFolders } from "../scenarios/skyrimse-edge-cases.mjs";
import { waitFor } from "./cdp.mjs";
import { check } from "./checks.mjs";
import { readManifests, shownBelow } from "./snapshot.mjs";
import {
  BACKUP_TAG,
  COPY_SUFFIX,
  GENERATED_FILES_RECORD,
  isFolderTag,
  isManifestFile,
} from "./vortexNames.mjs";

const statusOf = (filePath) => stat(filePath, { bigint: true }).catch(() => undefined);

const keyOf = (filePath) => filePath.toLowerCase();

/** Every file under `folder`, by its full path; none when there is no folder. */
async function filesUnder(folder) {
  if (!existsSync(folder)) {
    return [];
  }
  const entries = await readdir(folder, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name));
}

/** Each path the manifests deploy to, with the manifests that list it and the files staged for it. */
async function deployedPaths(context) {
  const byKey = new Map();
  for (const { name, manifest } of await readManifests(context)) {
    for (const file of manifest.files) {
      const deployedPath = path.join(manifest.targetPath, file.target ?? "", file.relPath);
      const listing = byKey.get(keyOf(deployedPath)) ?? { deployedPath, manifests: [], staged: [] };
      listing.manifests.push(`${name} from ${file.source}`);
      // a merged file is no single staged file's hardlink
      if (manifest.deploymentMethod === ACTIVATOR_ID && (file.merged ?? []).length === 0) {
        listing.staged.push(path.join(manifest.stagingPath, file.source, file.relPath));
      }
      byKey.set(keyOf(deployedPath), listing);
    }
  }
  return byKey;
}

/**
 * Each deployed path is there and, deployed by hardlink, is one of the files staged for it; two
 * manifests can list one path, as mods of different types can deploy to it.
 */
async function deployedFileFindings(listings, shown) {
  const findings = await Promise.all(
    [...listings.values()].map(async ({ deployedPath, manifests, staged }) => {
      const deployed = await statusOf(deployedPath);
      if (deployed === undefined) {
        return [`missing: ${shown(deployedPath)}, which ${manifests.join(" and ")} lists`];
      }
      if (staged.length === 0) {
        return [];
      }
      const stagedFiles = await Promise.all(staged.map(statusOf));
      if (stagedFiles.some((stagedFile) => stagedFile?.ino === deployed.ino)) {
        return [];
      }
      return [
        `not its staged file: ${shown(deployedPath)} is no hardlink of ` +
          staged.map(shown).join(" or "),
      ];
    }),
  );
  return findings.flat();
}

/**
 * Every other file in the game folder is the game's own as it shipped, or one Vortex keeps: a folder
 * tag, a manifest, or the backup of a game file a manifest deploys over.
 */
async function gameFolderFindings({ gamePath }, listings, shown) {
  const gameOwn = new Map(
    gameFiles().map(({ relPath, content }) => [keyOf(path.join(gamePath, relPath)), content]),
  );
  const findings = await Promise.all(
    (await filesUnder(gamePath)).map(async (filePath) => {
      const name = path.basename(filePath);
      if (listings.has(keyOf(filePath)) || isFolderTag(name) || isManifestFile(name)) {
        return [];
      }
      if (gameOwn.has(keyOf(filePath))) {
        const content = Buffer.from(gameOwn.get(keyOf(filePath)));
        return content.equals(await readFile(filePath)) ? [] : [`changed: ${shown(filePath)}`];
      }
      if (name.endsWith(BACKUP_TAG)) {
        return listings.has(keyOf(filePath.slice(0, -BACKUP_TAG.length)))
          ? []
          : [`a backup whose original no manifest deploys: ${shown(filePath)}`];
      }
      return [`deployed by no manifest: ${shown(filePath)}`];
    }),
  );
  return findings.flat();
}

/**
 * No run left a journal or a copy waiting to move into place. The files a run sets aside on purpose,
 * in the kept folders or beside a generated file, are Vortex's to keep.
 */
async function leftoverFindings(context, shown) {
  const journalFindings = [context.journalFile, context.gameJournalFile]
    .filter((journalFile) => existsSync(journalFile))
    .map((journalFile) => `an Apply run's journal is still there: ${shown(journalFile)}`);
  // generated files are deployed to the settings folders, and their copies wait beside them
  const copyFindings = (await Promise.all([context.gamePath, ...settingsFolders].map(filesUnder)))
    .flat()
    .filter((filePath) => filePath.endsWith(COPY_SUFFIX))
    .map((filePath) => `left by an Apply run: ${shown(filePath)}`);
  return [...journalFindings, ...copyFindings];
}

/** How many files Apply runs set aside in the kept folders, as a line each for a folder holding any. */
export async function keptFindings(context) {
  const findings = await Promise.all(
    [context.keptFolder, context.gameKeptFolder].map(async (keptFolder) => {
      const keptCount = (await filesUnder(keptFolder)).length;
      return keptCount === 0
        ? []
        : [`${keptCount} ${keptCount === 1 ? "file is" : "files are"} set aside in ${keptFolder}`];
    }),
  );
  return findings.flat();
}

/** Each generated file is where the staging folder's record says, with the content it records. */
async function generatedFileFindings({ stagingPath }, shown) {
  const recordFile = path.join(stagingPath, GENERATED_FILES_RECORD);
  if (!existsSync(recordFile)) {
    return [];
  }
  const { files } = JSON.parse(await readFile(recordFile, "utf8"));
  const findings = await Promise.all(
    files.map(async ({ destinationPath, fileHash, hashType }) => {
      const content = await readFile(destinationPath).catch(() => undefined);
      if (content === undefined) {
        return [`missing: ${shown(destinationPath)}, which ${GENERATED_FILES_RECORD} lists`];
      }
      if (hashType !== "md5") {
        return [`${GENERATED_FILES_RECORD} names a hash this tool can't check: ${hashType}`];
      }
      return createHash("md5").update(content).digest("hex") === fileHash
        ? []
        : [`changed: ${shown(destinationPath)} isn't what ${GENERATED_FILES_RECORD} records`];
    }),
  );
  return findings.flat();
}

/**
 * The audit's findings, a line each; none when the disk is as Vortex's records say. Paths under the
 * setup's root are shown relative to it.
 */
export async function auditFindings(context) {
  const shown = (filePath) => shownBelow(context.root, filePath);
  const listings = await deployedPaths(context);
  const findings = await Promise.all([
    deployedFileFindings(listings, shown),
    gameFolderFindings(context, listings, shown),
    leftoverFindings(context, shown),
    generatedFileFindings(context, shown),
  ]);
  return findings.flat();
}

/**
 * The audit's check, which its findings fail. With a Vortex running, as in a proof, it waits up to
 * half a minute for Vortex's own Apply runs to end, such as one writing generated files.
 */
export async function checkAudit(context, { isVortexRunning }) {
  if (isVortexRunning) {
    await waitFor(
      "Vortex's Apply runs to end",
      async () =>
        [context.journalFile, context.gameJournalFile].some((journalFile) =>
          existsSync(journalFile),
        )
          ? undefined
          : true,
      30_000,
    ).catch(() => undefined);
  }
  await check("the disk is as Vortex's records say", () => auditFindings(context));
}

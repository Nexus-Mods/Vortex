import {
  DestinationState,
  DiskEntryKind,
  folderKeyOf,
  HashType,
  inApplyOrder,
  isGeneratedFile,
  OperationKind,
  pathKeyOf,
  planDestinations,
  resolve,
  sameFile,
  type DiskEntry,
  type DiskScan,
  type FileSource,
  type GeneratedFileSource,
  type Lockfile,
  type PlannedDestination,
} from "@nexusmods/mod-pipeline";
import { PlannerStage, type PlannerOperationCounts } from "@vortex/nexus-api-v3";
import { getErrorMessageOrDefault, type VortexGameId, type VortexProfileId } from "@vortex/shared";
import { QualifiedPath } from "@vortex/shared/filesystem";
import { sortedIndexBy } from "lodash";

import { log } from "../../../logging";
import type { IExtensionApi } from "../../../types/IExtensionContext";
import { checksum } from "../../../util/checksum";
import { getGame } from "../../gamemode_management/util/getGame";
import LinkingActivator, { BACKUP_TAG, FOLDER_TAG_CONTENTS } from "../LinkingDeployment";
import { installPathForGame } from "../selectors";
import type { DeployedOperation } from "./appliedManifests";
import { type FolderTag, type StagedFiles } from "./apply/apply";
import { readDeployedGeneratedFiles } from "./deployedGeneratedFilesRecord";
import { entryIdOf, scanDeploymentTargets } from "./diskScan";
import { replaceGeneratedFiles } from "./generatedFiles";
import { countByOperation } from "./planTree";
import {
  gatherDeployedInput,
  gatherResolverInput,
  type HashStagedFile,
  type StagedFileFingerprint,
} from "./resolverInput";

/** A lockfile, and where its files are staged. */
export interface StagedLockfile {
  lockfile: Lockfile;
  stagedFiles: StagedFiles;
}

/** A deployment's plan: its lockfile, every destination as planned, and where its files are staged. */
export interface DeploymentPlan {
  lockfile: Lockfile;
  /** the lockfile it was planned against, which stays deployed when Apply refuses or rolls it back */
  previous: StagedLockfile;
  destinations: PlannedDestination[];
  stagedFiles: StagedFiles;
}

/** Where a BACKUP moves the game's original, and a RESTORE finds it. */
export const backupPathOf = (destinationPath: string) => destinationPath + BACKUP_TAG;

const elapsedMsSince = (startedAt: Temporal.Instant) =>
  Temporal.Now.instant().since(startedAt).total("milliseconds");

/**
 * Marks `stage`'s span from `start` on the performance timeline, where profilers and dev tools read
 * it; gives its length in milliseconds.
 */
const markStage = (stage: PlannerStage, start: number) =>
  performance.measure(`planner:${stage}`, { start, end: performance.now() }).duration;

/** What `run` returns, and how long it took. */
export async function timed<T>(run: () => Promise<T>): Promise<{ result: T; ms: number }> {
  const startedAt = Temporal.Now.instant();
  const result = await run();
  return { result, ms: elapsedMsSince(startedAt) };
}

/** What `run` returns, and how long it took, marked on the performance timeline as `stage`. */
export async function timedStage<T>(
  stage: PlannerStage,
  run: () => Promise<T>,
): Promise<{ result: T; ms: number }> {
  const start = performance.now();
  const result = await run();
  return { result, ms: markStage(stage, start) };
}

/** The stage a plan run got to, the first of its stages to fail, and how long each one took. */
export class PlanRunStages {
  #reached: PlannerStage;
  #failed: PlannerStage | undefined;
  readonly #msByStage = new Map<PlannerStage, number>();

  public constructor(first: PlannerStage) {
    this.#reached = first;
  }

  /** The stage that failed first, or else the last one started. */
  public get stage(): PlannerStage {
    return this.#failed ?? this.#reached;
  }

  /** How long `stage` took; null when it didn't run. */
  public msOf(stage: PlannerStage): number | null {
    return this.#msByStage.get(stage) ?? null;
  }

  /**
   * Runs `work` as `stage`, timing it and marking it on the performance timeline; the stage fails
   * the run when it fails first.
   */
  public async run<T>(stage: PlannerStage, work: () => T | Promise<T>): Promise<T> {
    this.#reached = stage;
    const start = performance.now();
    try {
      return await work();
    } catch (err) {
      this.#failed ??= stage;
      throw err;
    } finally {
      this.#msByStage.set(stage, markStage(stage, start));
    }
  }
}

const fingerprintKeyOf = (fingerprint: StagedFileFingerprint) =>
  `${fingerprint.size}:${fingerprint.modifiedTime.epochNanoseconds}:${entryIdOf(fingerprint)}`;

/** `hashFile`, hashing a staged file again only once its fingerprint changes. */
export function hashingChangedFilesOnly(
  hashFile: (filePath: string) => Promise<string>,
): HashStagedFile {
  const hashByPath = new Map<string, { fingerprintKey: string; hash: Promise<string> }>();
  return (stagedPath, fingerprint) => {
    const fingerprintKey = fingerprintKeyOf(fingerprint);
    const known = hashByPath.get(stagedPath);
    if (known?.fingerprintKey === fingerprintKey) {
      return known.hash;
    }
    const hash = hashFile(stagedPath);
    hashByPath.set(stagedPath, { fingerprintKey, hash });
    // a file that couldn't be hashed is hashed again next time
    hash.catch(() => {
      if (hashByPath.get(stagedPath)?.hash === hash) {
        hashByPath.delete(stagedPath);
      }
    });
    return hash;
  };
}

/** The lockfile the deployment manifests list, with the generated files last deployed. */
export async function seededLockfile(
  api: IExtensionApi,
  gameMode: VortexGameId,
  hashFile: HashStagedFile,
): Promise<StagedLockfile> {
  const startedAt = Temporal.Now.instant();
  const { input, notes, stagedFiles } = await gatherDeployedInput(api, gameMode, hashFile);
  // TODO(MOD-432): reads the generated files from the deployed generated files record
  const generatedFiles = await readDeployedGeneratedFiles(
    window.api.fs,
    installPathForGame(api.getState(), gameMode),
  );
  const lockfile = replaceGeneratedFiles(resolve(input), generatedFiles);
  log("info", "seeded previous lockfile from manifest", {
    gameMode,
    files: lockfile.files.length,
    notes: notes.length,
    firstNotes: notes.slice(0, 5),
    elapsedMs: elapsedMsSince(startedAt),
  });
  return { lockfile, stagedFiles };
}

export const operationsInApplyOrder = (destinations: readonly PlannedDestination[]) =>
  inApplyOrder(destinations.flatMap((destination) => destination.operations));

export function planAndLogOperations(
  gameMode: string,
  currentLockfile: Lockfile,
  previousLockfile: Lockfile,
  diskScan: DiskScan,
  scanMs: number,
): { planMs: number; counts: PlannerOperationCounts; destinations: PlannedDestination[] } {
  // expensive: a line per disk entry, hundreds of thousands on a large setup
  // diskScan.entries.forEach((d) => log("debug", "disk scan", d.path));

  // Now that we have both previous lockfile, current lockfile and the disk state do the actual planning
  const planStartedAt = Temporal.Now.instant();
  const destinations = planDestinations(currentLockfile, previousLockfile, diskScan, {
    backupPathOf,
  });
  const planMs = elapsedMsSince(planStartedAt);
  const countsByKind = countByOperation(destinations);
  // the telemetry schema keys ADD as link and REMOVE as unlink
  const counts: PlannerOperationCounts = {
    backup: countsByKind[OperationKind.Backup],
    link: countsByKind[OperationKind.Add],
    unlink: countsByKind[OperationKind.Remove],
  };

  log("info", "planner operations", {
    gameMode,
    roots: diskScan.roots.length,
    diskEntries: diskScan.entries.length,
    diskLinks: diskScan.entries.filter((entry) => entry.kind === DiskEntryKind.Link).length,
    backups: counts.backup,
    removes: countsByKind[OperationKind.Remove],
    adds: countsByKind[OperationKind.Add],
    scanMs,
    planMs,
  });

  return { planMs, counts, destinations };
}

/** The lockfile without the mod files at a generated file's destination, each logged. */
function withoutModFilesAt(
  lockfile: Lockfile,
  generatedFiles: readonly GeneratedFileSource[],
): Lockfile {
  const generatedKeys = new Set(
    generatedFiles.map(({ destinationPath }) => pathKeyOf(destinationPath)),
  );
  const files = lockfile.files.filter(({ destinationPath }) => {
    if (!generatedKeys.has(pathKeyOf(destinationPath))) {
      return true;
    }
    log("info", "a generated file takes the place of a mod file", { destinationPath });
    return false;
  });
  return { ...lockfile, files };
}

/**
 * Resolves the profile's lockfile while it scans the game's mod paths and the destinations
 * `previous` lists, each as its own stage of the run. Generated files stay out: their content
 * follows the deployment, so their own run writes them afterwards. A mod file where `previous`
 * holds a generated file stays out too.
 */
export async function resolveAndScan(
  api: IExtensionApi,
  gameMode: VortexGameId,
  profileId: VortexProfileId,
  previous: Lockfile,
  hashFile: HashStagedFile,
  stages: PlanRunStages,
): Promise<{
  current: StagedLockfile;
  /** the mods it resolved */
  mods: number;
  /** why the store's install record couldn't be read, when it couldn't */
  storeScanFailure: string | null;
  diskScan: DiskScan;
  scanMs: number;
}> {
  const [resolved, scanned] = await Promise.all([
    stages.run(PlannerStage.Resolve, async () => {
      const { input, stagedFilesFor, storeScanFailure } = await gatherResolverInput(
        api,
        profileId,
        hashFile,
      );
      const lockfile = withoutModFilesAt(resolve(input), generatedFilesOf(previous));
      return {
        current: { lockfile, stagedFiles: stagedFilesFor(lockfile.files) },
        mods: input.mods.length,
        storeScanFailure,
      };
    }),
    stages.run(PlannerStage.Scan, () => scanDeployedDestinations(api, gameMode, previous)),
  ]);
  return { ...resolved, ...scanned };
}

export const generatedFilesOf = (lockfile: Lockfile): GeneratedFileSource[] =>
  lockfile.files.filter(isGeneratedFile);

/** `staged` with these generated files in place of its own. */
export const withGeneratedFiles = (
  staged: StagedLockfile,
  generatedFiles: readonly GeneratedFileSource[],
): StagedLockfile => ({
  ...staged,
  lockfile: replaceGeneratedFiles(staged.lockfile, generatedFiles),
});

/**
 * Scans the game's mod folders and the destinations `previous` deployed mod files to; a deployment
 * leaves generated files to their own run.
 */
export async function scanDeployedDestinations(
  api: IExtensionApi,
  gameMode: VortexGameId,
  previous: Lockfile,
): Promise<{ diskScan: DiskScan; scanMs: number }> {
  const game = getGame(gameMode);
  const gamePath = api.getState().settings.gameMode.discovered[gameMode]?.path;
  const { result, ms } = await timed(() =>
    scanDeploymentTargets(
      Object.values(game.getModPaths(gamePath)),
      previous.files
        .filter((file) => !isGeneratedFile(file))
        .map(({ destinationPath }) => destinationPath),
    ),
  );
  return { diskScan: result, scanMs: ms };
}

/** Scans the folders of the generated files alone, hashing them. */
export async function scanGeneratedDestinations(
  generatedFiles: readonly GeneratedFileSource[],
): Promise<DiskScan> {
  return addGeneratedContentHashes(
    await scanDeploymentTargets(
      [],
      generatedFiles.map(({ destinationPath }) => destinationPath),
    ),
    generatedFiles,
  );
}

const entryPathOf = ({ path }: Pick<DiskEntry, "path">) => path;

/**
 * The index of the scan's entry at `destinationPath`, matched by path key within the range of
 * entries under its root, which a binary search over the sorted paths finds.
 */
export function entryIndexAt(diskScan: DiskScan, destinationPath: string): number | undefined {
  const destinationKey = pathKeyOf(destinationPath);
  const root = diskScan.roots.find((candidate) =>
    destinationKey.startsWith(folderKeyOf(candidate)),
  );
  if (root === undefined) {
    return undefined;
  }
  const prefix = root.endsWith("/") ? root : `${root}/`;
  const { entries } = diskScan;
  const start = sortedIndexBy(entries, { path: prefix }, entryPathOf);
  // "0" sorts right after "/", so no path under the root sorts at or after it
  const end = sortedIndexBy(entries, { path: `${prefix.slice(0, -1)}0` }, entryPathOf);
  for (let index = start; index < end; index++) {
    if (pathKeyOf(entries[index].path) === destinationKey) {
      return index;
    }
  }
  return undefined;
}

/**
 * Hashes each generated file on a fresh scan, in place, so one already holding its content plans
 * nothing. One that can't be read stays unhashed, so it is written.
 */
async function addGeneratedContentHashes(
  diskScan: DiskScan,
  generatedFiles: readonly GeneratedFileSource[],
): Promise<DiskScan> {
  for (const { destinationPath } of generatedFiles) {
    const index = entryIndexAt(diskScan, destinationPath);
    if (index === undefined) {
      continue;
    }
    const entry = diskScan.entries[index];
    if (entry.kind !== DiskEntryKind.File) {
      continue;
    }
    let content: Uint8Array;
    try {
      content = await window.api.fs.readFile(QualifiedPath.fromNative(entry.path));
    } catch (err) {
      log("warn", "couldn't read a generated file to compare it", {
        path: entry.path,
        error: getErrorMessageOrDefault(err),
      });
      continue;
    }
    diskScan.entries[index] = {
      ...entry,
      contentHash: { fileHash: checksum(Buffer.from(content)), hashType: HashType.Md5 },
    };
  }
  return diskScan;
}

/**
 * Where a plan's files are staged: an ADD's file where the current lockfile says, a REMOVE's where
 * the previous one does. Indexed on first use, so a plan Apply never runs costs nothing.
 */
function stagedFilesOfPlan(current: StagedLockfile, previous: StagedLockfile): StagedFiles {
  let listings: { fileByKey: Map<string, FileSource>; stagedFiles: StagedFiles }[] | undefined;
  return {
    pathOf: (file) => {
      listings ??= [current, previous].map(({ lockfile, stagedFiles }) => ({
        fileByKey: new Map(
          lockfile.files.map((listed) => [pathKeyOf(listed.destinationPath), listed]),
        ),
        stagedFiles,
      }));
      const key = pathKeyOf(file.destinationPath);
      const listing = listings.find(({ fileByKey }) => {
        const listed = fileByKey.get(key);
        return listed !== undefined && sameFile(listed, file);
      });
      return listing?.stagedFiles.pathOf(file);
    },
  };
}

/** A plan's operations in Apply's order, each ADD with where the current lockfile stages its file. */
export const deployedOperationsOf = (
  destinations: readonly PlannedDestination[],
  currentStagedFiles: StagedFiles,
): DeployedOperation[] =>
  operationsInApplyOrder(destinations).map((operation) => ({
    operation,
    stagedPath:
      operation.kind === OperationKind.Add ? currentStagedFiles.pathOf(operation.file) : undefined,
  }));

/** The destinations whose file left the lockfile and is gone from the disk, so nothing removes it. */
export const clearedDestinationsOf = (destinations: readonly PlannedDestination[]): string[] =>
  destinations
    .filter(({ state }) => state === DestinationState.RemovedMissing)
    .map(({ destinationPath }) => destinationPath);

/** The plan that takes the game from `previous` to `current` through `destinations`. */
export function deploymentPlanOf(
  current: StagedLockfile,
  previous: StagedLockfile,
  destinations: PlannedDestination[],
): DeploymentPlan {
  return {
    lockfile: current.lockfile,
    previous,
    destinations,
    stagedFiles: stagedFilesOfPlan(current, previous),
  };
}

/** The tag today's deployment writes into the folders it makes, and its purge reads. */
export const DEPLOYMENT_FOLDER_TAG: FolderTag = {
  name: LinkingActivator.NEW_TAG_NAME,
  contents: FOLDER_TAG_CONTENTS,
};

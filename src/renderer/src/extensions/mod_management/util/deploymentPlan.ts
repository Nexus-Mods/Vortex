import {
  DestinationState,
  DiskEntryKind,
  inApplyOrder,
  OperationKind,
  pathKeyOf,
  planDestinations,
  resolve,
  sameFile,
  type DiskScan,
  type FileSource,
  type Lockfile,
  type PlannedDestination,
} from "@nexusmods/mod-pipeline";
import { PlannerStage, type PlannerOperationCounts } from "@vortex/nexus-api-v3";
import type { VortexGameId, VortexProfileId } from "@vortex/shared";

import { log } from "../../../logging";
import type { IExtensionApi } from "../../../types/IExtensionContext";
import { getGame } from "../../gamemode_management/util/getGame";
import LinkingActivator, { BACKUP_TAG, FOLDER_TAG_CONTENTS } from "../LinkingDeployment";
import type { DeployedOperation } from "./appliedManifests";
import { type FolderTag, type StagedFiles } from "./apply/apply";
import { entryIdOf, scanDeploymentTargets } from "./diskScan";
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

/** What `run` returns, and how long it took. */
export async function timed<T>(run: () => Promise<T>): Promise<{ result: T; ms: number }> {
  const startedAt = Temporal.Now.instant();
  const result = await run();
  return { result, ms: elapsedMsSince(startedAt) };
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

  /** Runs `work` as `stage`, timing it; the stage fails the run when it fails first. */
  public async run<T>(stage: PlannerStage, work: () => T | Promise<T>): Promise<T> {
    this.#reached = stage;
    const startedAt = Temporal.Now.instant();
    try {
      return await work();
    } catch (err) {
      this.#failed ??= stage;
      throw err;
    } finally {
      this.#msByStage.set(stage, elapsedMsSince(startedAt));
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

/** The lockfile the deployment manifests list, without generated files. */
export async function seededLockfile(
  api: IExtensionApi,
  gameMode: VortexGameId,
  hashFile: HashStagedFile,
): Promise<StagedLockfile> {
  const startedAt = Temporal.Now.instant();
  const { input, notes, stagedFiles } = await gatherDeployedInput(api, gameMode, hashFile);
  const lockfile = resolve(input);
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
  const counts: PlannerOperationCounts = {
    backup: countsByKind[OperationKind.Backup],
    link: countsByKind[OperationKind.Link],
    unlink: countsByKind[OperationKind.Unlink],
  };

  log("info", "planner operations", {
    gameMode,
    roots: diskScan.roots.length,
    diskEntries: diskScan.entries.length,
    diskLinks: diskScan.entries.filter((entry) => entry.kind === DiskEntryKind.Link).length,
    backups: counts.backup,
    unlinks: counts.unlink,
    links: counts.link,
    scanMs,
    planMs,
  });

  return { planMs, counts, destinations };
}

/**
 * Resolves the profile's lockfile while it scans the game's mod paths and the destinations
 * `previous` lists, each as its own stage of the run.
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
  // TODO(MOD-144): add Vortex-generated files (plugins.txt, loadorder.txt) to both lockfiles with
  // withGeneratedFiles once Apply can write them; the plugin persistor writes them until then
  const [resolved, scanned] = await Promise.all([
    stages.run(PlannerStage.Resolve, async () => {
      const { input, stagedFilesFor, storeScanFailure } = await gatherResolverInput(
        api,
        profileId,
        hashFile,
      );
      const lockfile = resolve(input);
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

/** Scans the game's mod folders and the destinations `previous` deployed to. */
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
      previous.files.map(({ destinationPath }) => destinationPath),
    ),
  );
  return { diskScan: result, scanMs: ms };
}

/**
 * Where a plan's files are staged: a LINK's file where the current lockfile says, an UNLINK's where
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

/** A plan's operations in Apply's order, each LINK with where the current lockfile stages its file. */
export const deployedOperationsOf = (
  destinations: readonly PlannedDestination[],
  currentStagedFiles: StagedFiles,
): DeployedOperation[] =>
  operationsInApplyOrder(destinations).map((operation) => ({
    operation,
    stagedPath:
      operation.kind === OperationKind.Link ? currentStagedFiles.pathOf(operation.file) : undefined,
  }));

/** The destinations whose file left the lockfile and is gone from the disk, so nothing unlinks it. */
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

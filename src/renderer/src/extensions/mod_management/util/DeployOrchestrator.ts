import * as path from "node:path";

import { FileSourceKind, resolve, type Lockfile } from "@nexusmods/mod-pipeline";
import {
  PlannerComparison,
  PlannerPlanning,
  PlannerRunKind,
  PlannerStage,
} from "@vortex/nexus-api-v3";
import {
  getErrorMessageOrDefault,
  VortexDeploymentMethodId,
  VortexError,
  VortexGameId,
  VortexProfileId,
  type VortexErrorKind,
  type VortexModTypeId,
} from "@vortex/shared";

import { FlagService } from "../../../FlagService";
import { log } from "../../../logging";
import type { IExtensionApi } from "../../../types/IExtensionContext";
import type { IState } from "../../../types/IState";
import { fileMD5 } from "../../../util/checksum";
import getVortexPath from "../../../util/getVortexPath";
import {
  emitPlannerPlanEvent,
  type PlannerPlanFigures,
  type PlannerPlanRun,
} from "../../analytics/utils/plannerPlanEvent";
import { gameIdOfProfile, lastActiveProfileForGame } from "../../profile_management/selectors";
import type { IMergeResultByType } from "../modMerging";
import { installPathForGame } from "../selectors";
import {
  manifestFilesAfter,
  readManifestFiles,
  recordDeploymentSavingManifests,
} from "./appliedManifests";
import {
  apply,
  ApplyStatus,
  destinationOf,
  RefusalReason,
  resumeApply,
  type AppliedResult,
  type ApplyOptions,
  type ApplyResult,
  type FailedStep,
  type NothingToDoResult,
  type RefusedResult,
  type ResumeResult,
  type RolledBackResult,
  type RunOptions,
} from "./apply/apply";
import type { JournalPhase, JournalStorage } from "./apply/journal";
import { deploymentFailures } from "./deploymentFailures";
import {
  backupPathOf,
  clearedDestinationsOf,
  DEPLOYMENT_FOLDER_TAG,
  deployedOperationsOf,
  deploymentPlanOf,
  hashingChangedFilesOnly,
  operationsInApplyOrder,
  planAndLogOperations,
  PlanRunStages,
  resolveAndScan,
  scanDeployedDestinations,
  seededLockfile,
  timed,
  type DeploymentPlan,
  type StagedLockfile,
} from "./deploymentPlan";
import { addGeneratedFiles } from "./generatedFiles";
import { journalStorageAt } from "./journalStorage";
import { keepLastPlan } from "./lastPlans";
import { type LockfileContributions } from "./lockfileContributions";
import {
  gatherResolverInput,
  toPortablePath,
  type HashStagedFile,
  type ManifestFiles,
} from "./resolverInput";
import { compareWithManifests } from "./shadowComparison";

/** The game whose deployments are planned. */
export const PLANNED_GAME = VortexGameId("skyrimse");

/** The deployment method Apply deploys with. */
const APPLY_DEPLOYMENT_METHOD = VortexDeploymentMethodId("hardlink_activator");

/** How a deployment is planned. */
export const DeploymentPlanning = {
  /** planned, and the plan runs through Apply */
  ThroughApply: "through-apply",
  /** planned beside today's deployment, which changes the disk */
  BesideTodaysDeployment: "beside-todays-deployment",
  /** not planned; today's deployment changes the disk */
  Unplanned: "unplanned",
} as const;
export type DeploymentPlanning = (typeof DeploymentPlanning)[keyof typeof DeploymentPlanning];

/**
 * How a deployment of the game by this deployment method is planned. With the mod pipeline flag
 * on, a planned game deploys through Apply by hardlink. Planning hashes every staged file, so
 * other deployments of a planned game are planned only in dev builds or with the flag.
 */
export function deploymentPlanningFor(
  gameMode: VortexGameId,
  deploymentMethodId: VortexDeploymentMethodId,
): DeploymentPlanning {
  if (gameMode !== PLANNED_GAME) {
    return DeploymentPlanning.Unplanned;
  }
  // each flag read reports an evaluation
  const isModPipelineFlagOn = FlagService.instance?.getFlag("vortex-mod-pipeline") !== undefined;
  if (isModPipelineFlagOn && deploymentMethodId === APPLY_DEPLOYMENT_METHOD) {
    return DeploymentPlanning.ThroughApply;
  }
  return isModPipelineFlagOn || process.env.NODE_ENV === "development"
    ? DeploymentPlanning.BesideTodaysDeployment
    : DeploymentPlanning.Unplanned;
}

/** Whether the game's deployments by this deployment method run through Apply. */
export const isDeployingThroughApply = (
  gameMode: VortexGameId,
  deploymentMethodId: VortexDeploymentMethodId,
) => deploymentPlanningFor(gameMode, deploymentMethodId) === DeploymentPlanning.ThroughApply;

/** Where the journal of a game's Apply runs is kept, one per game. */
export const applyJournalFilePath = (gameMode: VortexGameId) =>
  path.join(getVortexPath("userData"), gameMode, "apply", "journal.ndjson");

/** Where a game's Apply runs keep the files they set aside, next to the staging folder. */
export const keptFolderPath = (stagingPath: string, gameMode: VortexGameId) =>
  path.join(path.dirname(stagingPath), "vortex-apply-kept", gameMode);

/**
 * An Apply progress callback that moves a progress bar from `from` to `to` percent, labelled by the
 * run's phase, reporting only when the whole percent or the phase changes.
 */
export function progressBarFor(
  report: (label: string, percent: number) => void,
  labelOfPhase: Record<JournalPhase, string>,
  from: number,
  to: number,
): NonNullable<RunOptions["onProgress"]> {
  let lastReported: { phase: JournalPhase; percent: number } | undefined;
  return (done, total, phase) => {
    const percent = Math.floor(from + ((to - from) * done) / total);
    if (lastReported?.phase === phase && lastReported.percent === percent) {
      return;
    }
    lastReported = { phase, percent };
    report(labelOfPhase[phase], percent);
  };
}

/** What an Apply run does. */
export const ApplyRunKind = PlannerRunKind;
export type ApplyRunKind = PlannerRunKind;

/** How the failure messages name each kind of run. */
const wordingOfRunKind: Record<ApplyRunKind, { noun: string; verb: string }> = {
  [ApplyRunKind.Deployment]: { noun: "deployment", verb: "deploy" },
  [ApplyRunKind.Purge]: { noun: "purge", verb: "purge" },
};

/** The error kinds of a failed Apply run; not bugs to report. */
export const APPLY_RUN_FAILURE_KINDS: ReadonlySet<VortexErrorKind> = new Set<VortexErrorKind>([
  "deployment:interrupted-run-unsettled",
  "deployment:apply-failed",
]);

/** The error a run through Apply fails with; not a bug to report. */
const applyFailedError = (
  runKind: ApplyRunKind,
  message: string,
  applyStatus?: Exclude<ApplyResult, AppliedResult>["status"],
) =>
  new VortexError(message, {
    kind: "deployment:apply-failed",
    runKind,
    ...(applyStatus === undefined ? {} : { applyStatus }),
  });

function failedStepDescriptionOf({ index, operation, cause }: FailedStep): string {
  const parts: string[] = [];
  if (index !== undefined) {
    parts.push(`step ${index + 1}`);
  }
  if (operation !== undefined) {
    parts.push(`${operation.kind} ${destinationOf(operation)}`);
  }
  parts.push(getErrorMessageOrDefault(cause));
  return parts.join(", ");
}

/** Why Apply refused a run, as a clause. */
function refusalCauseOf({ reason, path: refusedPath, cause }: RefusedResult, journalFile: string) {
  switch (reason) {
    case RefusalReason.JournalExists:
      return `an earlier deployment left its journal at ${journalFile}`;
    case RefusalReason.JournalUnavailable:
      return `the journal at ${journalFile} can't be used${cause === undefined ? "" : `: ${getErrorMessageOrDefault(cause)}`}`;
    case RefusalReason.GeneratedFile:
      return `the plan changes ${refusedPath}, a file Vortex generates`;
    case RefusalReason.NoStagedFile:
      return `the staged file for ${refusedPath} is missing`;
    case RefusalReason.InvalidPath:
      return `the plan holds a path it can't use: ${refusedPath}`;
    default: {
      const exhausted: never = reason;
      return exhausted;
    }
  }
}

/** Why a run that didn't apply failed, for the run's error. */
function failureMessageOf(
  result: Exclude<ApplyResult, AppliedResult>,
  journalFile: string,
  runKind: ApplyRunKind,
) {
  const { noun, verb } = wordingOfRunKind[runKind];
  switch (result.status) {
    case ApplyStatus.Refused:
      return `Vortex didn't ${verb}, because ${refusalCauseOf(result, journalFile)}`;
    case ApplyStatus.RolledBack:
      return result.failedAt === undefined
        ? `The ${noun} was undone`
        : `The ${noun} failed at ${failedStepDescriptionOf(result.failedAt)}, and was undone`;
    case ApplyStatus.RollbackFailed:
      return `The ${noun} failed, and undoing it stopped at ${failedStepDescriptionOf(result.rollbackFailedAt)}; the journal at ${journalFile} records what changed`;
    case ApplyStatus.Unfinished:
      return `The ${noun} changed every file but couldn't finish: ${getErrorMessageOrDefault(result.cause)}; the journal at ${journalFile} records what changed`;
    default: {
      const exhausted: never = result;
      return exhausted;
    }
  }
}

function notifyFilesSetAside(api: IExtensionApi, { kept }: AppliedResult, keptFolder: string) {
  if (kept.length > 0) {
    api.sendNotification?.({
      type: "warning",
      title: "Files set aside",
      message: `${kept.length} files Vortex didn't deploy were moved to ${keptFolder}`,
    });
  }
}

/** Why the run a killed deployment left can't be settled, as a clause. */
function settleFailureCauseOf(
  result: Exclude<ResumeResult, AppliedResult | RolledBackResult | NothingToDoResult>,
  journalFile: string,
) {
  switch (result.status) {
    case ApplyStatus.Refused:
      return refusalCauseOf(result, journalFile);
    case ApplyStatus.RollbackFailed:
      return `undoing the run in the journal at ${journalFile} stopped at ${failedStepDescriptionOf(result.rollbackFailedAt)}`;
    case ApplyStatus.Unfinished:
      return `finishing the run in the journal at ${journalFile} failed: ${getErrorMessageOrDefault(result.cause)}`;
    default: {
      const exhausted: never = result;
      return exhausted;
    }
  }
}

export interface SettleLeftoverDeploymentOptions {
  /** the game's journal file by default */
  journalFile?: string;
  /** the storage at `journalFile` by default */
  journal?: JournalStorage;
  onProgress?: RunOptions["onProgress"];
}

/**
 * Finishes the run a killed deployment of the game left in its journal, or undoes it when it can't
 * be finished; called with the activation lock held. Fails, naming the journal, while it can't.
 */
export async function settleLeftoverDeployment(
  api: IExtensionApi,
  gameMode: VortexGameId,
  {
    journalFile = applyJournalFilePath(gameMode),
    journal = journalStorageAt(journalFile),
    onProgress,
  }: SettleLeftoverDeploymentOptions = {},
): Promise<void> {
  if (gameMode !== PLANNED_GAME) {
    return;
  }
  const fs = window.api.fs;
  const result = await resumeApply({
    fs,
    journal,
    recordDeployment: recordDeploymentSavingManifests(api, gameMode, fs),
    folderTag: DEPLOYMENT_FOLDER_TAG,
    onProgress,
  });
  switch (result.status) {
    case ApplyStatus.NothingToDo:
      return;
    case ApplyStatus.Applied:
      api.sendNotification?.({ type: "info", message: "Interrupted deployment finished" });
      notifyFilesSetAside(
        api,
        result,
        keptFolderPath(installPathForGame(api.getState(), gameMode), gameMode),
      );
      return;
    case ApplyStatus.RolledBack:
      api.sendNotification?.({ type: "info", message: "Interrupted deployment undone" });
      return;
    default:
      throw new VortexError(
        `Vortex can't settle an interrupted deployment, because ` +
          `${settleFailureCauseOf(result, journalFile)}, so it won't deploy or purge this game`,
        { kind: "deployment:interrupted-run-unsettled", journalFile },
      );
  }
}

/** Adds the files contributions declare for the state the lockfile was resolved from. */
async function withGeneratedFiles(
  state: IState,
  gameMode: VortexGameId,
  profileId: VortexProfileId,
  contributions: LockfileContributions,
  lockfile: Lockfile,
): Promise<Lockfile> {
  const generatedFiles = await contributions.generatedFiles(state, gameMode, profileId);
  return addGeneratedFiles(lockfile, generatedFiles);
}

/** The overrides of a purge's run; each defaults to the game's own. */
export interface PlanAndApplyPurgeOptions {
  journalFile?: string;
  /** the storage at `journalFile` by default */
  journal?: JournalStorage;
  keptFolder?: string;
  onProgress?: RunOptions["onProgress"];
}

/** A deployment's plan, with what its run and its report need. */
export interface PlannedDeployment {
  gameMode: VortexGameId;
  plan: DeploymentPlan;
  /** the lockfile it deploys */
  current: StagedLockfile;
  // TODO(MOD-134): remove with deployed()
  /** the game's manifests as they were when it was planned */
  manifestFilesBefore: ManifestFiles;
  /** its plan run and what the run has measured so far; none for a purge */
  report?: PlanRunReport;
}

/** A plan run, and what it measured. */
export interface PlanRunReport {
  run: PlannerPlanRun;
  figures: PlannerPlanFigures;
}

/** How a deployment's plan reaches the disk, and by which deployment method. */
export interface PlanRunOptions {
  planning: PlannerPlanning;
  deploymentMethod: VortexDeploymentMethodId;
}

/** A plan run through Apply, by the deployment method Apply deploys with. */
export const THROUGH_APPLY: PlanRunOptions = {
  planning: PlannerPlanning.ThroughApply,
  deploymentMethod: APPLY_DEPLOYMENT_METHOD,
};

/** A new plan run: its id, what it plans, and how its plan reaches the disk. */
const newPlanRun = (
  kind: PlannerRunKind,
  { planning, deploymentMethod }: PlanRunOptions,
): PlannerPlanRun => ({
  plan_id: crypto.randomUUID(),
  run: kind,
  planning,
  deployment_method: deploymentMethod,
});

/**
 * Runs a deployment's steps in order (seed, resolve and scan, plan, apply, report) and holds what
 * they share. It only sequences: the steps do the work, and none of them reads what it holds.
 */
export class DeployOrchestrator {
  readonly #api: IExtensionApi;
  readonly #hashFile: HashStagedFile;
  readonly #contributions: LockfileContributions;
  /** By game, the lockfile its last deployment deployed; seeded from the manifests while unknown */
  readonly #previousLockfiles = new Map<VortexGameId, StagedLockfile>();

  public constructor(
    api: IExtensionApi,
    hashFile: (filePath: string) => Promise<string> = fileMD5,
    contributions: LockfileContributions,
  ) {
    this.#api = api;
    this.#hashFile = hashingChangedFilesOnly(hashFile);
    this.#contributions = contributions;
  }

  /** The game's lockfile: its enabled mods' files, then the files contributions declare. */
  public async resolveWithGeneratedFiles(gameMode: VortexGameId): Promise<Lockfile> {
    const state = this.#api.getState();
    const profileId = VortexProfileId(lastActiveProfileForGame(state, gameMode));
    const { input } = await gatherResolverInput(this.#api, profileId, this.#hashFile);
    return withGeneratedFiles(state, gameMode, profileId, this.#contributions, resolve(input));
  }

  /**
   * Plans the deployment of a resolved game's profile against the game's last deployed lockfile,
   * before the disk changes. Undefined for other games and on a failure, which is logged and reported.
   */
  public async plan(
    profileId: VortexProfileId,
    options: PlanRunOptions,
  ): Promise<PlannedDeployment | undefined> {
    const state = this.#api.getState();
    const gameMode = gameIdOfProfile(state, profileId);
    if (gameMode !== PLANNED_GAME) {
      return undefined;
    }
    const run = newPlanRun(PlannerRunKind.Deployment, options);
    const stages = new PlanRunStages(PlannerStage.Seed);
    const figures: PlannerPlanFigures = {
      store: state.settings.gameMode.discovered[gameMode]?.store ?? null,
    };
    try {
      const remembered = this.#previousLockfiles.get(gameMode);
      figures.first_run = remembered === undefined;
      const previous =
        remembered ??
        (await stages.run(PlannerStage.Seed, () =>
          seededLockfile(this.#api, gameMode, this.#hashFile),
        ));
      figures.seed_ms = stages.msOf(PlannerStage.Seed);
      // out until the deployment is confirmed: one that fails or never finishes may have changed
      // the disk, and the next plan then reseeds
      this.#previousLockfiles.delete(gameMode);

      const [{ current, mods, storeScanFailure, diskScan, scanMs }, manifestFilesBefore] =
        await Promise.all([
          resolveAndScan(this.#api, gameMode, profileId, previous.lockfile, this.#hashFile, stages),
          // read for the comparison after the deployment
          stages.run(PlannerStage.Compare, () => readManifestFiles(this.#api, gameMode)),
        ]);
      const { lockfile } = current;
      figures.mods = mods;
      figures.store_scan_failure = storeScanFailure;
      figures.resolve_ms = stages.msOf(PlannerStage.Resolve);
      figures.lockfile_files = lockfile.files.length;
      figures.generated_files = lockfile.files.filter(
        (file) => file.source === FileSourceKind.VortexGenerated,
      ).length;
      figures.scan_ms = scanMs;
      figures.disk_entries = diskScan.entries.length;
      figures.scan_roots = diskScan.roots.length;

      const { planMs, counts, destinations } = await stages.run(PlannerStage.Plan, () =>
        planAndLogOperations(gameMode, lockfile, previous.lockfile, diskScan, scanMs),
      );
      figures.plan_ms = planMs;
      figures.operations = counts;
      // for the dev builds' Plan page
      if (process.env.NODE_ENV === "development") {
        keepLastPlan(gameMode, { plannedAt: Temporal.Now.instant(), destinations });
      }
      return {
        gameMode,
        plan: deploymentPlanOf(current, previous, destinations),
        current,
        manifestFilesBefore,
        report: { run, figures },
      };
    } catch (err) {
      log("warn", "failed to plan deployment", { gameMode, error: getErrorMessageOrDefault(err) });
      void emitPlannerPlanEvent(this.#api, gameMode, () => figures, {
        run,
        stage: stages.stage,
        failed: true,
        error: err,
      });
      return undefined;
    }
  }

  /**
   * Plans a purge of a planned game, from the lockfile its manifests seed to one with no files.
   * Undefined for other games and on a failure, which is logged and reported.
   */
  public async planPurge(gameMode: VortexGameId): Promise<PlannedDeployment | undefined> {
    this.#previousLockfiles.delete(gameMode);
    if (gameMode !== PLANNED_GAME) {
      return undefined;
    }
    const stages = new PlanRunStages(PlannerStage.Seed);
    try {
      const previous = await stages.run(PlannerStage.Seed, () =>
        seededLockfile(this.#api, gameMode, this.#hashFile),
      );
      const current: StagedLockfile = {
        lockfile: { ...previous.lockfile, files: [] },
        stagedFiles: { pathOf: () => undefined },
      };
      const [{ diskScan, scanMs }, manifestFilesBefore] = await Promise.all([
        stages.run(PlannerStage.Scan, () =>
          scanDeployedDestinations(this.#api, gameMode, previous.lockfile),
        ),
        stages.run(PlannerStage.Compare, () => readManifestFiles(this.#api, gameMode)),
      ]);
      const { destinations } = await stages.run(PlannerStage.Plan, () =>
        planAndLogOperations(gameMode, current.lockfile, previous.lockfile, diskScan, scanMs),
      );
      return {
        gameMode,
        plan: deploymentPlanOf(current, previous, destinations),
        current,
        manifestFilesBefore,
      };
    } catch (err) {
      log("warn", "failed to plan purge", { gameMode, error: getErrorMessageOrDefault(err) });
      void emitPlannerPlanEvent(this.#api, gameMode, () => ({}), {
        run: newPlanRun(PlannerRunKind.Purge, THROUGH_APPLY),
        stage: stages.stage,
        failed: true,
        error: err,
      });
      return undefined;
    }
  }

  /**
   * Runs a planned deployment or purge through Apply, reporting a deployment's plan run. The run
   * saves the game's manifests from its operations, for `deploymentMethod`, before it ends; those
   * entries come back with the result. An applied run leaves its lockfile as the game's last
   * deployed one; a refused or rolled back run keeps the previous one; a run that leaves its
   * journal keeps none, so the next plan seeds from the manifests.
   */
  public async apply(
    { gameMode, plan, current, report }: PlannedDeployment,
    run: Pick<ApplyOptions, "fs" | "journal" | "keptPathOf" | "onProgress">,
    deploymentMethod: VortexDeploymentMethodId,
  ): Promise<{ result: ApplyResult; savedManifestFiles?: ManifestFiles }> {
    let savedManifestFiles: ManifestFiles | undefined;
    const { result, ms: applyMs } = await timed(() =>
      apply(operationsInApplyOrder(plan.destinations), {
        ...run,
        stagedFiles: plan.stagedFiles,
        backupPathOf,
        folderTag: DEPLOYMENT_FOLDER_TAG,
        manifestSaveDetails: {
          deploymentMethod,
          clearedDestinations: clearedDestinationsOf(plan.destinations),
        },
        recordDeployment: recordDeploymentSavingManifests(this.#api, gameMode, run.fs, (saved) => {
          savedManifestFiles = saved;
        }),
      }),
    );
    switch (result.status) {
      case ApplyStatus.Applied:
        this.#previousLockfiles.set(gameMode, current);
        break;
      case ApplyStatus.Refused:
      case ApplyStatus.RolledBack:
        this.#previousLockfiles.set(gameMode, plan.previous);
        break;
      case ApplyStatus.Unfinished:
      case ApplyStatus.RollbackFailed:
        this.#previousLockfiles.delete(gameMode);
        break;
      default: {
        const exhausted: never = result;
        return exhausted;
      }
    }
    if (report !== undefined) {
      const applied = result.status === ApplyStatus.Applied;
      void emitPlannerPlanEvent(
        this.#api,
        gameMode,
        () => ({
          ...report.figures,
          apply_ms: applyMs,
          apply_status: result.status,
          error_kind: applied ? null : ("deployment:apply-failed" satisfies VortexErrorKind),
        }),
        { run: report.run, stage: PlannerStage.Apply, failed: !applied },
      );
    }
    return { result, savedManifestFiles };
  }

  /**
   * Plans a profile's deployment and runs the plan through Apply, giving the manifest entries it
   * saved. Fails, naming the cause, when the deployment holds merged files, can't be planned, or
   * doesn't apply.
   */
  public async planAndApplyDeployment(
    profileId: VortexProfileId,
    mergeResult: Record<VortexModTypeId, IMergeResultByType>,
    journal: JournalStorage,
    /** where `journal` keeps the journal, for the failure messages */
    journalFile: string,
    keptFolder: string,
    onProgress?: RunOptions["onProgress"],
  ): Promise<ManifestFiles> {
    // the lockfile has no merged files
    const hasMergedFiles = Object.values(mergeResult).some(
      ({ usedInMerge, mergeInfluences }) =>
        usedInMerge.length > 0 || Object.keys(mergeInfluences).length > 0,
    );
    if (hasMergedFiles) {
      // TODO: remove this once we figure out how to deal with merged files.
      throw applyFailedError(
        ApplyRunKind.Deployment,
        "A deployment through Apply can't deploy merged files",
      );
    }
    const planned = await this.plan(profileId, THROUGH_APPLY);
    if (planned === undefined) {
      throw applyFailedError(
        ApplyRunKind.Deployment,
        "The deployment couldn't be planned; see the log",
      );
    }
    return this.#applyPlanned(
      planned,
      ApplyRunKind.Deployment,
      journal,
      journalFile,
      keptFolder,
      onProgress,
    );
  }

  /**
   * Plans a purge of the game's deployment and runs it through Apply. Fails, naming the cause, when it
   * can't be planned or doesn't apply.
   */
  public async planAndApplyPurge(
    gameMode: VortexGameId,
    {
      journalFile = applyJournalFilePath(gameMode),
      journal = journalStorageAt(journalFile),
      keptFolder = keptFolderPath(installPathForGame(this.#api.getState(), gameMode), gameMode),
      onProgress,
    }: PlanAndApplyPurgeOptions = {},
  ): Promise<void> {
    const planned = await this.planPurge(gameMode);
    if (planned === undefined) {
      throw applyFailedError(ApplyRunKind.Purge, "The purge couldn't be planned; see the log");
    }
    await this.#applyPlanned(
      planned,
      ApplyRunKind.Purge,
      journal,
      journalFile,
      keptFolder,
      onProgress,
    );
  }

  /** Runs a planned deployment or purge through Apply, giving the manifest entries it saved. */
  async #applyPlanned(
    planned: PlannedDeployment,
    runKind: ApplyRunKind,
    journal: JournalStorage,
    /** where `journal` keeps the journal, for the failure messages */
    journalFile: string,
    keptFolder: string,
    onProgress: RunOptions["onProgress"],
  ): Promise<ManifestFiles> {
    const { result, savedManifestFiles } = await this.apply(
      planned,
      {
        fs: window.api.fs,
        journal,
        keptPathOf: (_destinationPath, runId, entryIndex) =>
          toPortablePath(path.join(keptFolder, runId, String(entryIndex))),
        onProgress,
      },
      APPLY_DEPLOYMENT_METHOD,
    );
    if (result.status !== ApplyStatus.Applied) {
      throw applyFailedError(
        runKind,
        failureMessageOf(result, journalFile, runKind),
        result.status,
      );
    }
    notifyFilesSetAside(this.#api, result, keptFolder);
    return savedManifestFiles ?? new Map();
  }

  // TODO(MOD-134): remove once Apply replaces today's deploy
  /**
   * Keeps the lockfile of a planned deployment today's deploy finished as the game's last deployed
   * one, and reports its plan run with how the lockfile, and the manifests its plan's operations
   * would leave, compare to the manifests the deploy saved.
   */
  public async deployed({
    gameMode,
    plan: { destinations },
    current,
    manifestFilesBefore,
    report,
  }: PlannedDeployment): Promise<void> {
    // the lockfile is only what's deployed when every file was placed
    if (deploymentFailures(this.#api, gameMode).length === 0) {
      this.#previousLockfiles.set(gameMode, current);
    }
    const { result: compared, ms: compareMs } = await timed(() =>
      compareWithManifests(this.#api, gameMode, current.lockfile, () =>
        manifestFilesAfter(
          this.#api,
          gameMode,
          window.api.fs,
          manifestFilesBefore,
          deployedOperationsOf(destinations, current.stagedFiles),
          clearedDestinationsOf(destinations),
        ),
      ),
    );
    if (report === undefined) {
      return;
    }
    const comparedFigures = {
      ...report.figures,
      compare_ms: compareMs,
      comparison: compared.comparison,
    };
    const reported = { run: report.run, stage: PlannerStage.Compare };
    if (compared.comparison === PlannerComparison.Failed) {
      void emitPlannerPlanEvent(this.#api, gameMode, () => comparedFigures, {
        ...reported,
        failed: true,
        error: compared.error,
      });
      return;
    }
    void emitPlannerPlanEvent(
      this.#api,
      gameMode,
      () => ({
        ...comparedFigures,
        manifest_diff: compared.manifestDiff,
        manifest_entry_diff: compared.manifestEntryDiff,
      }),
      { ...reported, failed: false },
    );
  }

  /** The game's disk changed outside a deployment: the next plan reseeds from the manifests. */
  public forget(gameMode: VortexGameId): void {
    this.#previousLockfiles.delete(gameMode);
  }
}

let registeredOrchestrator: DeployOrchestrator | undefined;

/** The orchestrator `registerDeployOrchestrator` made; undefined before it runs. */
export const registeredDeployOrchestrator = (): DeployOrchestrator | undefined =>
  registeredOrchestrator;

/** Makes the DeployOrchestrator mod management uses and wires up its listeners. */
export function registerDeployOrchestrator(
  api: IExtensionApi,
  lockfileContributions: LockfileContributions,
  hashFile?: (filePath: string) => Promise<string>,
): DeployOrchestrator {
  const orchestrator = new DeployOrchestrator(api, hashFile, lockfileContributions);

  const forgetGame = (gameId: string) => {
    orchestrator.forget(VortexGameId(gameId));
    return Promise.resolve();
  };
  const forgetProfileGame = (profileId: string) => {
    const gameMode = gameIdOfProfile(api.getState(), VortexProfileId(profileId));
    if (gameMode !== undefined) {
      orchestrator.forget(gameMode);
    }
    return Promise.resolve();
  };
  // a single-mod deploy or mod removal can change the disk behind the planner
  api.onAsync<"will-remove-mods">("will-remove-mods", forgetGame);
  api.onAsync<"will-deploy-single-mod">("will-deploy-single-mod", forgetGame);
  // a failed purge emits only will-purge, a purge of one mod type only did-purge
  api.onAsync<"will-purge">("will-purge", forgetProfileGame);
  api.onAsync<"did-purge">("did-purge", forgetProfileGame);

  registeredOrchestrator = orchestrator;
  return orchestrator;
}

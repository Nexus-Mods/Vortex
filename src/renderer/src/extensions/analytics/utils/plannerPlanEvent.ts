import { PlanError } from "@nexusmods/mod-pipeline";
import {
  PlannerComparison,
  type EventPlannerPlan,
  type PlannerPlanPayload,
  type PlannerStage,
} from "@vortex/nexus-api-v3";
import {
  getErrorMessageOrDefault,
  parseError,
  unknownToError,
  type GameId,
  type VortexGameId,
} from "@vortex/shared";

import { FlagService } from "../../../FlagService";
import { log } from "../../../logging";
import { isTelemetryEnabled } from "../../../telemetry/selectors";
import type { IExtensionApi } from "../../../types/IExtensionContext";
import { recordErrorSpan } from "../../../util/errorHandling";
import { createVortexNexusV3InternalClient } from "../../nexus_integration/nexusV3Client";
import { isLoggedIn } from "../../nexus_integration/selectors";
import { numericNexusGameId } from "../mixpanel/numericGameId";

/** What a plan run is: set when it starts, the same in every event it sends. */
export type PlannerPlanRun = Pick<
  PlannerPlanPayload,
  "plan_id" | "run" | "planning" | "deployment_method"
>;

/** The figures a plan run measured. */
export type PlannerPlanFigures = Partial<
  Omit<PlannerPlanPayload, "game_id" | "stage" | "failure_stage" | keyof PlannerPlanRun>
>;

/** A plan run's report: the run, the stage it got to, and whether it failed there. */
export interface PlannerPlanReport {
  run: PlannerPlanRun;
  stage: PlannerStage;
  failed: boolean;
  /** what it failed with, recorded as an error span when its event is sent */
  error?: unknown;
}

/** The planner_plan payload for a plan run; figures it did not measure are null. */
export function plannerPlanPayload(
  nexusGameId: GameId,
  { run, stage, failed }: PlannerPlanReport,
  figures: PlannerPlanFigures,
): PlannerPlanPayload {
  return {
    game_id: String(nexusGameId),
    ...run,
    mods: null,
    lockfile_files: null,
    generated_files: null,
    disk_entries: null,
    scan_roots: null,
    first_run: null,
    resolve_ms: null,
    scan_ms: null,
    plan_ms: null,
    operations: null,
    case_mismatches: null,
    manifest_diff: null,
    manifest_entry_diff: null,
    error_kind: null,
    failure_code: null,
    error_fingerprint: null,
    apply_status: null,
    store: null,
    store_scan_failure: null,
    seed_ms: null,
    apply_ms: null,
    compare_ms: null,
    comparison: PlannerComparison.Skipped,
    mismatches_sent: 0,
    files_truncated: false,
    ...figures,
    stage,
    failure_stage: failed ? stage : null,
  };
}

/** The kind a plan the planner refused is reported as; its PlanError code goes with it. */
const PLAN_FAILED_KIND = "planner:plan-failed";

/** A failure's kind, and the planner's code for a plan it refused. */
export function failureFiguresOf(
  err: unknown,
): Pick<PlannerPlanPayload, "error_kind" | "failure_code"> {
  return err instanceof PlanError
    ? { error_kind: PLAN_FAILED_KIND, failure_code: err.code }
    : { error_kind: parseError(err).data.kind, failure_code: null };
}

/** The span title a plan run's failure is recorded under. */
const PLAN_FAILURE_TITLE = "Deployment planning failed";

/** The failed runs a game reports per session. */
const MAX_FAILURES_PER_GAME = 5;

/** What a session has reported, by game; one api serves one session. */
interface SessionReports {
  succeeded: Set<VortexGameId>;
  failures: Map<VortexGameId, number>;
}
const sessionReports = new WeakMap<IExtensionApi, SessionReports>();

function sessionReportsOf(api: IExtensionApi): SessionReports {
  const reports = sessionReports.get(api) ?? { succeeded: new Set(), failures: new Map() };
  sessionReports.set(api, reports);
  return reports;
}

/** Whether the session's budget has room for another of a game's runs. */
function hasReportBudget(reports: SessionReports, gameMode: VortexGameId, failed: boolean) {
  return failed
    ? (reports.failures.get(gameMode) ?? 0) < MAX_FAILURES_PER_GAME
    : !reports.succeeded.has(gameMode);
}

function takeReportBudget(reports: SessionReports, gameMode: VortexGameId, failed: boolean) {
  if (failed) {
    reports.failures.set(gameMode, (reports.failures.get(gameMode) ?? 0) + 1);
  } else {
    reports.succeeded.add(gameMode);
  }
}

/**
 * Sends a game's first successful plan run of the session and each failed one up to a cap, with
 * consent, a login, a Nexus game id and the mod pipeline flag on; a dev build logs the event it does
 * not send. A failed run's error is recorded as an error span whose fingerprint the event carries.
 * `figuresOf` runs only for an event that is sent or logged. Failures are logged, never thrown.
 */
export async function emitPlannerPlanEvent(
  api: IExtensionApi,
  internalGameId: VortexGameId,
  figuresOf: () => PlannerPlanFigures,
  report: PlannerPlanReport,
): Promise<void> {
  try {
    const state = api.getState();
    const devBuild = process.env.NODE_ENV === "development";
    const consented = isTelemetryEnabled(state) && isLoggedIn(state);
    if (!consented && !devBuild) {
      return;
    }
    const nexusGameId = numericNexusGameId(internalGameId);
    const reports = sessionReportsOf(api);
    if (nexusGameId === null || !hasReportBudget(reports, internalGameId, report.failed)) {
      return;
    }
    // each flag read reports an evaluation
    const sends = consented && FlagService.instance?.getFlag("vortex-mod-pipeline") !== undefined;
    if (!sends && !devBuild) {
      return;
    }
    takeReportBudget(reports, internalGameId, report.failed);

    const { run, stage, error } = report;
    const failureFigures =
      error === undefined
        ? {}
        : {
            ...failureFiguresOf(error),
            error_fingerprint:
              recordErrorSpan(PLAN_FAILURE_TITLE, unknownToError(error), {
                "planner.plan_id": run.plan_id,
                "planner.stage": stage,
                "planner.run": run.run,
              }) ?? null,
          };
    const event: EventPlannerPlan = {
      type: "planner_plan",
      version: 2,
      payload: plannerPlanPayload(nexusGameId, report, { ...figuresOf(), ...failureFigures }),
    };
    if (!sends) {
      log("info", "planner-plan: telemetry event not sent in a dev build", event);
      return;
    }
    const res = await createVortexNexusV3InternalClient(api).telemetryEvent(
      crypto.randomUUID(),
      Temporal.Now.instant(),
      event,
    );
    if (res.rejected.length > 0) {
      log("warn", "planner-plan: telemetry event rejected", { rejected: res.rejected });
    }
  } catch (err) {
    log("warn", "planner-plan: telemetry submit failed", {
      error: getErrorMessageOrDefault(err),
    });
  }
}

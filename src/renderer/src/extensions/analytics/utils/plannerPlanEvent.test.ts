import { PlanError, PlanErrorCode } from "@nexusmods/mod-pipeline";
import {
  PlannerComparison,
  PlannerPlanning,
  PlannerRunKind,
  PlannerStage,
  type EventPlannerPlan,
} from "@vortex/nexus-api-v3";
import { GameId, VortexError, VortexGameId } from "@vortex/shared";
import { beforeEach, describe, expect, vi } from "vitest";

import { FlagService } from "../../../FlagService";
import type { IHarnessReducerBinding } from "../../../test-utils/builders";
import { enableModPipelineFlag } from "../../../test-utils/flags";
import { test, type IHarnessFixtures } from "../../../test-utils/harnessTest";
import type * as ErrorHandling from "../../../util/errorHandling";
import { recordErrorSpan } from "../../../util/errorHandling";
import { clearOAuthCredentials } from "../../nexus_integration/actions/account";
import { createVortexNexusV3InternalClient } from "../../nexus_integration/nexusV3Client";
import { setAnalytics } from "../actions/analytics.action";
import { numericNexusGameId } from "../mixpanel/numericGameId";
import analyticsSettingsReducer from "../reducers/settings.reducer";
import {
  emitPlannerPlanEvent,
  failureFiguresOf,
  plannerPlanPayload,
  type PlannerPlanReport,
  type PlannerPlanRun,
} from "./plannerPlanEvent";

vi.mock("../../nexus_integration/nexusV3Client", () => ({
  createVortexNexusV3InternalClient: vi.fn(),
}));
vi.mock("../mixpanel/numericGameId", () => ({ numericNexusGameId: vi.fn() }));
vi.mock("../../../util/errorHandling", async (importOriginal) => ({
  ...(await importOriginal<typeof ErrorHandling>()),
  recordErrorSpan: vi.fn(() => "span-fingerprint"),
}));

const SKYRIM_SE = VortexGameId("skyrimse");
const SKYRIM_SE_NEXUS_ID = GameId(1704);

const RUN: PlannerPlanRun = {
  plan_id: "5f0c1c7e-2b0e-4d61-9d7a-7c0c3b1f6a10",
  run: PlannerRunKind.Deployment,
  planning: PlannerPlanning.BesideDeployment,
  deployment_method: "hardlink_activator",
};
const SUCCEEDED: PlannerPlanReport = { run: RUN, stage: PlannerStage.Compare, failed: false };
const NOT_DISCOVERED = new VortexError("skyrimse is not a discovered game", {
  kind: "planner:game-not-discovered",
  gameMode: "skyrimse",
});
const FAILED: PlannerPlanReport = {
  run: RUN,
  stage: PlannerStage.Seed,
  failed: true,
  error: NOT_DISCOVERED,
};

// analytics consent; the harness starts logged in
const ANALYTICS_BINDING: IHarnessReducerBinding = {
  path: ["settings", "analytics"],
  reducer: analyticsSettingsReducer,
};

/** A harness whose user consented to analytics and is logged in. */
function makeConsentingApi(makeApi: IHarnessFixtures["makeApi"]) {
  const harness = makeApi(undefined, [ANALYTICS_BINDING]);
  harness.api.store.dispatch(setAnalytics(true));
  return harness;
}

const loggedWarnings = () =>
  vi
    .mocked(window.api)
    .log.mock.calls.filter((call) => call[0] === "warn")
    .map((call) => call[1]);

describe("plannerPlanPayload", () => {
  test("sends the run, the figures it measured and null for the rest", () => {
    expect(
      plannerPlanPayload(
        SKYRIM_SE_NEXUS_ID,
        { run: RUN, stage: PlannerStage.Scan, failed: true },
        { disk_entries: 3, error_kind: "fs:not-found" },
      ),
    ).toEqual({
      game_id: "1704",
      ...RUN,
      mods: null,
      lockfile_files: null,
      generated_files: null,
      disk_entries: 3,
      scan_roots: null,
      first_run: null,
      resolve_ms: null,
      scan_ms: null,
      plan_ms: null,
      operations: null,
      case_mismatches: null,
      manifest_diff: null,
      manifest_entry_diff: null,
      error_kind: "fs:not-found",
      stage: PlannerStage.Scan,
      failure_stage: PlannerStage.Scan,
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
    });
  });
});

describe("failureFiguresOf", () => {
  test("names a failure's kind", () => {
    expect(failureFiguresOf(NOT_DISCOVERED)).toEqual({
      error_kind: "planner:game-not-discovered",
      failure_code: null,
    });
  });

  test("reports a plan the planner refused with its code", () => {
    const failure = new PlanError(
      PlanErrorCode.DuplicateDestination,
      "a lockfile lists a destination twice",
    );

    expect(failureFiguresOf(failure)).toEqual({
      error_kind: "planner:plan-failed",
      failure_code: PlanErrorCode.DuplicateDestination,
    });
  });
});

describe("emitPlannerPlanEvent", () => {
  const telemetryEvent =
    vi.fn<
      (
        id: string,
        date: Temporal.Instant,
        event: EventPlannerPlan,
      ) => Promise<{ accepted: number; rejected: unknown[] }>
    >();
  const figuresOf = vi.fn(() => ({ lockfile_files: 2 }));
  const emit = (harness: { api: Parameters<typeof emitPlannerPlanEvent>[0] }, report = SUCCEEDED) =>
    emitPlannerPlanEvent(harness.api, SKYRIM_SE, figuresOf, report);

  beforeEach(() => {
    telemetryEvent.mockReset().mockResolvedValue({ accepted: 1, rejected: [] });
    vi.mocked(createVortexNexusV3InternalClient).mockReturnValue({
      telemetryEvent,
    } as unknown as ReturnType<typeof createVortexNexusV3InternalClient>);
    vi.mocked(numericNexusGameId).mockReturnValue(SKYRIM_SE_NEXUS_ID);
    figuresOf.mockClear();
    vi.mocked(recordErrorSpan).mockClear();
    vi.mocked(window.api).log.mockClear();
    enableModPipelineFlag();
  });

  test("sends a game's first plan run of the session as a planner_plan event", async ({
    makeApi,
  }) => {
    const harness = makeConsentingApi(makeApi);

    await emit(harness);
    await emit(harness);

    expect(telemetryEvent).toHaveBeenCalledTimes(1);
    expect(telemetryEvent.mock.calls[0][2]).toEqual({
      type: "planner_plan",
      version: 2,
      payload: plannerPlanPayload(SKYRIM_SE_NEXUS_ID, SUCCEEDED, { lockfile_files: 2 }),
    });
    expect(figuresOf).toHaveBeenCalledTimes(1);
    expect(recordErrorSpan).not.toHaveBeenCalled();
  });

  test("sends a failed run with its kind and the fingerprint of its error span", async ({
    makeApi,
  }) => {
    const harness = makeConsentingApi(makeApi);

    await emit(harness, FAILED);

    expect(recordErrorSpan).toHaveBeenCalledWith("Deployment planning failed", NOT_DISCOVERED, {
      "planner.plan_id": RUN.plan_id,
      "planner.stage": PlannerStage.Seed,
      "planner.run": PlannerRunKind.Deployment,
    });
    expect(telemetryEvent.mock.calls[0][2].payload).toMatchObject({
      stage: PlannerStage.Seed,
      failure_stage: PlannerStage.Seed,
      error_kind: "planner:game-not-discovered",
      error_fingerprint: "span-fingerprint",
    });
  });

  test("sends every failed run, and records its error span, up to five per game per session", async ({
    makeApi,
  }) => {
    const harness = makeConsentingApi(makeApi);

    for (let run = 0; run < 7; run++) {
      await emit(harness, FAILED);
    }

    expect(telemetryEvent).toHaveBeenCalledTimes(5);
    expect(recordErrorSpan).toHaveBeenCalledTimes(5);
  });

  test("sends the first successful run after failed ones", async ({ makeApi }) => {
    const harness = makeConsentingApi(makeApi);

    await emit(harness, FAILED);
    await emit(harness, SUCCEEDED);

    expect(telemetryEvent).toHaveBeenCalledTimes(2);
  });

  test("sends nothing, and builds no figures, with the planner telemetry flag off", async ({
    makeApi,
  }) => {
    const harness = makeConsentingApi(makeApi);
    vi.spyOn(FlagService, "instance", "get").mockReturnValue(undefined);

    await emit(harness);

    expect(telemetryEvent).not.toHaveBeenCalled();
    expect(figuresOf).not.toHaveBeenCalled();
  });

  test("sends nothing without consent or login", async ({ makeApi }) => {
    const harness = makeConsentingApi(makeApi);
    harness.api.store.dispatch(setAnalytics(false));
    await emit(harness);
    harness.api.store.dispatch(setAnalytics(true));
    harness.api.store.dispatch(clearOAuthCredentials(null));
    await emit(harness);

    expect(telemetryEvent).not.toHaveBeenCalled();
  });

  test("sends nothing for a game without a Nexus game id", async ({ makeApi }) => {
    const harness = makeConsentingApi(makeApi);
    vi.mocked(numericNexusGameId).mockReturnValue(null);

    await emit(harness);

    expect(telemetryEvent).not.toHaveBeenCalled();
  });

  test("logs a failed send instead of throwing it", async ({ makeApi }) => {
    const harness = makeConsentingApi(makeApi);
    telemetryEvent.mockRejectedValueOnce(new Error("socket reset"));

    await expect(emit(harness)).resolves.toBeUndefined();
    expect(loggedWarnings()).toContain("planner-plan: telemetry submit failed");
  });

  test("logs figures that fail to build instead of throwing them", async ({ makeApi }) => {
    const harness = makeConsentingApi(makeApi);
    figuresOf.mockImplementationOnce(() => {
      throw new Error("no lockfile");
    });

    await expect(emit(harness)).resolves.toBeUndefined();
    expect(loggedWarnings()).toContain("planner-plan: telemetry submit failed");
  });

  test("logs a rejected event", async ({ makeApi }) => {
    const harness = makeConsentingApi(makeApi);
    telemetryEvent.mockResolvedValueOnce({ accepted: 0, rejected: [{ index: 0 }] });

    await emit(harness);

    expect(loggedWarnings()).toContain("planner-plan: telemetry event rejected");
  });
});

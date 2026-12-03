import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ICrashContextSnapshot } from "./crashContext";

let userData = "";

vi.mock("electron", () => ({ app: { getPath: () => userData } }));
vi.mock("../logging", () => ({ log: vi.fn() }));
// vi.resetModules below would load the real package twice, which its error
// module refuses
vi.mock("@vortex/shared", () => ({
  getErrorCode: (err: unknown) => (err as { code?: string }).code ?? null,
  getErrorMessageOrDefault: (err: unknown) => String(err),
}));

const snapshotFile = (): string => path.join(userData, "crashcontext.json");

const readSnapshotFile = (): ICrashContextSnapshot =>
  JSON.parse(readFileSync(snapshotFile(), "utf8")) as ICrashContextSnapshot;

const writePrevious = (snapshot: object): void => {
  writeFileSync(snapshotFile(), JSON.stringify(snapshot));
};

// module state (previous snapshot, confirmation) is per session, so every test
// gets fresh copies of both modules
const loadModules = async () => {
  vi.resetModules();
  return {
    crashContext: await import("./crashContext"),
    state: await import("./state"),
  };
};

describe("crashContext", () => {
  beforeEach(() => {
    userData = mkdtempSync(path.join(tmpdir(), "crashcontext-"));
    // a write a test schedules must not fire into the next test's folder
    vi.useFakeTimers({ toFake: ["setTimeout"] });
  });

  afterEach(() => {
    vi.useRealTimers();
    rmSync(userData, { recursive: true, force: true });
  });

  it("restores the previous session's instance id and consent before persistence is read", async () => {
    writePrevious({ instanceId: "inst-1", analyticsEnabled: true, startedAt: 1, errorContext: {} });
    const { crashContext, state } = await loadModules();

    await crashContext.restoreTelemetryIdentity();

    expect(state.getTelemetryInstanceId()).toBe("inst-1");
    expect(state.isTelemetryEnabled()).toBe(true);
    expect(state.lateResourceAttributes()).toEqual({ "service.state.id": "inst-1" });
  });

  it("does not override values persistence already confirmed", async () => {
    writePrevious({ instanceId: "old", analyticsEnabled: true, startedAt: 1, errorContext: {} });
    const { crashContext, state } = await loadModules();

    crashContext.confirmTelemetryIdentity("new", false);
    await crashContext.restoreTelemetryIdentity();

    expect(state.getTelemetryInstanceId()).toBe("new");
    expect(state.isTelemetryEnabled()).toBe(false);
  });

  it("leaves state alone without a snapshot or with a corrupt one", async () => {
    writeFileSync(snapshotFile(), "{not json");
    const { crashContext, state } = await loadModules();

    await crashContext.restoreTelemetryIdentity();

    expect(state.getTelemetryInstanceId()).toBeUndefined();
    expect(state.isTelemetryEnabled()).toBe(false);
  });

  it("gives a dump the context of the session that wrote it", async () => {
    writePrevious({ startedAt: 1000, errorContext: { gamemode: "Skyrim" } });
    const { crashContext } = await loadModules();
    const previous = await crashContext.loadPreviousCrashContext();

    expect(crashContext.errorContextForDump(previous, 2000)).toEqual({ gamemode: "Skyrim" });
    // older than that session: written by one whose context is gone
    expect(crashContext.errorContextForDump(previous, 500)).toEqual({});
    expect(crashContext.errorContextForDump(undefined, 2000)).toEqual({});
    // time of writing lost: can't tell which session wrote it
    expect(crashContext.errorContextForDump(previous, undefined)).toEqual({});
  });

  it("starts the session with an empty context, keeping the previous identity", async () => {
    writePrevious({
      instanceId: "inst-1",
      analyticsEnabled: true,
      startedAt: 1,
      errorContext: { gamemode: "Old" },
    });
    const { crashContext } = await loadModules();

    await crashContext.beginCrashContextSession();

    // a crash from here on is newer than startedAt, and must not get "Old"
    const written = readSnapshotFile();
    expect(written).toMatchObject({
      instanceId: "inst-1",
      analyticsEnabled: true,
      errorContext: {},
    });
    expect(written.startedAt).toBeGreaterThan(1);
    expect((await crashContext.loadPreviousCrashContext())?.errorContext).toEqual({
      gamemode: "Old",
    });
  });

  it("writes a change of the analytics choice without waiting", async () => {
    writePrevious({ instanceId: "inst-1", analyticsEnabled: true, startedAt: 1, errorContext: {} });
    const { crashContext, state } = await loadModules();
    crashContext.confirmTelemetryIdentity("inst-1", true);

    crashContext.updateTelemetryConsent(false);

    expect(state.isTelemetryEnabled()).toBe(false);
    // no timers advanced: the delayed write never fires in this test
    await vi.waitFor(() => expect(readSnapshotFile().analyticsEnabled).toBe(false), {
      timeout: 3000,
    });
  });

  it("writes this session's values only once persistence was read, keeping the previous ones readable", async () => {
    writePrevious({ instanceId: "inst-1", startedAt: 1, errorContext: { gamemode: "Old" } });
    const { crashContext } = await loadModules();

    crashContext.setRendererErrorContext({ gamemode: "Fallout 4", mod_count: "12" });
    expect(readSnapshotFile().errorContext).toEqual({
      gamemode: "Old",
    });

    crashContext.confirmTelemetryIdentity("inst-1", true);
    await vi.advanceTimersByTimeAsync(1000);

    await vi.waitFor(
      () => {
        const written = readSnapshotFile();
        expect(written).toMatchObject({
          instanceId: "inst-1",
          analyticsEnabled: true,
          errorContext: { gamemode: "Fallout 4", mod_count: "12" },
        });
        expect(written.startedAt).toBeGreaterThan(1);
      },
      { timeout: 3000 },
    );
    // the previous session's snapshot is what this session reports dumps with
    expect((await crashContext.loadPreviousCrashContext())?.errorContext).toEqual({
      gamemode: "Old",
    });
    expect(crashContext.getRendererErrorContext()).toEqual({
      gamemode: "Fallout 4",
      mod_count: "12",
    });
  });
});

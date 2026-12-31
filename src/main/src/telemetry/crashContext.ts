import { readFile, rename, writeFile } from "node:fs/promises";
import * as path from "node:path";

import { getErrorCode, getErrorMessageOrDefault } from "@vortex/shared";
import { app } from "electron";

import { log } from "../logging";
import { getTelemetryInstanceId, setTelemetryEnabled, setTelemetryInstanceId } from "./state";

/**
 * What a crash report needs that the running app only learns later in startup
 * or from the renderer: the instance id and the analytics choice (both read
 * from persistence) and the renderer's error context (setErrorContext).
 *
 * Reports from a previous session are sent before persistence is loaded, and
 * a native crash takes the renderer's context with it, so these are also kept
 * in a file. The next start reads it back before anything else writes it.
 */
export interface ICrashContextSnapshot {
  instanceId?: string;
  analyticsEnabled?: boolean;
  /** When the session that wrote the snapshot started, in ms since the epoch */
  startedAt: number;
  /** The renderer's error context as last seen by that session */
  errorContext: Record<string, string>;
}

const FILE_NAME = "crashcontext.json";

// Coalesces bursts of context changes into one write. A native crash can lose
// the last second of changes, which is fine for ambient context.
const WRITE_DELAY_MS = 1000;

const sessionStartedAt = Date.now();

let previousSnapshot: Promise<ICrashContextSnapshot | undefined> | undefined;
let analyticsEnabled: boolean | undefined;
/** Set once persistence has been read; from then on the state module is
 *  authoritative for the instance id and analytics choice. */
let confirmed = false;
/** Set once this process is the session that writes the snapshot file. */
let owned = false;
let errorContext: Record<string, string> = {};
let writeTimer: NodeJS.Timeout | undefined;
/** Writes run one after another: they share a temp file. */
let writeChain: Promise<void> = Promise.resolve();

const snapshotPath = (): string => path.join(app.getPath("userData"), FILE_NAME);

const isStringRecord = (value: unknown): value is Record<string, string> =>
  typeof value === "object" &&
  value !== null &&
  !Array.isArray(value) &&
  Object.values(value).every((entry) => typeof entry === "string");

function parseSnapshot(text: string): ICrashContextSnapshot | undefined {
  const raw: unknown = JSON.parse(text);
  if (typeof raw !== "object" || raw === null) {
    return undefined;
  }
  const record = raw as Record<string, unknown>;
  if (typeof record.startedAt !== "number") {
    return undefined;
  }
  return {
    instanceId: typeof record.instanceId === "string" ? record.instanceId : undefined,
    analyticsEnabled:
      typeof record.analyticsEnabled === "boolean" ? record.analyticsEnabled : undefined,
    startedAt: record.startedAt,
    errorContext: isStringRecord(record.errorContext) ? record.errorContext : {},
  };
}

async function readSnapshot(): Promise<ICrashContextSnapshot | undefined> {
  try {
    return parseSnapshot(await readFile(snapshotPath(), "utf8"));
  } catch (err) {
    if (getErrorCode(err) !== "ENOENT") {
      log("warn", "failed to read crash context", { error: getErrorMessageOrDefault(err) });
    }
    return undefined;
  }
}

/**
 * The snapshot the previous session left, read once. Every later call returns
 * the same result, so this session's writes never change it.
 */
export function loadPreviousCrashContext(): Promise<ICrashContextSnapshot | undefined> {
  previousSnapshot ??= readSnapshot();
  return previousSnapshot;
}

/**
 * Fill in the instance id and analytics choice from the previous session's
 * snapshot until persistence has been read. Lets reports sent early in
 * startup carry the instance id, and use the user's last known consent rather
 * than treating everyone as unconsented.
 */
export async function restoreTelemetryIdentity(): Promise<void> {
  const previous = await loadPreviousCrashContext();
  if (previous === undefined || confirmed) {
    return;
  }
  if (getTelemetryInstanceId() === undefined && previous.instanceId !== undefined) {
    setTelemetryInstanceId(previous.instanceId);
  }
  if (previous.analyticsEnabled !== undefined) {
    setTelemetryEnabled(previous.analyticsEnabled);
  }
}

/**
 * Take over the snapshot file for this session, once the previous session's
 * snapshot has been read. Call when this process is known to be the running
 * instance (it holds the single-instance lock).
 *
 * The file then carries this session's start time and an empty error context,
 * so a crash before persistence is read isn't reported with the context of
 * the session before it. The instance id and analytics choice are carried
 * over until persistence confirms them.
 */
export async function beginCrashContextSession(): Promise<void> {
  await restoreTelemetryIdentity();
  owned = true;
  await writeNow();
}

/** Record the instance id and analytics choice read from persistence. */
export function confirmTelemetryIdentity(instanceId: string, enabled: boolean): void {
  confirmed = true;
  owned = true;
  setTelemetryInstanceId(instanceId);
  setTelemetryEnabled(enabled);
  analyticsEnabled = enabled;
  scheduleWrite();
}

/**
 * Record a change of the analytics choice made while the app runs. Written
 * right away: the next start acts on it before it can read persistence, and a
 * delayed write would lose an opt-out made just before quitting.
 */
export function updateTelemetryConsent(enabled: boolean): void {
  setTelemetryEnabled(enabled);
  analyticsEnabled = enabled;
  void writeNow();
}

/** Record the renderer's current error context. */
export function setRendererErrorContext(context: Record<string, string>): void {
  errorContext = isStringRecord(context) ? { ...context } : {};
  scheduleWrite();
}

/** The renderer's current error context, for crash reports raised now. */
export function getRendererErrorContext(): Record<string, string> {
  return { ...errorContext };
}

/**
 * The error context of the session that wrote a dump at `dumpWrittenAtMs`:
 * the previous session's, if the dump was written after that session started,
 * else none. Only the newest session's context is kept, so older dumps get
 * none, and neither does a dump whose time of writing is unknown.
 */
export function errorContextForDump(
  previous: ICrashContextSnapshot | undefined,
  dumpWrittenAtMs: number | undefined,
): Record<string, string> {
  return previous !== undefined &&
    dumpWrittenAtMs !== undefined &&
    dumpWrittenAtMs >= previous.startedAt
    ? { ...previous.errorContext }
    : {};
}

function scheduleWrite(): void {
  // only the running instance owns the file; a second instance or a --report
  // helper never gets this far, so it never overwrites it
  if (!owned || writeTimer !== undefined) {
    return;
  }
  writeTimer = setTimeout(() => {
    writeTimer = undefined;
    void writeNow();
  }, WRITE_DELAY_MS);
  writeTimer.unref();
}

/** Write the snapshot now, with whatever a pending delayed write would have written. */
function writeNow(): Promise<void> {
  if (!owned) {
    return Promise.resolve();
  }
  if (writeTimer !== undefined) {
    clearTimeout(writeTimer);
    writeTimer = undefined;
  }
  writeChain = writeChain.then(writeSnapshot);
  return writeChain;
}

async function writeSnapshot(): Promise<void> {
  // don't replace the previous session's snapshot before it was read
  const previous = await loadPreviousCrashContext();
  const snapshot: ICrashContextSnapshot = {
    // until persistence is read, keep what the previous session knew
    instanceId: getTelemetryInstanceId() ?? previous?.instanceId,
    analyticsEnabled: analyticsEnabled ?? previous?.analyticsEnabled,
    startedAt: sessionStartedAt,
    errorContext,
  };
  const target = snapshotPath();
  const temp = `${target}.tmp`;
  try {
    await writeFile(temp, JSON.stringify(snapshot), "utf8");
    await rename(temp, target);
  } catch (err) {
    log("warn", "failed to write crash context", { error: getErrorMessageOrDefault(err) });
  }
}

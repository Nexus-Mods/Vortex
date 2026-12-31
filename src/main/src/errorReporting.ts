import { type Dirent } from "node:fs";
import { readdir, readFile, rename, stat, unlink, utimes } from "node:fs/promises";
import * as path from "node:path";
import { inspect } from "node:util";

import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-http";
import { BasicTracerProvider, SimpleSpanProcessor } from "@opentelemetry/sdk-trace-base";
import {
  computeIdentityFingerprint,
  getErrorCode,
  getErrorMessageOrDefault,
  sanitizeFramePath,
} from "@vortex/shared";
import type { CrashType, ReportableError } from "@vortex/shared/errors";
import { recordErrorOnSpan, SanitizingSpanExporter } from "@vortex/shared/telemetry";
import { app } from "electron";

import { log } from "./logging";
import {
  DUMP_WITHOUT_CRASHING_CODE,
  type IMinidumpSummary,
  type MinidumpResult,
  summarizeMinidumpFile,
} from "./minidump";
import {
  errorContextForDump,
  getRendererErrorContext,
  loadPreviousCrashContext,
  restoreTelemetryIdentity,
} from "./telemetry/crashContext";
import { createVortexResource } from "./telemetry/resources";
import { COLLECTOR_URL, OTLP_HEADERS } from "./telemetry/setup";
import { isTelemetryEnabled, lateResourceAttributes } from "./telemetry/state";

let errorReportingDisabled = false;

export function disableErrorReporting(): void {
  errorReportingDisabled = true;
}

export function isErrorReportingDisabled(): boolean {
  return errorReportingDisabled;
}

// Object props (e.g. VortexError.data) render as JSON; template
// interpolation would flatten them to "[object Object]". Circular
// values fall back to util.inspect, which renders them legibly.
function formatDetailValue(value: unknown): string {
  if (typeof value !== "object" || value === null) {
    return String(value);
  }
  try {
    return JSON.stringify(value);
  } catch {
    return inspect(value);
  }
}

export function errorToReportableError(error: Error): ReportableError {
  return {
    message: error.message,
    stack: error.stack,
    allowReport: "allowReport" in error && !!error.allowReport,
    details: Object.entries(error)
      .map(([key, value]) => `${key}: ${formatDetailValue(value)}`)
      .join("\n"),
  };
}

interface ICrashInfo {
  type: CrashType;
  error: ReportableError;
  context?: Record<string, string>;
  reportProcess?: string;
  consentGiven?: boolean;
}

export async function sendReportFile(filePath: string): Promise<void> {
  let json: ICrashInfo;
  try {
    const contents = await readFile(filePath, "utf8");
    json = JSON.parse(contents) as ICrashInfo;
  } catch (err) {
    // an unreadable report can never be sent — remove it so it isn't retried
    if (getErrorCode(err) !== "ENOENT") {
      await removeQuietly(filePath);
    }
    throw err;
  }
  await reportCrash(json.type, json.error, json.context, json.reportProcess, json.consentGiven);
  await removeQuietly(filePath);
}

/** Marks a report file an instance has claimed for sending — renaming to it
 *  is atomic, so of concurrent instances only one wins the claim. */
const CLAIM_SUFFIX = ".sending";

/** A claim this old was left by an instance that died mid-send, not by a
 *  concurrently running one — safe to take back. */
const STALE_CLAIM_MS = 5 * 60 * 1000;

const removeQuietly = async (filePath: string): Promise<void> => {
  await unlink(filePath).catch(() => {
    /* ignored */
  });
};

/** Give up a claim so the file is retried on a later startup. */
const releaseClaim = async (claimedPath: string): Promise<void> => {
  await rename(claimedPath, claimedPath.slice(0, -CLAIM_SUFFIX.length)).catch(() => {
    /* stays claimed; recovered as a stale claim on a later startup */
  });
};

/**
 * Send a crashinfo.json left behind by a previous session, then remove it.
 * Runs before the single-instance lock, so the file is claimed by an atomic
 * rename first.
 */
export async function sendPendingCrashReport(): Promise<void> {
  const reportPath = path.join(app.getPath("userData"), "crashinfo.json");
  const claimedPath = reportPath + CLAIM_SUFFIX;

  // recover a stale claim left by an instance that died mid-send — unless a
  // newer report exists, which supersedes it
  try {
    if (Date.now() - (await stat(claimedPath)).mtimeMs >= STALE_CLAIM_MS) {
      try {
        await stat(reportPath);
        await removeQuietly(claimedPath);
      } catch {
        await releaseClaim(claimedPath);
      }
    }
  } catch {
    // no stale claim
  }

  try {
    await rename(reportPath, claimedPath);
    await utimes(claimedPath, new Date(), new Date());
  } catch (err) {
    if (getErrorCode(err) !== "ENOENT") {
      log("warn", "failed to claim pending crash report", {
        error: getErrorMessageOrDefault(err),
      });
    }
    return;
  }
  try {
    await sendReportFile(claimedPath);
    log("info", "sent pending crash report from previous session");
  } catch (err) {
    log("warn", "failed to send pending crash report", {
      error: getErrorMessageOrDefault(err),
    });
    // retry on next startup; unreadable reports were already deleted
    await releaseClaim(claimedPath);
  }
}

/**
 * Report native crash dumps left behind by previous sessions, then delete
 * them — a dump's existence marks an unreported crash, same protocol as
 * crashinfo.json. Each dump gets its own crash.report span so child-process
 * diagnostics survive alongside main-process crashes. The live process-gone
 * reports contain exit details, not the native crash site. The dump folder outlives installs,
 * so dumps written by another Vortex version are discarded rather than
 * reported as this version's crashes. Dumps are only deleted once the report
 * is sent, so a failed send retries on the next startup.
 *
 * Each dump is claimed by an atomic rename first (same protocol as
 * sendPendingCrashReport), so concurrent instances never sweep the same
 * dump twice.
 */
export async function sendPendingNativeCrashReport(): Promise<void> {
  // runs before persistence is read: take the instance id, consent and error
  // context the previous session left
  await restoreTelemetryIdentity();
  const previous = await loadPreviousCrashContext();
  const dumps = await claimCrashDumps();
  const installedAt = await modifiedTime(process.execPath);

  let processed = 0;
  let stale = 0;
  for (const dump of dumps) {
    // anything beyond the newest few is stale backlog, not worth a report
    if (processed >= MAX_PROCESSED_DUMPS) {
      await removeQuietly(dump.path);
      continue;
    }
    const result = await summarizeMinidumpFile(dump.path);
    if (result.parserError !== undefined) {
      log("warn", "minidump parser failed", {
        dump: path.basename(dump.path),
        error: result.parserError,
      });
    }
    const { summary } = result;
    if (!isFromCurrentBuild(summary?.appVersion, app.getVersion(), dump.mtimeMs, installedAt)) {
      stale += 1;
      await removeQuietly(dump.path);
    } else if (summary?.exceptionCode === DUMP_WITHOUT_CRASHING_CODE) {
      await removeQuietly(dump.path);
    } else {
      processed += 1;
      await reportNativeDump(dump, result, errorContextForDump(previous, dump.writtenAtMs));
    }
  }
  if (stale > 0) {
    log("info", "discarded crash dumps left by other Vortex versions", { count: stale });
  }
}

/** Match the process names used by the live process-gone reports. */
export function dumpReportProcess(summary: IMinidumpSummary | undefined): string {
  switch (summary?.processType) {
    case "browser":
      return "main";
    case "gpu-process":
      return "gpu";
    default:
      return summary?.processType ?? "unknown";
  }
}

async function reportNativeDump(
  dump: IDumpFile,
  result: MinidumpResult,
  context: Record<string, string>,
): Promise<void> {
  const primary = result.summary;
  const sourceProcess = dumpReportProcess(primary);
  const title = `${sourceProcess} crash`;
  const attributes: CrashAttributes = {};
  if (result.unreadableReason !== undefined) {
    attributes["crash.native.unreadableReason"] = result.unreadableReason;
  }
  if (primary !== undefined) {
    attributes["crash.native.exceptionCode"] = primary.exceptionCode;
    attributes["crash.native.exceptionAddress"] = primary.exceptionAddress;
    if (primary.module !== undefined) {
      attributes["crash.native.module"] = primary.module;
    }
    if (primary.moduleVersion !== undefined) {
      attributes["crash.native.moduleVersion"] = primary.moduleVersion;
    }
    if (primary.moduleOffset !== undefined) {
      attributes["crash.native.moduleOffset"] = primary.moduleOffset;
    }
    if (primary.moduleId !== undefined) {
      attributes["crash.native.moduleId"] = primary.moduleId;
    }
    if (primary.processType !== undefined) {
      attributes["crash.native.processType"] = primary.processType;
    }
    if (primary.fatalMessage !== undefined) {
      attributes["crash.native.fatalMessage"] = sanitizeFramePath(primary.fatalMessage);
    }
    if (primary.stack !== undefined) {
      attributes["crash.native.stack"] = primary.stack;
    }
    if (primary.stackModules !== undefined) {
      attributes["crash.native.stackModules"] = primary.stackModules;
    }
  }

  const error: ReportableError = {
    title:
      primary?.module !== undefined
        ? `${title} in ${primary.module}`
        : primary !== undefined
          ? `${title} (unknown module)`
          : `${title} (unreadable dump)`,
    message: describeNativeCrash(primary, sourceProcess),
    code: primary?.exceptionCode ?? "native-crash",
  };

  try {
    await reportCrash(
      "PreviousSessionCrash",
      error,
      context,
      sourceProcess,
      isTelemetryEnabled(),
      attributes,
    );
    log("info", "reported native crash from previous session", {
      processType: primary?.processType,
      unreadableReason: result.unreadableReason,
      exception: primary?.exceptionCode,
      module: primary?.module,
    });
    await removeQuietly(dump.path);
  } catch (err) {
    log("warn", "failed to report native crash, will retry next startup", {
      error: getErrorMessageOrDefault(err),
    });
    await releaseDumpClaim(dump);
  }
}

/**
 * Give up a dump's claim so it is retried on a later startup, with the time
 * it was written put back: claiming replaced it with the time of the claim,
 * and the retry matches the dump to its session by that time.
 *
 * A dump whose time of writing is already lost stays claimed, so the retry
 * recovers it as a stale claim and again knows the time is lost.
 */
async function releaseDumpClaim(dump: IDumpFile): Promise<void> {
  if (dump.writtenAtMs === undefined) {
    return;
  }
  try {
    await utimes(dump.path, new Date(), new Date(dump.writtenAtMs));
  } catch {
    return; // stays claimed; recovered as a stale claim on a later startup
  }
  await releaseClaim(dump.path);
}

const MAX_PROCESSED_DUMPS = 5;

/**
 * Whether a dump was written by the running build. Readable dumps carry the
 * writer's version; an unreadable dump older than the executable predates
 * this install.
 */
export function isFromCurrentBuild(
  dumpVersion: string | undefined,
  appVersion: string,
  dumpMtimeMs: number,
  installedAtMs: number | undefined,
): boolean {
  if (dumpVersion !== undefined) {
    return dumpVersion === appVersion;
  }
  return installedAtMs === undefined || dumpMtimeMs >= installedAtMs;
}

async function modifiedTime(filePath: string): Promise<number | undefined> {
  try {
    return (await stat(filePath)).mtimeMs;
  } catch {
    return undefined;
  }
}

/**
 * Claim every crash dump via atomic rename to *.sending — of concurrent
 * instances only one wins each rename, so a dump is never processed twice.
 * The claim's mtime is bumped so it can be aged; stale claims left by a
 * sweep that died mid-send are recovered first.
 */
async function claimCrashDumps(): Promise<IDumpFile[]> {
  const claimed: IDumpFile[] = [];
  const files = (await collectCrashDumps()).sort((lhs, rhs) => rhs.mtimeMs - lhs.mtimeMs);
  for (const file of files) {
    let dumpPath = file.path;
    // a claim's mtime is when it was claimed, not when the dump was written
    const recovered = dumpPath.endsWith(CLAIM_SUFFIX);
    if (recovered) {
      if (Date.now() - file.mtimeMs < STALE_CLAIM_MS) {
        // another instance is sending this one right now
        continue;
      }
      // recover; if another instance recovers it first, the claim below loses
      dumpPath = dumpPath.slice(0, -CLAIM_SUFFIX.length);
      await releaseClaim(file.path);
    }
    const claimedPath = dumpPath + CLAIM_SUFFIX;
    try {
      await rename(dumpPath, claimedPath);
      await utimes(claimedPath, new Date(), new Date());
    } catch {
      continue; // claimed by another instance or gone
    }
    claimed.push({
      path: claimedPath,
      mtimeMs: file.mtimeMs,
      writtenAtMs: recovered ? undefined : file.mtimeMs,
    });
  }
  return claimed;
}

const describeNativeCrash = (
  summary: IMinidumpSummary | undefined,
  sourceProcess: string,
): string => {
  const subject = `${sourceProcess} crash from previous session`;
  if (summary === undefined) {
    return `${subject}: unreadable crash dump`;
  }
  const what =
    summary.exceptionName !== undefined
      ? `${summary.exceptionName} (${summary.exceptionCode})`
      : summary.exceptionCode;
  const where = summary.module !== undefined ? ` in ${summary.module}+${summary.moduleOffset}` : "";
  const why = summary.fatalMessage !== undefined ? `: ${summary.fatalMessage}` : "";
  return `${subject}: ${what}${where}${why}`;
};

interface IDumpFile {
  path: string;
  mtimeMs: number;
  /** When the dump was written; unknown for one recovered from a stale claim */
  writtenAtMs?: number;
}

/** Crashpad nests dumps in subdirectories (reports/, pending/), so walk shallowly. */
async function collectCrashDumps(): Promise<IDumpFile[]> {
  const found: IDumpFile[] = [];
  const isDump = (name: string): boolean =>
    name.endsWith(".dmp") || name.endsWith(".dmp" + CLAIM_SUFFIX);
  const walk = async (dir: string, depth: number): Promise<void> => {
    let entries: Dirent[];
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory() && depth < 3) {
        await walk(fullPath, depth + 1);
      } else if (entry.isFile() && isDump(entry.name.toLowerCase())) {
        try {
          found.push({ path: fullPath, mtimeMs: (await stat(fullPath)).mtimeMs });
        } catch {
          // ignored
        }
      }
    }
  };
  await walk(app.getPath("crashDumps"), 0);
  return found;
}

type CrashAttributes = Record<string, string | number | boolean | string[]>;

/** What identifies a crash site when there is no JavaScript stack to hash.
 *  The stack scan is left out on purpose: it varies between crashes at the
 *  same site, and adding it would split their fingerprints. */
const CRASH_IDENTITY_ATTRIBUTES = [
  "crash.sourceProcess",
  "crash.exitCode",
  "crash.native.exceptionCode",
  "crash.native.module",
  "crash.native.moduleOffset",
];

/**
 * Fingerprint for crashes without a JavaScript stack (native dumps, processes
 * gone), so the backend dedupes and resolves them like error reports.
 */
export function crashFingerprint(
  appVersion: string,
  type: CrashType,
  error: ReportableError,
  attributes: CrashAttributes,
): string {
  return computeIdentityFingerprint(
    appVersion,
    type,
    error.code ?? "",
    ...CRASH_IDENTITY_ATTRIBUTES.map((key) => String(attributes[key] ?? "")),
  );
}

/**
 * Create a short-lived OTel provider, record a crash error span,
 * flush the export, and shut down.
 *
 * Without a `context`, the span carries the renderer's current error context.
 */
export async function reportCrash(
  type: CrashType,
  error: ReportableError,
  context?: Record<string, string>,
  sourceProcess?: string,
  consentGiven = false,
  attributes?: CrashAttributes,
): Promise<void> {
  // reports raised before persistence is read (early crashes, the --report
  // helper) take the instance id from the previous session
  await restoreTelemetryIdentity();
  const resource = createVortexResource("report");

  const exporter = new SanitizingSpanExporter(
    new OTLPTraceExporter({
      url: `${COLLECTOR_URL}/v1/traces`,
      headers: OTLP_HEADERS,
    }),
    () => consentGiven,
    lateResourceAttributes,
  );

  const provider = new BasicTracerProvider({
    resource,
    spanProcessors: [new SimpleSpanProcessor(exporter)],
  });
  // Don't call provider.register() — if a global provider is already
  // registered, OTel silently ignores subsequent registrations. Use
  // provider.getTracer() directly so spans go through this provider's
  // exporter and forceFlush() actually sends them.

  try {
    const tracer = provider.getTracer("vortex.crash");
    const spanAttributes: CrashAttributes = {
      "crash.type": type,
      "crash.sourceProcess": sourceProcess ?? "unknown",
      "error.message": sanitizeFramePath(error.message),
      "error.code": error.code ?? "",
      ...attributes,
    };
    const span = tracer.startSpan("crash.report", { attributes: spanAttributes });

    const errorObj = new Error(error.message);
    errorObj.stack = error.stack;
    recordErrorOnSpan(span, errorObj, app.getVersion(), context ?? getRendererErrorContext(), {
      "error.title": error.title ?? `Native crash: ${type}`,
      // overridden by the stack fingerprint when the error has a stack
      "error.fingerprint": crashFingerprint(app.getVersion(), type, error, spanAttributes),
    });
    span.end();
  } finally {
    await provider.forceFlush();
    await provider.shutdown();
  }
}

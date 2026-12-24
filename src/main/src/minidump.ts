import type { FileHandle } from "node:fs/promises";
import { open } from "node:fs/promises";
import * as path from "node:path";

import { getErrorCode, getErrorMessageOrDefault } from "@vortex/shared";

/**
 * Minimal minidump reader. Extracts the crash facts that fit in an OTel
 * span — exception code, faulting module + offset, process type — without
 * Breakpad/Crashpad tooling. Full stackwalking needs unwind info and
 * symbols; module-level attribution is enough to cluster native crashes
 * (GPU drivers, AV injections, our own native addons).
 *
 * A dump is a directory of offsets into the file, so only the few records
 * the summary needs are read, each by position. Memory use does not depend
 * on the size of the dump.
 *
 * Format reference: MINIDUMP_HEADER and friends (minidumpapiset.h), plus
 * Crashpad's MinidumpCrashpadInfo for the process-type annotation.
 */

export interface IMinidumpSummary {
  /** NT status code as lowercase hex, e.g. "0xc0000005" */
  exceptionCode: string;
  /** Well-known name for the code, e.g. "ACCESS_VIOLATION" */
  exceptionName?: string;
  exceptionAddress: string;
  /** Basename of the module containing the faulting address */
  module?: string;
  moduleVersion?: string;
  /** Faulting address relative to the module base, as hex */
  moduleOffset?: string;
  /** Symbol-server id of the faulting module (PDB GUID + age, or ELF build
   *  id), so the offset can be resolved against a symbol store */
  moduleId?: string;
  /** Crashpad process-type annotation: browser, renderer, gpu-process, ... */
  processType?: string;
  /** Version of the app that wrote the dump: Electron's `_version`
   *  annotation, else the main module's file version */
  appVersion?: string;
  /** Fatal error message from Chromium (`LOG_FATAL` / `CHECK`) or Electron's
   *  V8 fatal error handler, if present */
  fatalMessage?: string;
  /** Code addresses found on the faulting thread's stack, nearest first, as
   *  "module+0xoffset". This is a scan, not an unwind: every stack word that
   *  points into a loaded module is listed, so stale entries can appear
   *  between real return addresses. */
  stack?: string[];
  /** The modules named in {@link stack}, as "name|version|id", so each offset
   *  can be resolved against a symbol store */
  stackModules?: string[];
}

/** Exception code Chromium raises for DumpWithoutCrashing(): a dump was
 *  written but the process carried on, so it is not a crash. */
export const DUMP_WITHOUT_CRASHING_CODE = "0x517a7ed";

const MINIDUMP_SIGNATURE = 0x504d444d; // "MDMP"

const STREAM_THREAD_LIST = 3;
const STREAM_MODULE_LIST = 4;
const STREAM_EXCEPTION = 6;
const STREAM_SYSTEM_INFO = 7;
const STREAM_CRASHPAD_INFO = 0x43500001;

const THREAD_ENTRY_SIZE = 48;
const MODULE_ENTRY_SIZE = 108;
const VS_FIXEDFILEINFO_SIGNATURE = 0xfeef04bd;

const WINDOWS_EXCEPTION_NAMES: Record<number, string> = {
  0x0517a7ed: "DUMP_WITHOUT_CRASHING",
  // Crashpad's SIGABRT handler: abort(), e.g. a Node fatal error
  0x40000015: "FATAL_APP_EXIT",
  0x80000003: "BREAKPOINT",
  0xc0000005: "ACCESS_VIOLATION",
  0xc0000006: "IN_PAGE_ERROR",
  0xc000001d: "ILLEGAL_INSTRUCTION",
  0xc0000025: "NONCONTINUABLE_EXCEPTION",
  0xc00000fd: "STACK_OVERFLOW",
  0xc0000135: "DLL_NOT_FOUND",
  0xc0000142: "DLL_INIT_FAILED",
  0xc0000374: "HEAP_CORRUPTION",
  0xc0000409: "STACK_BUFFER_OVERRUN",
  0xc0000602: "FAIL_FAST",
};

// On Linux, Crashpad stores the signal number as the exception code
const LINUX_SIGNAL_NAMES: Record<number, string> = {
  4: "SIGILL",
  5: "SIGTRAP",
  6: "SIGABRT",
  7: "SIGBUS",
  8: "SIGFPE",
  11: "SIGSEGV",
  31: "SIGSYS",
};

// MDOSPlatform values from the SystemInfoStream PlatformId field
const MD_OS_LINUX = 0x8201;
const MD_OS_ANDROID = 0x8202; // why not? xD

// Largest single record read from a dump. Sizes and counts come from the
// file, so a corrupt field must not be able to request an arbitrary amount.
const MAX_READ_SIZE = 1024 * 1024;

// Most stack entries one crash report carries
const MAX_STACK_FRAMES = 32;
// How far up the stack to look for code addresses
const MAX_STACK_SCAN_SIZE = 256 * 1024;

// MINIDUMP_SYSTEM_INFO ProcessorArchitecture values, each with the offset of
// the stack pointer inside that architecture's thread context record
const STACK_POINTER_OFFSET: Record<number, number> = {
  9: 0x98, // AMD64: CONTEXT.Rsp
  12: 0x100, // ARM64: CONTEXT.Sp
};

// Crashpad annotation counts also come from the file, and every entry costs
// a read or two, so the number of entries is capped as well as their size.
// Electron's dumps carry one module and a few dozen annotations; a count past
// these is corrupt.
const MAX_CRASHPAD_MODULES = 64;
const MAX_ANNOTATIONS = 1024;

interface ILocation {
  size: number;
  rva: number;
}

/** Bytes of a dump, read by position. A read outside the data throws a
 *  RangeError, which the parser reports as a malformed dump. */
interface IByteSource {
  read(offset: number, length: number): Promise<Buffer>;
}

function assertReadable(length: number): void {
  if (!Number.isSafeInteger(length) || length < 0 || length > MAX_READ_SIZE) {
    throw new RangeError(`refusing to read ${length} bytes from a minidump`);
  }
}

function bufferSource(buffer: Buffer): IByteSource {
  return {
    read: (offset, length) =>
      Promise.resolve().then(() => {
        assertReadable(length);
        if (offset + length > buffer.length) {
          throw new RangeError("read past the end of the minidump");
        }
        return buffer.subarray(offset, offset + length);
      }),
  };
}

// Smallest read from disk. The parser asks for about a hundred records of a
// few bytes each, mostly close together, and every disk read is a round trip
// through the thread pool, which is slow on a busy startup. Reading ahead
// turns those into a handful of reads per dump.
const READ_AHEAD_SIZE = 4 * 1024;
// Read-ahead windows kept. The parser moves between a few regions of the file
// (the exception record, module names and debug records, annotations) and
// comes back to some of them, which should not read them again.
const READ_AHEAD_WINDOWS = 4;

function fileSource(handle: FileHandle): IByteSource {
  const windows: Array<{ offset: number; data: Buffer }> = [];
  return {
    read: async (offset, length) => {
      assertReadable(length);
      const cached = windows.find(
        (window) =>
          offset >= window.offset && offset + length <= window.offset + window.data.length,
      );
      if (cached !== undefined) {
        const start = offset - cached.offset;
        return cached.data.subarray(start, start + length);
      }
      const buffer = Buffer.alloc(Math.max(length, READ_AHEAD_SIZE));
      let filled = 0;
      while (filled < buffer.length) {
        const { bytesRead } = await handle.read(
          buffer,
          filled,
          buffer.length - filled,
          offset + filled,
        );
        if (bytesRead === 0) {
          break;
        }
        filled += bytesRead;
      }
      if (filled < length) {
        throw new RangeError("read past the end of the minidump");
      }
      windows.unshift({ offset, data: buffer.subarray(0, filled) });
      windows.length = Math.min(windows.length, READ_AHEAD_WINDOWS);
      return buffer.subarray(0, length);
    },
  };
}

export type MinidumpResult =
  | { summary: IMinidumpSummary; unreadableReason?: never; parserError?: never }
  | {
      summary?: never;
      unreadableReason:
        | "read-failed"
        | "invalid-signature"
        | "missing-exception"
        | "malformed-dump";
      parserError?: never;
    }
  | {
      summary?: never;
      /** The parser threw something other than a file system error or a
       *  malformed-dump RangeError: a bug in this module, not in the dump */
      unreadableReason: "parser-error";
      /** The error message, for the log */
      parserError: string;
    };

export async function summarizeMinidumpFile(filePath: string): Promise<MinidumpResult> {
  let handle: FileHandle | undefined;
  try {
    handle = await open(filePath, "r");
    return await parse(fileSource(handle));
  } catch (err) {
    // file system errors carry a code (ENOENT, EIO, EBUSY, ...)
    if (getErrorCode(err) !== null) {
      return { unreadableReason: "read-failed" };
    }
    return { unreadableReason: "parser-error", parserError: getErrorMessageOrDefault(err) };
  } finally {
    await handle?.close().catch(() => {
      /* ignored */
    });
  }
}

export function parseMinidump(buffer: Buffer): Promise<MinidumpResult> {
  return parse(bufferSource(buffer));
}

async function parse(source: IByteSource): Promise<MinidumpResult> {
  try {
    if ((await source.read(0, 4)).readUInt32LE(0) !== MINIDUMP_SIGNATURE) {
      return { unreadableReason: "invalid-signature" };
    }

    // MINIDUMP_HEADER: NumberOfStreams(8), StreamDirectoryRva(12)
    const header = await source.read(8, 8);
    const streamCount = header.readUInt32LE(0);
    const directory = await source.read(header.readUInt32LE(4), streamCount * 12);

    const streams = new Map<number, ILocation>();
    for (let i = 0; i < streamCount; i++) {
      const entry = i * 12;
      streams.set(directory.readUInt32LE(entry), {
        size: directory.readUInt32LE(entry + 4),
        rva: directory.readUInt32LE(entry + 8),
      });
    }

    const exception = streams.get(STREAM_EXCEPTION);
    if (exception === undefined) {
      return { unreadableReason: "missing-exception" };
    }

    // MINIDUMP_EXCEPTION_STREAM: ThreadId(0), alignment(4), then
    // MINIDUMP_EXCEPTION: ExceptionCode(8), ExceptionFlags(12),
    // ExceptionRecord(16), ExceptionAddress(24). Read from the start of the
    // stream, so the read-ahead also covers the fields the stack scan needs.
    const record = await source.read(exception.rva, 32);
    const code = record.readUInt32LE(8);
    const address = Number(record.readBigUInt64LE(24));

    const summary: IMinidumpSummary = {
      exceptionCode: hex(code),
      exceptionName: await exceptionName(code, source, streams.get(STREAM_SYSTEM_INFO)),
      exceptionAddress: hex(address),
    };

    const modules = await readModules(source, streams.get(STREAM_MODULE_LIST));
    const names = moduleNameReader(source);
    const faulting = findModule(modules, address);
    if (faulting !== undefined) {
      summary.module = await names(faulting);
      summary.moduleVersion = faulting.version;
      summary.moduleOffset = hex(address - faulting.base);
      summary.moduleId = await readModuleId(source, faulting.debugRecord);
    }

    const frames = await bestEffort(() => readFaultingStack(source, streams, exception, modules));
    if (frames !== undefined && frames.length > 0) {
      const described = await bestEffort(() => describeStack(source, frames, names));
      if (described !== undefined) {
        summary.stack = described.stack;
        summary.stackModules = described.modules;
      }
    }

    const annotations = await readCrashpadAnnotations(source, streams.get(STREAM_CRASHPAD_INFO));
    const processType = annotations.get("ptype") ?? annotations.get("process_type");
    if (processType !== undefined) {
      summary.processType = processType;
    }
    // the main executable is always the first module in the list; its file
    // version is the app version with a fourth ".0" appended
    const appVersion =
      annotations.get("_version") ?? modules[0]?.version?.replace(/^(\d+\.\d+\.\d+)\.0$/, "$1");
    if (appVersion !== undefined) {
      summary.appVersion = appVersion;
    }
    const fatalMessage = getFatalMessage(annotations);
    if (fatalMessage !== undefined) {
      summary.fatalMessage = fatalMessage;
    }

    return { summary };
  } catch (err) {
    if (err instanceof RangeError) {
      // truncated or malformed dump
      return { unreadableReason: "malformed-dump" };
    }
    throw err;
  }
}

const hex = (value: number): string => `0x${value.toString(16)}`;

/**
 * Extract a fatal error message from Crashpad annotations.
 *
 * Prefers Chromium's `LOG_FATAL` key. Falls back to Electron's V8 fatal error
 * keys (`electron.v8-fatal.location` / `.message`), since Electron's V8 fatal
 * handler writes those keys and aborts directly rather than going through `LOG_FATAL`.
 */
export function getFatalMessage(annotations: ReadonlyMap<string, string>): string | undefined {
  const logFatal = annotations.get("LOG_FATAL");
  if (logFatal) {
    return logFatal;
  }

  const location = annotations.get("electron.v8-fatal.location");
  const message = annotations.get("electron.v8-fatal.message");
  if (!location && !message) {
    return undefined;
  }

  let formatted = "V8 fatal error";
  if (location) {
    formatted += ` in ${location}`;
  }
  if (message) {
    formatted += `: ${message}`;
  }
  return formatted;
}

/** Run a step whose result the summary can do without. A malformed dump or a
 *  disk error there loses that detail, not the summary read so far; any other
 *  error is a parser bug and is passed up to be reported as one. */
async function bestEffort<T>(step: () => Promise<T>): Promise<T | undefined> {
  try {
    return await step();
  } catch (err) {
    if (err instanceof RangeError || getErrorCode(err) !== null) {
      return undefined;
    }
    throw err;
  }
}

/** Pick the name table by dump origin: MINIDUMP_SYSTEM_INFO PlatformId(20)
 *  distinguishes NT status codes from POSIX signal numbers. */
async function exceptionName(
  code: number,
  source: IByteSource,
  systemInfo: ILocation | undefined,
): Promise<string | undefined> {
  if (systemInfo !== undefined) {
    const platformId = (await source.read(systemInfo.rva + 20, 4)).readUInt32LE(0);
    if (platformId === MD_OS_LINUX || platformId === MD_OS_ANDROID) {
      return LINUX_SIGNAL_NAMES[code];
    }
  }
  return WINDOWS_EXCEPTION_NAMES[code];
}

/** A module as its list entry describes it. The name and debug record live
 *  elsewhere in the file and are only read for the module that is needed. */
interface IModule {
  base: number;
  size: number;
  version?: string;
  nameRva: number;
  debugRecord: ILocation;
}

async function readModules(
  source: IByteSource,
  location: ILocation | undefined,
): Promise<IModule[]> {
  if (location === undefined) {
    return [];
  }

  // MINIDUMP_MODULE_LIST: NumberOfModules(0), then MINIDUMP_MODULE[n]:
  // BaseOfImage(0), SizeOfImage(8), CheckSum(12), TimeDateStamp(16),
  // ModuleNameRva(20), VersionInfo(24, VS_FIXEDFILEINFO), CvRecord(76, LOCATION)
  const count = (await source.read(location.rva, 4)).readUInt32LE(0);
  const list = await source.read(location.rva + 4, count * MODULE_ENTRY_SIZE);

  const modules: IModule[] = [];
  for (let i = 0; i < count; i++) {
    const entry = i * MODULE_ENTRY_SIZE;

    let version: string | undefined;
    if (list.readUInt32LE(entry + 24) === VS_FIXEDFILEINFO_SIGNATURE) {
      const ms = list.readUInt32LE(entry + 32);
      const ls = list.readUInt32LE(entry + 36);
      version = `${ms >>> 16}.${ms & 0xffff}.${ls >>> 16}.${ls & 0xffff}`;
    }

    modules.push({
      base: Number(list.readBigUInt64LE(entry)),
      size: list.readUInt32LE(entry + 8),
      version,
      nameRva: list.readUInt32LE(entry + 20),
      debugRecord: { size: list.readUInt32LE(entry + 76), rva: list.readUInt32LE(entry + 80) },
    });
  }

  return modules;
}

const findModule = (modules: IModule[], address: number): IModule | undefined =>
  modules.find((m) => address >= m.base && address < m.base + m.size);

/** Reads module basenames, each from the file at most once. */
function moduleNameReader(source: IByteSource): (module: IModule) => Promise<string> {
  const known = new Map<number, string>();
  return async (module) => {
    let name = known.get(module.nameRva);
    if (name === undefined) {
      name = path.win32.basename(await readUtf16String(source, module.nameRva));
      known.set(module.nameRva, name);
    }
    return name;
  };
}

interface IStackFrame {
  module: IModule;
  offset: number;
}

/**
 * Code addresses on the stack of the thread that raised the exception, from
 * its stack pointer upwards. Without unwind info the frames can't be walked,
 * so this lists every stack word that points into a loaded module.
 */
async function readFaultingStack(
  source: IByteSource,
  streams: Map<number, ILocation>,
  exception: ILocation,
  modules: IModule[],
): Promise<IStackFrame[]> {
  const systemInfo = streams.get(STREAM_SYSTEM_INFO);
  const threadList = streams.get(STREAM_THREAD_LIST);
  if (systemInfo === undefined || threadList === undefined || modules.length === 0) {
    return [];
  }
  const stackPointerOffset =
    STACK_POINTER_OFFSET[(await source.read(systemInfo.rva, 2)).readUInt16LE(0)];
  if (stackPointerOffset === undefined) {
    return [];
  }

  // MINIDUMP_EXCEPTION_STREAM: ThreadId(0), ..., ThreadContext(160, LOCATION)
  const threadId = (await source.read(exception.rva, 4)).readUInt32LE(0);
  const contextRva = (await source.read(exception.rva + 160, 8)).readUInt32LE(4);
  const stackPointer = Number(
    (await source.read(contextRva + stackPointerOffset, 8)).readBigUInt64LE(0),
  );

  // MINIDUMP_THREAD_LIST: NumberOfThreads(0), then MINIDUMP_THREAD[n]:
  // ThreadId(0), ..., Stack(24): StartOfMemoryRange(0), DataSize(8), Rva(12)
  const count = (await source.read(threadList.rva, 4)).readUInt32LE(0);
  const threads = await source.read(threadList.rva + 4, count * THREAD_ENTRY_SIZE);
  let entry = -1;
  for (let i = 0; i < count && entry < 0; i++) {
    if (threads.readUInt32LE(i * THREAD_ENTRY_SIZE) === threadId) {
      entry = i * THREAD_ENTRY_SIZE;
    }
  }
  if (entry < 0) {
    return [];
  }
  const stackStart = Number(threads.readBigUInt64LE(entry + 24));
  const stackSize = threads.readUInt32LE(entry + 32);
  const stackRva = threads.readUInt32LE(entry + 36);

  // the captured stack normally starts below the faulting frame, because the
  // exception dispatcher was already running on it when the dump was written
  const skip =
    stackPointer >= stackStart && stackPointer < stackStart + stackSize
      ? stackPointer - stackStart
      : 0;
  const scanSize = Math.min(stackSize - skip, MAX_STACK_SCAN_SIZE);
  const stack = await source.read(stackRva + skip, scanSize - (scanSize % 8));

  const lowest = Math.min(...modules.map((m) => m.base));
  const highest = Math.max(...modules.map((m) => m.base + m.size));
  const frames: IStackFrame[] = [];
  for (let at = 0; at < stack.length && frames.length < MAX_STACK_FRAMES; at += 8) {
    const value = Number(stack.readBigUInt64LE(at));
    if (value < lowest || value >= highest) {
      continue;
    }
    const module = findModule(modules, value);
    if (module !== undefined) {
      frames.push({ module, offset: value - module.base });
    }
  }
  return frames;
}

async function describeStack(
  source: IByteSource,
  frames: IStackFrame[],
  nameOf: (module: IModule) => Promise<string>,
): Promise<{ stack: string[]; modules: string[] }> {
  const stack: string[] = [];
  const modules = new Map<IModule, string>();
  for (const frame of frames) {
    const name = await nameOf(frame.module);
    stack.push(`${name}+${hex(frame.offset)}`);
    if (!modules.has(frame.module)) {
      const id = await readModuleId(source, frame.module.debugRecord);
      modules.set(frame.module, [name, frame.module.version ?? "", id ?? ""].join("|"));
    }
  }
  return { stack, modules: [...modules.values()] };
}

/** The module's debug identity as a symbol server spells it: CodeView
 *  "RSDS" records give PDB GUID + age, Breakpad's "LEpB" gives the ELF
 *  build id (GUID-formatted, age 0). */
async function readModuleId(source: IByteSource, location: ILocation): Promise<string | undefined> {
  if (location.rva === 0 || location.size < 24) {
    return undefined;
  }
  const record = await source.read(location.rva, 24);
  const signature = record.toString("latin1", 0, 4);
  const guid = record.subarray(4, 20);
  if (signature === "RSDS") {
    return formatGuid(guid) + record.readUInt32LE(20).toString(16).toUpperCase();
  }
  if (signature === "LEpB") {
    return formatGuid(guid) + "0";
  }
  return undefined;
}

/** GUID as the symbol server spells it: mixed-endian fields, upper-case, no dashes. */
function formatGuid(bytes: Buffer): string {
  const hex = (b: Buffer): string => b.toString("hex").toUpperCase();
  return (
    hex(Buffer.from(bytes.subarray(0, 4)).reverse()) +
    hex(Buffer.from(bytes.subarray(4, 6)).reverse()) +
    hex(Buffer.from(bytes.subarray(6, 8)).reverse()) +
    hex(bytes.subarray(8, 16))
  );
}

/** Annotations collected so far, and how many more entries may be read. */
interface IAnnotations {
  values: Map<string, string>;
  remaining: number;
}

/** Read the entry count of an annotation dictionary and charge it to the
 *  budget shared by every dictionary in the dump. */
async function readAnnotationCount(
  source: IByteSource,
  rva: number,
  into: IAnnotations,
): Promise<number> {
  const count = (await source.read(rva, 4)).readUInt32LE(0);
  if (count > into.remaining) {
    throw new RangeError(`too many crashpad annotations: ${count}`);
  }
  into.remaining -= count;
  return count;
}

/**
 * Every string annotation in the dump, process-level first, then per module
 * (where Chromium's crash keys such as ptype and LOG_FATAL live). The first
 * value seen for a key wins.
 */
async function readCrashpadAnnotations(
  source: IByteSource,
  location: ILocation | undefined,
): Promise<Map<string, string>> {
  const annotations: IAnnotations = { values: new Map(), remaining: MAX_ANNOTATIONS };
  if (location === undefined) {
    return annotations.values;
  }

  try {
    // MinidumpCrashpadInfo: version(0), report_id(4), client_id(20),
    // simple_annotations(36, LOCATION), module_list(44, LOCATION)
    const info = await source.read(location.rva + 36, 16);
    await readSimpleAnnotations(
      source,
      { size: info.readUInt32LE(0), rva: info.readUInt32LE(4) },
      annotations,
    );

    // MinidumpModuleCrashpadInfoList: count(0), then entries[count]:
    // module_list_index(0), location(4, LOCATION)
    const listRva = info.readUInt32LE(12);
    if (listRva === 0) {
      return annotations.values;
    }
    const moduleCount = (await source.read(listRva, 4)).readUInt32LE(0);
    if (moduleCount > MAX_CRASHPAD_MODULES) {
      throw new RangeError(`too many crashpad modules: ${moduleCount}`);
    }
    const list = await source.read(listRva + 4, moduleCount * 12);
    for (let i = 0; i < moduleCount; i++) {
      const infoRva = list.readUInt32LE(i * 12 + 8);
      // MinidumpModuleCrashpadInfo: version(0), list_annotations(4),
      // simple_annotations(12, LOCATION), annotation_objects(20, LOCATION)
      const moduleInfo = await source.read(infoRva + 12, 16);
      await readSimpleAnnotations(
        source,
        { size: moduleInfo.readUInt32LE(0), rva: moduleInfo.readUInt32LE(4) },
        annotations,
      );
      await readAnnotationObjects(
        source,
        { size: moduleInfo.readUInt32LE(8), rva: moduleInfo.readUInt32LE(12) },
        annotations,
      );
    }
  } catch {
    // Annotations are optional: whatever was read before a corrupt record or
    // a disk error is still reported, alongside the exception and module
    // already in the summary.
  }

  return annotations.values;
}

/** MinidumpSimpleStringDictionary: count(0), then entries[count]:
 *  key_rva(0), value_rva(4) — both MinidumpUTF8String: length(0), utf8 data. */
async function readSimpleAnnotations(
  source: IByteSource,
  location: ILocation,
  into: IAnnotations,
): Promise<void> {
  if (location.rva === 0 || location.size === 0) {
    return;
  }
  const count = await readAnnotationCount(source, location.rva, into);
  const entries = await source.read(location.rva + 4, count * 8);
  for (let i = 0; i < count; i++) {
    const key = await readUtf8String(source, entries.readUInt32LE(i * 8));
    if (!into.values.has(key)) {
      into.values.set(key, await readUtf8String(source, entries.readUInt32LE(i * 8 + 4)));
    }
  }
}

const ANNOTATION_TYPE_STRING = 1;

/** MinidumpAnnotationList — the typed annotation objects where Electron's
 *  Crashpad puts ptype and Chromium its crash keys: count(0), then
 *  entries[count] of 12 bytes: name RVA (MinidumpUTF8String), type u16,
 *  reserved u16, value RVA (MinidumpByteArray: length u32 + utf8 data). */
async function readAnnotationObjects(
  source: IByteSource,
  location: ILocation,
  into: IAnnotations,
): Promise<void> {
  if (location.rva === 0 || location.size === 0) {
    return;
  }
  const count = await readAnnotationCount(source, location.rva, into);
  const entries = await source.read(location.rva + 4, count * 12);
  for (let i = 0; i < count; i++) {
    const entry = i * 12;
    if (entries.readUInt16LE(entry + 4) !== ANNOTATION_TYPE_STRING) {
      continue;
    }
    const key = await readUtf8String(source, entries.readUInt32LE(entry));
    if (!into.values.has(key)) {
      into.values.set(key, await readUtf8String(source, entries.readUInt32LE(entry + 8)));
    }
  }
}

/** A length-prefixed string: byte length(0), then the data. */
async function readSizedString(
  source: IByteSource,
  rva: number,
  encoding: BufferEncoding,
): Promise<string> {
  const length = (await source.read(rva, 4)).readUInt32LE(0);
  return (await source.read(rva + 4, length)).toString(encoding);
}

const readUtf16String = (source: IByteSource, rva: number): Promise<string> =>
  readSizedString(source, rva, "utf16le");

const readUtf8String = (source: IByteSource, rva: number): Promise<string> =>
  readSizedString(source, rva, "utf8");

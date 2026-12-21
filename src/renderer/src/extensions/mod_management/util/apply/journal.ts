import {
  AbsolutePathSchema,
  GeneratedFileSourceSchema,
  OperationSchema,
  type GeneratedFileSource,
  type Operation,
} from "@nexusmods/mod-pipeline";
import { VortexDeploymentMethodId } from "@vortex/shared";
import { z } from "zod";

type MutuallyAssignable<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type Assert<T extends true> = T;

/** One step of a run; progress names it by its position. */
export interface JournalEntry {
  operation: Operation;
  /** resolved when the run starts, so recovery doesn't depend on Stage */
  stagedPath?: string;
  /** where a BACKUP moves the game's original and a RESTORE finds it; resolved when the run starts */
  backupPath?: string;
  /** where a REMOVE or a BACKUP sets its file aside; resolved when the run starts */
  keptPath?: string;
  /**
   * the staged file is on another drive than the destination, so an ADD copies it and the copy is
   * told apart by its content; resolved when the run starts
   */
  copy?: true;
}

export const JournalPhase = {
  Applying: "applying",
  RollingBack: "rolling-back",
} as const;
export type JournalPhase = (typeof JournalPhase)[keyof typeof JournalPhase];

const manifestSaveDetailsSchema = z.object({
  deploymentMethod: z.string().transform(VortexDeploymentMethodId),
  clearedDestinations: z.array(AbsolutePathSchema),
});

/**
 * What saving a run's manifests needs besides its entries: the deployment method they record, and
 * the destinations whose entries the plan drops.
 */
type ManifestSaveDetails = z.infer<typeof manifestSaveDetailsSchema>;

/** What a run's journal header holds besides its id and entries. */
export interface JournalHeaderDetails {
  manifestSaveDetails?: ManifestSaveDetails;
  /** every generated file the run's plan declared, added or already on disk */
  generatedFiles?: readonly GeneratedFileSource[];
}

/** The header details */
export const headerDetailsOf = ({
  manifestSaveDetails,
  generatedFiles,
}: JournalHeaderDetails): JournalHeaderDetails => ({ manifestSaveDetails, generatedFiles });

/** A run as its journal records it. */
export interface Journal extends JournalHeaderDetails {
  runId: string;
  entries: JournalEntry[];
  phase: JournalPhase;
  /** the entries that may have changed the disk, so a rollback undoes them */
  changing: ReadonlySet<number>;
  done: ReadonlySet<number>;
  /** the entries marked done with their file set aside */
  kept: ReadonlySet<number>;
  undone: ReadonlySet<number>;
  /** the folders the run made, so a rollback can remove them */
  createdFolders: { index: number; path: string }[];
  /** the folders the run may have removed, in the order it removed them, for a rollback to restore */
  removedFolders: readonly RemovedFolder[];
}

/**
 * A folder a run may have removed: an empty one at an ADD's destination, named by the ADD's
 * entry, or one that held only its tag once the run's steps emptied it, named by its path.
 */
export type RemovedFolder = { index: number } | { path: string };

export const JournalReadStatus = {
  None: "none",
  Invalid: "invalid",
  Found: "found",
} as const;

/** A journal read back. */
export interface FoundRead {
  status: typeof JournalReadStatus.Found;
  journal: Journal;
  /** the journal without its torn last line, when a kill left one */
  withoutTornLine?: Uint8Array;
}

export type JournalRead =
  | { status: typeof JournalReadStatus.None }
  | { status: typeof JournalReadStatus.Invalid }
  | FoundRead;

/**
 * The journal of apply's runs, kept in one place: what an awaited call recorded survives a kill
 * and is flushed to disk; a power cut may undo the latest call.
 */
export interface JournalRun {
  /** a journal that can't be read is reported and left in place */
  read(): Promise<JournalRead>;
  /** starts a run; false when a journal is already there */
  start(
    entries: readonly JournalEntry[],
    runId: string,
    details?: JournalHeaderDetails,
  ): Promise<boolean>;
  /** continues the run just read, first removing a torn last line */
  resume(read: FoundRead): Promise<void>;
  /** called before the entry first changes the disk */
  markChanging(index: number): Promise<void>;
  /** `kept` when the entry set its file aside */
  markDone(index: number, kept?: boolean): Promise<void>;
  recordFolder(index: number, folderPath: string): Promise<void>;
  /** called before the run removes the folder */
  recordRemovedFolder(folder: RemovedFolder): Promise<void>;
  startRollback(): Promise<void>;
  markUndone(index: number): Promise<void>;
  close(): Promise<void>;
  /** removes the journal, the last step of a run; does nothing when there is none */
  finish(): Promise<void>;
}

const JOURNAL_VERSION = 3;
const NEWLINE = 0x0a;

export const LineType = {
  Header: "header",
  Changing: "changing",
  Done: "done",
  Folder: "folder",
  RemovedFolder: "removed-folder",
  Phase: "phase",
  Undone: "undone",
} as const;

const positionSchema = z.number().int().nonnegative();

/** What a journal holds of its run besides its entries and progress. */
export const JournalHeaderSchema = z.object({
  type: z.literal(LineType.Header),
  version: z.literal(JOURNAL_VERSION),
  runId: z.string(),
  count: positionSchema,
  manifestSaveDetails: manifestSaveDetailsSchema.optional(),
  generatedFiles: z.array(GeneratedFileSourceSchema).optional(),
});

const entrySchema = z.object({
  operation: OperationSchema,
  stagedPath: AbsolutePathSchema.optional(),
  backupPath: AbsolutePathSchema.optional(),
  keptPath: AbsolutePathSchema.optional(),
  copy: z.literal(true).optional(),
});

// typecheck fails when the schema and its type drift apart
type _EntryMatches = Assert<MutuallyAssignable<z.infer<typeof entrySchema>, JournalEntry>>;

export const JournalEntrySchema: z.ZodType<JournalEntry> = entrySchema;

const progressSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal(LineType.Changing), index: positionSchema }),
  z.object({
    type: z.literal(LineType.Done),
    index: positionSchema,
    kept: z.literal(true).optional(),
  }),
  z.object({ type: z.literal(LineType.Undone), index: positionSchema }),
  z.object({ type: z.literal(LineType.Folder), index: positionSchema, path: AbsolutePathSchema }),
  // one of index and path, checked when read
  z.object({
    type: z.literal(LineType.RemovedFolder),
    index: positionSchema.optional(),
    path: AbsolutePathSchema.optional(),
  }),
  z.object({ type: z.literal(LineType.Phase), phase: z.enum(JournalPhase) }),
]);

/** A line a run appends to its journal as it progresses. */
export type ProgressLine = z.input<typeof progressSchema>;

/** The value a JSON text holds, or undefined when it doesn't match the schema. */
export const parseLine = <T>(schema: z.ZodType<T>, line: string): T | undefined => {
  try {
    const result = schema.safeParse(JSON.parse(line));
    return result.success ? result.data : undefined;
  } catch {
    return undefined;
  }
};

/** Drops a torn last line; anything else malformed fails the whole journal. */
function parseJournal(text: string): Journal | undefined {
  const [headerLine = "", ...lines] = text.split("\n").slice(0, -1);
  const header = parseLine(JournalHeaderSchema, headerLine);
  if (header === undefined || lines.length < header.count) {
    return undefined;
  }

  const entries: JournalEntry[] = [];
  for (const line of lines.slice(0, header.count)) {
    const entry = parseLine(entrySchema, line);
    if (entry === undefined) {
      return undefined;
    }
    entries.push(entry);
  }

  let phase: JournalPhase = JournalPhase.Applying;
  const changing = new Set<number>();
  const done = new Set<number>();
  const kept = new Set<number>();
  const undone = new Set<number>();
  const createdFolders: Journal["createdFolders"] = [];
  const removedFolders: RemovedFolder[] = [];
  for (const line of lines.slice(header.count)) {
    const progress = parseLine(progressSchema, line);
    if (progress === undefined) {
      return undefined;
    }
    if (progress.type === LineType.Phase) {
      phase = progress.phase;
      continue;
    }
    if (progress.type === LineType.RemovedFolder) {
      const { index, path } = progress;
      if (path !== undefined && index === undefined) {
        removedFolders.push({ path });
      } else if (index !== undefined && path === undefined && index < header.count) {
        removedFolders.push({ index });
      } else {
        return undefined;
      }
      continue;
    }
    if (progress.index >= header.count) {
      return undefined;
    }
    if (progress.type === LineType.Changing) {
      changing.add(progress.index);
    } else if (progress.type === LineType.Done) {
      done.add(progress.index);
      if (progress.kept === true) {
        kept.add(progress.index);
      }
    } else if (progress.type === LineType.Undone) {
      undone.add(progress.index);
    } else {
      createdFolders.push({ index: progress.index, path: progress.path });
    }
  }
  return {
    runId: header.runId,
    ...headerDetailsOf(header),
    entries,
    phase,
    changing,
    done,
    kept,
    undone,
    createdFolders,
    removedFolders,
  };
}

const encodeLines = (lines: readonly object[]): Uint8Array =>
  new TextEncoder().encode(lines.map((line) => `${JSON.stringify(line)}\n`).join(""));

export const journalHeaderOf = (
  entries: readonly JournalEntry[],
  runId: string,
  details: JournalHeaderDetails = {},
): z.input<typeof JournalHeaderSchema> => ({
  type: LineType.Header,
  version: JOURNAL_VERSION,
  runId,
  count: entries.length,
  manifestSaveDetails: details.manifestSaveDetails,
  generatedFiles: details.generatedFiles === undefined ? undefined : [...details.generatedFiles],
});

/** A new journal: the run's header and entries. */
export const encodeJournal = (
  entries: readonly JournalEntry[],
  runId: string,
  details?: JournalHeaderDetails,
): Uint8Array => encodeLines([journalHeaderOf(entries, runId, details), ...entries]);

export const encodeProgress = (line: ProgressLine): Uint8Array => encodeLines([line]);

/** Reads a journal from its bytes; undefined when there is none. */
export function decodeJournal(bytes: Uint8Array | undefined): JournalRead {
  if (bytes === undefined) {
    return { status: JournalReadStatus.None };
  }
  const journal = parseJournal(new TextDecoder().decode(bytes));
  if (journal === undefined) {
    return { status: JournalReadStatus.Invalid };
  }
  const completeLength = bytes.lastIndexOf(NEWLINE) + 1;
  return completeLength < bytes.length
    ? {
        status: JournalReadStatus.Found,
        journal,
        withoutTornLine: bytes.subarray(0, completeLength),
      }
    : { status: JournalReadStatus.Found, journal };
}

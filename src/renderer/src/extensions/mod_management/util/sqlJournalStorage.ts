import * as fs from "node:fs/promises";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";

import { AbsolutePathSchema } from "@nexusmods/mod-pipeline";
import { getErrorCode } from "@vortex/shared";
import { z } from "zod";

import {
  headerDetailsOf,
  JournalEntrySchema,
  journalHeaderOf,
  JournalHeaderSchema,
  JournalPhase,
  JournalReadStatus,
  parseLine,
  type Journal,
  type JournalEntry,
  type JournalRun,
} from "./apply/journal";

/** How long a call waits for another connection that holds the database */
const BUSY_TIMEOUT_MS = 1500;

/** SQLite's result codes for a file that is damaged or isn't a database */
const UNREADABLE_CODES: ReadonlySet<unknown> = new Set([11, 26]);

const SCHEMA = `
CREATE TABLE IF NOT EXISTS journal_run (
  slot    INTEGER PRIMARY KEY CHECK (slot = 1),  -- at most one run
  header  JSON NOT NULL,
  phase   TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS journal_entries (
  idx       INTEGER PRIMARY KEY,
  entry     JSON NOT NULL,
  changing  INTEGER NOT NULL DEFAULT 0,
  done      INTEGER NOT NULL DEFAULT 0,
  kept      INTEGER NOT NULL DEFAULT 0,
  undone    INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS journal_created_folders (
  idx   INTEGER NOT NULL REFERENCES journal_entries(idx),
  path  TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS journal_removed_folders (
  seq   INTEGER PRIMARY KEY,
  idx   INTEGER REFERENCES journal_entries(idx),
  path  TEXT,
  CHECK ((idx IS NULL) <> (path IS NULL))  -- named by its ADD's entry or by its path
);
`;

const runRowSchema = z.object({ header: z.string(), phase: z.enum(JournalPhase) });
const entryRowSchema = z.object({
  idx: z.number(),
  entry: z.string(),
  changing: z.number(),
  done: z.number(),
  kept: z.number(),
  undone: z.number(),
});
const createdFolderRowsSchema = z.array(z.object({ index: z.number(), path: AbsolutePathSchema }));
const removedFolderRowsSchema = z.array(
  z.union([
    z.object({ index: z.number(), path: z.null() }).transform(({ index }) => ({ index })),
    z
      .object({ index: z.null(), path: AbsolutePathSchema })
      .transform(({ path: folderPath }) => ({ path: folderPath })),
  ]),
);

function inTransaction<T>(database: DatabaseSync, work: () => T): T {
  database.exec("BEGIN IMMEDIATE");
  try {
    const result = work();
    database.exec("COMMIT");
    return result;
  } catch (err) {
    // some failures end the transaction themselves
    if (database.isTransaction) {
      database.exec("ROLLBACK");
    }
    throw err;
  }
}

function openDatabase(databaseFile: string): DatabaseSync {
  const database = new DatabaseSync(databaseFile, { timeout: BUSY_TIMEOUT_MS });
  try {
    // FULL flushes every commit to disk, which WAL alone doesn't
    database.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;");
    inTransaction(database, () => database.exec(SCHEMA));
    return database;
  } catch (err) {
    database.close();
    throw err;
  }
}

/** Runs `work` on a connection of its own. */
function withDatabase<T>(databaseFile: string, work: (database: DatabaseSync) => T): T {
  const database = openDatabase(databaseFile);
  try {
    return work(database);
  } finally {
    database.close();
  }
}

async function isThere(filePath: string): Promise<boolean> {
  try {
    await fs.stat(filePath);
    return true;
  } catch (err) {
    if (getErrorCode(err) === "ENOENT") {
      return false;
    }
    throw err;
  }
}

/** The entries with their progress; undefined when one is malformed or missing. */
function readEntries(
  database: DatabaseSync,
): Pick<Journal, "entries" | "changing" | "done" | "kept" | "undone"> | undefined {
  const entries: JournalEntry[] = [];
  const changing = new Set<number>();
  const done = new Set<number>();
  const kept = new Set<number>();
  const undone = new Set<number>();
  for (const row of database.prepare("SELECT * FROM journal_entries ORDER BY idx").iterate()) {
    const parsed = entryRowSchema.safeParse(row);
    const entry = parsed.success ? parseLine(JournalEntrySchema, parsed.data.entry) : undefined;
    if (!parsed.success || entry === undefined || parsed.data.idx !== entries.length) {
      return undefined;
    }
    const { idx } = parsed.data;
    entries.push(entry);
    for (const [marked, indexes] of [
      [parsed.data.changing, changing],
      [parsed.data.done, done],
      [parsed.data.kept, kept],
      [parsed.data.undone, undone],
    ] as const) {
      if (marked !== 0) {
        indexes.add(idx);
      }
    }
  }
  return { entries, changing, done, kept, undone };
}

/** The journal the tables hold: "none" without a run, undefined when it is malformed. */
function readTables(database: DatabaseSync): Journal | "none" | undefined {
  const row = database.prepare("SELECT header, phase FROM journal_run").get();
  if (row === undefined) {
    return "none";
  }
  const run = runRowSchema.safeParse(row);
  const header = run.success ? parseLine(JournalHeaderSchema, run.data.header) : undefined;
  const progress = readEntries(database);
  const createdFolders = createdFolderRowsSchema.safeParse(
    database
      .prepare('SELECT idx AS "index", path FROM journal_created_folders ORDER BY rowid')
      .all(),
  );
  const removedFolders = removedFolderRowsSchema.safeParse(
    database.prepare('SELECT idx AS "index", path FROM journal_removed_folders ORDER BY seq').all(),
  );
  if (
    !run.success ||
    header === undefined ||
    progress === undefined ||
    progress.entries.length !== header.count ||
    !createdFolders.success ||
    !removedFolders.success
  ) {
    return undefined;
  }
  return {
    runId: header.runId,
    ...headerDetailsOf(header),
    ...progress,
    phase: run.data.phase,
    createdFolders: createdFolders.data,
    removedFolders: removedFolders.data,
  };
}

/** A change to the journal that waits to be committed. */
interface PendingWrite {
  sql: string;
  params: (string | number | null)[];
  resolve: () => void;
  reject: (cause: unknown) => void;
}

/**
 * Apply's journal in a SQLite database of its own, the counterpart of `journalStorageAt`. SQLite
 * blocks the thread while it flushes a commit, so the changes of one turn of the event loop share
 * one: they are all recorded or all fail.
 */
export function sqlJournalStorageAt(databaseFile: string): JournalRun {
  /** open from a run's first change until it closes */
  let writing: DatabaseSync | undefined;
  let pending: PendingWrite[] = [];

  const commitPending = () => {
    const writes = pending;
    pending = [];
    if (writes.length === 0) {
      return;
    }
    try {
      const database = (writing ??= openDatabase(databaseFile));
      inTransaction(database, () => {
        for (const { sql, params } of writes) {
          if (database.prepare(sql).run(...params).changes === 0) {
            throw new Error("the journal doesn't hold what the run recorded progress of");
          }
        }
      });
    } catch (err) {
      writes.forEach(({ reject }) => reject(err));
      return;
    }
    writes.forEach(({ resolve }) => resolve());
  };

  const write = (sql: string, ...params: PendingWrite["params"]) =>
    new Promise<void>((resolve, reject) => {
      pending.push({ sql, params, resolve, reject });
      if (pending.length === 1) {
        setImmediate(commitPending);
      }
    });

  const close = async () => {
    commitPending();
    const database = writing;
    writing = undefined;
    database?.close();
  };

  return {
    read: async () => {
      if (!(await isThere(databaseFile))) {
        return { status: JournalReadStatus.None };
      }
      let journal: ReturnType<typeof readTables>;
      try {
        journal = withDatabase(databaseFile, (database) =>
          inTransaction(database, () => readTables(database)),
        );
      } catch (err) {
        if (err instanceof Error && "errcode" in err && UNREADABLE_CODES.has(err.errcode)) {
          return { status: JournalReadStatus.Invalid };
        }
        throw err;
      }
      if (journal === "none") {
        return { status: JournalReadStatus.None };
      }
      return journal === undefined
        ? { status: JournalReadStatus.Invalid }
        : { status: JournalReadStatus.Found, journal };
    },
    start: async (entries, runId, details) => {
      await fs.mkdir(path.dirname(databaseFile), { recursive: true });
      return withDatabase(databaseFile, (database) =>
        inTransaction(database, () => {
          const { changes } = database
            .prepare(
              "INSERT INTO journal_run (slot, header, phase) VALUES (1, ?, ?) ON CONFLICT DO NOTHING",
            )
            .run(JSON.stringify(journalHeaderOf(entries, runId, details)), JournalPhase.Applying);
          if (changes === 0) {
            return false;
          }
          const insertEntry = database.prepare(
            "INSERT INTO journal_entries (idx, entry) VALUES (?, ?)",
          );
          entries.forEach((entry, index) => insertEntry.run(index, JSON.stringify(entry)));
          return true;
        }),
      );
    },
    // a commit is never torn, so there is nothing to remove
    resume: () => Promise.resolve(),
    markChanging: (index) => write("UPDATE journal_entries SET changing = 1 WHERE idx = ?", index),
    markDone: (index, kept) =>
      write(
        "UPDATE journal_entries SET done = 1, kept = max(kept, ?) WHERE idx = ?",
        kept === true ? 1 : 0,
        index,
      ),
    recordFolder: (index, folderPath) =>
      write("INSERT INTO journal_created_folders (idx, path) VALUES (?, ?)", index, folderPath),
    recordRemovedFolder: (folder) =>
      write(
        "INSERT INTO journal_removed_folders (idx, path) VALUES (?, ?)",
        "index" in folder ? folder.index : null,
        "path" in folder ? folder.path : null,
      ),
    startRollback: () => write("UPDATE journal_run SET phase = ?", JournalPhase.RollingBack),
    markUndone: (index) => write("UPDATE journal_entries SET undone = 1 WHERE idx = ?", index),
    close,
    finish: async () => {
      await close();
      if (!(await isThere(databaseFile))) {
        return;
      }
      withDatabase(databaseFile, (database) =>
        inTransaction(database, () =>
          database.exec(`
            DELETE FROM journal_created_folders;
            DELETE FROM journal_removed_folders;
            DELETE FROM journal_entries;
            DELETE FROM journal_run;
          `),
        ),
      );
    },
  };
}

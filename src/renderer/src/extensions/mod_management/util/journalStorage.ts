import * as fs from "node:fs/promises";
import * as path from "node:path";

import { getErrorCode, getErrorMessageOrDefault } from "@vortex/shared";

import { log } from "../../../logging";
import { withFileRetry } from "../../../util/fileRetry";
import {
  decodeJournal,
  encodeJournal,
  encodeProgress,
  JournalPhase,
  LineType,
  type JournalRun,
  type ProgressLine,
} from "./apply/journal";

/** About 1.5 s while a scanner or indexer holds the journal, which a run can wait for */
const ATTEMPTS_WHILE_HELD = 16;

/** The file's contents, or undefined when there is no file. */
async function readIfThere(filePath: string): Promise<Uint8Array | undefined> {
  try {
    return await fs.readFile(filePath);
  } catch (err) {
    if (getErrorCode(err) === "ENOENT") {
      return undefined;
    }
    throw err;
  }
}

/** Writes the journal atomically unless there is one already; resolves false when there is. */
async function createFile(journalFile: string, contents: Uint8Array): Promise<boolean> {
  await fs.mkdir(path.dirname(journalFile), { recursive: true });
  // unique, so overlapping creates can't write over each other's temporary file
  const candidate = `${journalFile}.${crypto.randomUUID()}.tmp`;
  await fs.writeFile(candidate, contents, { flag: "wx", flush: true });
  try {
    await fs.link(candidate, journalFile);
    return true;
  } catch (err) {
    if (getErrorCode(err) === "EEXIST") {
      return false;
    }
    throw err;
  } finally {
    // the journal is settled either way, and nothing reads a leftover temporary file
    await fs.rm(candidate, { force: true }).catch((err: unknown) =>
      log("warn", "couldn't remove a temporary journal file", {
        candidate,
        error: getErrorMessageOrDefault(err),
      }),
    );
  }
}

/** Replaces the journal atomically. */
async function replaceFile(journalFile: string, contents: Uint8Array): Promise<void> {
  const temporaryFile = `${journalFile}.tmp`;
  await fs.writeFile(temporaryFile, contents, { flush: true });
  await withFileRetry(() => fs.rename(temporaryFile, journalFile), ATTEMPTS_WHILE_HELD);
}

/**
 * Apply's journal on disk, through node:fs: FileSystem's write streams can't append, and a kill can
 * lose what they report as written.
 */
export function journalStorageAt(journalFile: string): JournalRun {
  // the promise, so overlapping appends share one handle
  let appending: Promise<fs.FileHandle> | undefined;

  const append = async (line: ProgressLine) => {
    appending ??= withFileRetry(() => fs.open(journalFile, "a"), ATTEMPTS_WHILE_HELD);
    const handle = await appending;
    await handle.appendFile(encodeProgress(line));
    await handle.sync();
  };

  const close = async () => {
    const handle = appending;
    appending = undefined;
    await (await handle)?.close();
  };

  return {
    read: async () => decodeJournal(await readIfThere(journalFile)),
    start: (entries, runId, details) =>
      createFile(journalFile, encodeJournal(entries, runId, details)),
    resume: async ({ withoutTornLine }) => {
      if (withoutTornLine !== undefined) {
        // Windows refuses to replace a file that is open
        await close();
        await replaceFile(journalFile, withoutTornLine);
      }
    },
    markChanging: (index) => append({ type: LineType.Changing, index }),
    markDone: (index, kept) =>
      append(kept === true ? { type: LineType.Done, index, kept } : { type: LineType.Done, index }),
    recordFolder: (index, folderPath) => append({ type: LineType.Folder, index, path: folderPath }),
    recordRemovedFolder: (folder) => append({ type: LineType.RemovedFolder, ...folder }),
    startRollback: () => append({ type: LineType.Phase, phase: JournalPhase.RollingBack }),
    markUndone: (index) => append({ type: LineType.Undone, index }),
    close,
    finish: async () => {
      await close();
      await withFileRetry(() => fs.rm(journalFile, { force: true }), ATTEMPTS_WHILE_HELD);
    },
  };
}

/** Apply's journal on disk, copied to `copyFile` before it is removed, for a tool to read. */
export function journalStorageKeeping(journalFile: string, copyFile: string): JournalRun {
  const journal = journalStorageAt(journalFile);
  return {
    ...journal,
    finish: async () => {
      await journal.close();
      try {
        await fs.mkdir(path.dirname(copyFile), { recursive: true });
        await withFileRetry(() => fs.copyFile(journalFile, copyFile), ATTEMPTS_WHILE_HELD);
      } catch (err) {
        // the copy is a tool's aid; the run's journal ends either way
        if (getErrorCode(err) !== "ENOENT") {
          log("warn", "couldn't keep a copy of the journal", {
            copyFile,
            error: getErrorMessageOrDefault(err),
          });
        }
      }
      await journal.finish();
    },
  };
}

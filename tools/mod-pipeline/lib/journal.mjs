/** Reading the journals of Apply runs. */

import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import * as path from "node:path";

/** This tool's Apply runs' journals, oldest first, then any a run left in place. */
export async function keptJournals({ journalsFolder, journalFile }) {
  const names = await readdir(journalsFolder).catch(() => []);
  return [
    ...names.toSorted().map((name) => path.join(journalsFolder, name)),
    ...(existsSync(journalFile) ? [journalFile] : []),
  ];
}

/** A step's state from its journal lines, the last of which counts. */
const STEP_STATES = { changing: "started", done: "done", undone: "undone" };

/** A journal line as JSON, or undefined for a torn line. */
const parse = (line) => {
  try {
    return JSON.parse(line);
  } catch {
    return undefined;
  }
};

/** A journal as a tool shows it: how its run ended, and each operation's progress and notes. */
export async function describeJournal({ gamePath, journalFile }, file) {
  /** A path below the game folder, or as it is when it is outside it. */
  const belowGame = (filePath) => {
    const relative = path.relative(gamePath, filePath);
    return relative.startsWith("..") ? filePath : relative;
  };
  // as Apply reads it: a header, its count of entries, then progress, whose last line may be torn
  const lines = (await readFile(file, "utf8")).split("\n").slice(0, -1);
  const header = parse(lines[0] ?? "");
  const entries = header?.type === "header" ? lines.slice(1, 1 + header.count).map(parse) : [];
  if (entries.length !== header?.count || entries.some((entry) => entry?.operation === undefined)) {
    throw new Error(`${file} is not a readable Apply journal`);
  }
  const operations = entries.map(({ operation }, index) => ({
    index,
    kind: operation.kind,
    destination: belowGame(operation.file?.destinationPath ?? operation.destinationPath),
    state: "not run",
    notes: [],
  }));
  let rolledBack = false;
  // the emptied tagged folders the run removed after its steps
  const removedFolders = [];
  for (const line of lines
    .slice(1 + operations.length)
    .map(parse)
    .filter(Boolean)) {
    const step = operations[line.index];
    if (line.type === "phase") {
      rolledBack = line.phase === "rolling-back";
    } else if (line.type === "removed-folder" && line.path !== undefined) {
      removedFolders.push(belowGame(line.path));
    } else if (step === undefined) {
      continue;
    } else if (line.type === "folder") {
      step.notes.push(`made ${belowGame(line.path)}`);
    } else if (line.type === "removed-folder") {
      step.notes.push("removed an empty folder there");
    } else {
      step.state = STEP_STATES[line.type] ?? step.state;
      if (line.kept === true) {
        step.notes.push("set its file aside");
      }
    }
  }
  // a kept copy is of a run that ended; the journal left in place is of one that didn't
  const ended = file !== journalFile;
  return {
    file,
    runId: header.runId,
    outcome: ended
      ? rolledBack
        ? "rolled back"
        : "applied"
      : rolledBack
        ? "rollback stopped"
        : "unfinished",
    operations,
    removedFolders,
  };
}

/** How many steps a journal holds and how many it marks done. */
export async function journalProgress(context, file) {
  const { operations } = await describeJournal(context, file);
  return {
    count: operations.length,
    done: operations.filter(({ state }) => state === "done").length,
  };
}

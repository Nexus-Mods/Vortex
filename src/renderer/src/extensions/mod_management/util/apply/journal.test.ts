import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  DestinationState,
  FileSourceKind,
  HashType,
  NexusFileId,
  OperationKind,
  type FileSource,
} from "@nexusmods/mod-pipeline";
import { VortexDeploymentMethodId } from "@vortex/shared";
import { afterEach, beforeEach, describe, expect, test } from "vitest";

import { makeGeneratedFileSource } from "../../../../test-utils/lockfileBuilders";
import { journalStorageAt } from "../journalStorage";
import {
  JournalPhase,
  JournalReadStatus,
  type JournalEntry,
  type JournalHeaderDetails,
  type JournalRun,
} from "./journal";

const RUN_ID = "fixture-run";

let root: string;
let workDir: string;
let journalFile: string;
let journal: JournalRun;

beforeEach(async () => {
  root = await fs.mkdtemp(join(tmpdir(), "journal-"));
  workDir = join(root, "work");
  journalFile = join(workDir, "journal.ndjson");
  journal = journalStorageAt(journalFile);
});

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

function makeFileSource(name: string): FileSource {
  return {
    source: FileSourceKind.Nexus,
    nexusFileId: NexusFileId("7318624307791"),
    fileHash: `${name}-hash`,
    hashType: HashType.Md5,
    destinationPath: `/fixture-root/game/${name}`,
  };
}

const makeEntries = (): JournalEntry[] => [
  {
    operation: {
      kind: OperationKind.Backup,
      destinationPath: "/fixture-root/game/plugin.dll",
      reason: DestinationState.NewOverOther,
    },
  },
  {
    operation: {
      kind: OperationKind.Add,
      file: makeFileSource("plugin.dll"),
      reason: DestinationState.NewOverOther,
    },
    stagedPath: "/fixture-root/staging/mod/plugin.dll",
  },
  {
    operation: {
      kind: OperationKind.Restore,
      destinationPath: "/fixture-root/game/old.dll",
      reason: DestinationState.Removed,
    },
  },
];

/** Starts a run in a journal that has none. */
async function startJournal(
  entries = makeEntries(),
  runId = RUN_ID,
  headerDetails?: JournalHeaderDetails,
) {
  if (!(await journal.start(entries, runId, headerDetails))) {
    throw new Error("a journal was already there");
  }
}

/** The journal as read back, which must be there. */
async function foundRead(from = journal) {
  const read = await from.read();
  if (read.status !== JournalReadStatus.Found) {
    throw new Error(`no journal: ${read.status}`);
  }
  return read;
}

const foundJournal = async () => (await foundRead()).journal;

describe("JournalRun.read", () => {
  test("finds nothing when no journal was written", async () => {
    expect(await journal.read()).toEqual({ status: JournalReadStatus.None });
  });

  test("reads back the entries of a new journal, with nothing done", async () => {
    const entries = makeEntries();

    await startJournal(entries);
    await journal.close();

    expect(await foundJournal()).toEqual({
      runId: RUN_ID,
      entries,
      phase: JournalPhase.Applying,
      changing: new Set(),
      done: new Set(),
      kept: new Set(),
      undone: new Set(),
      createdFolders: [],
      removedFolders: [],
    });
  });

  test("reads back the manifest update its run started with", async () => {
    const manifestSaveDetails = {
      deploymentMethod: VortexDeploymentMethodId("hardlink_activator"),
      clearedDestinations: ["/fixture-root/game/gone.esp"],
    };

    await startJournal(makeEntries(), RUN_ID, { manifestSaveDetails });
    await journal.close();

    expect((await foundJournal()).manifestSaveDetails).toEqual(manifestSaveDetails);
  });

  test("reads back the generated files its run records", async () => {
    const generatedFiles = [makeGeneratedFileSource()];

    await startJournal(makeEntries(), RUN_ID, { generatedFiles });
    await journal.close();

    expect((await foundJournal()).generatedFiles).toEqual(generatedFiles);
  });

  test("reads back what a run recorded, without it being closed", async () => {
    await startJournal();

    await journal.markDone(0);
    await journal.markChanging(1);
    await journal.recordFolder(1, "/fixture-root/game/sub");
    await journal.recordRemovedFolder({ index: 1 });
    await journal.markDone(1);
    await journal.markChanging(2);
    await journal.markDone(2, true);
    await journal.recordRemovedFolder({ path: "/fixture-root/game/emptied" });

    expect(await foundJournal()).toMatchObject({
      phase: JournalPhase.Applying,
      changing: new Set([1, 2]),
      done: new Set([0, 1, 2]),
      kept: new Set([2]),
      createdFolders: [{ index: 1, path: "/fixture-root/game/sub" }],
      removedFolders: [{ index: 1 }, { path: "/fixture-root/game/emptied" }],
    });
    await journal.close();
  });

  test("reads back a rollback's progress", async () => {
    await startJournal();
    await journal.markDone(0);
    await journal.markDone(1);

    await journal.startRollback();
    await journal.markUndone(1);
    await journal.close();

    expect(await foundJournal()).toMatchObject({
      phase: JournalPhase.RollingBack,
      done: new Set([0, 1]),
      undone: new Set([1]),
    });
  });

  test("ignores a torn last line and leaves it in the file", async () => {
    await startJournal();
    await journal.markDone(0);
    await journal.close();
    await fs.appendFile(journalFile, '{"type":"done","ind');
    const before = await fs.readFile(journalFile, "utf8");

    expect((await foundJournal()).done).toEqual(new Set([0]));
    expect(await fs.readFile(journalFile, "utf8")).toBe(before);
  });

  const header = JSON.stringify({ type: "header", version: 3, runId: "run", count: 0 });

  test.each([
    ["is empty", ""],
    ["is not JSON", "{ not json\n"],
    [
      "was written by an earlier version",
      `${JSON.stringify({ type: "header", version: 1, runId: "run", count: 0 })}\n`,
    ],
    [
      "has an unknown version",
      `${JSON.stringify({ type: "header", version: 4, runId: "run", count: 0 })}\n`,
    ],
    [
      "has fewer entries than its header says",
      `${JSON.stringify({ type: "header", version: 3, runId: "run", count: 1 })}\n`,
    ],
    [
      "has a relative path",
      [
        JSON.stringify({ type: "header", version: 3, runId: "run", count: 1 }),
        JSON.stringify({
          operation: {
            kind: OperationKind.Restore,
            destinationPath: "game/a",
            reason: DestinationState.Removed,
          },
        }),
        "",
      ].join("\n"),
    ],
    [
      "marks an entry it doesn't have",
      [header, JSON.stringify({ type: "done", index: 0 }), ""].join("\n"),
    ],
    [
      "is corrupt before its last line",
      [
        header,
        "{ not json",
        JSON.stringify({ type: "phase", phase: JournalPhase.RollingBack }),
        "",
      ].join("\n"),
    ],
  ])("refuses a journal that %s, and keeps it", async (_name, contents) => {
    await fs.mkdir(workDir);
    await fs.writeFile(journalFile, contents);

    expect(await journal.read()).toEqual({ status: JournalReadStatus.Invalid });
    expect(await fs.readFile(journalFile, "utf8")).toBe(contents);
  });

  test("reads a journal the size of a large setup", { timeout: 60_000 }, async () => {
    const count = 223_000;
    const entries = Array.from(
      { length: count },
      (_, index): JournalEntry => ({
        operation: {
          kind: OperationKind.Add,
          file: makeFileSource(`textures/file_${index}.dds`),
          reason: DestinationState.NewFile,
        },
        stagedPath: `/fixture-root/staging/mod/textures/file_${index}.dds`,
      }),
    );

    await startJournal(entries);
    await journal.close();
    await fs.appendFile(
      journalFile,
      entries.map((_, index) => `${JSON.stringify({ type: "done", index })}\n`).join(""),
    );

    const { entries: readEntries, done } = await foundJournal();
    expect(readEntries).toHaveLength(count);
    expect(done.size).toBe(count);
  });
});

describe("JournalRun.start", () => {
  test("refuses to replace a journal in progress", async () => {
    await startJournal();
    await journal.close();

    expect(await journal.start([], "second-run")).toBe(false);

    expect((await foundJournal()).runId).toBe(RUN_ID);
  });

  test("lets only one of two overlapping runs start", async () => {
    const [firstStarted, secondStarted] = await Promise.all([
      journal.start(makeEntries(), "first-run"),
      journalStorageAt(journalFile).start(makeEntries(), "second-run"),
    ]);

    expect(firstStarted).not.toBe(secondStarted);
    expect((await foundJournal()).runId).toBe(firstStarted ? "first-run" : "second-run");
  });
});

describe("JournalRun.resume", () => {
  test("continues a journal whose run never closed it", async () => {
    await startJournal();
    await journal.markDone(0);

    const resumed = journalStorageAt(journalFile);
    await resumed.resume(await foundRead(resumed));
    await resumed.markDone(1);
    await resumed.close();
    await journal.close();

    expect(await foundJournal()).toMatchObject({ runId: RUN_ID, done: new Set([0, 1]) });
  });

  test("removes a torn last line before appending", async () => {
    await startJournal();
    await journal.markDone(0);
    await journal.close();
    await fs.appendFile(journalFile, '{"type":"done","ind');

    await journal.resume(await foundRead());
    await journal.markDone(1);
    await journal.close();

    expect((await foundJournal()).done).toEqual(new Set([0, 1]));
  });
});

describe("JournalRun.finish", () => {
  test("ends the run, leaving no journal", async () => {
    await startJournal();
    await journal.markDone(0);

    await journal.finish();

    expect(await fs.readdir(workDir)).toEqual([]);
    expect(await journal.read()).toEqual({ status: JournalReadStatus.None });
  });

  test("lets another run start in the same journal", async () => {
    await startJournal();
    await journal.markDone(0);
    await journal.finish();

    await startJournal(makeEntries(), "second-run");
    await journal.markDone(1);
    await journal.close();

    expect(await foundJournal()).toMatchObject({ runId: "second-run", done: new Set([1]) });
  });
});

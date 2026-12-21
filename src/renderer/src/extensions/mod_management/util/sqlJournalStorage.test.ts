import * as fs from "node:fs/promises";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";

import { VortexDeploymentMethodId } from "@vortex/shared";
import { InMemoryFSBuilder, QualifiedPath } from "@vortex/shared/filesystem";
import { beforeEach, describe, expect, it, onTestFinished } from "vitest";

import { makeGeneratedFileSource, makeNexusFileSource } from "@/test-utils/lockfileBuilders";
import { makeAddOperation, makeRestoreOperation } from "@/test-utils/operationBuilders";
import { makeTempDir } from "@/test-utils/tempDir";

import { apply, ApplyStatus, resumeApply } from "./apply/apply";
import { JournalPhase, JournalReadStatus, type JournalRun } from "./apply/journal";
import { heldAtFinish } from "./apply/mockJournalRun";
import { sqlJournalStorageAt } from "./sqlJournalStorage";

const RUN_ID = "fixture-run";
const ENTRIES = ["a.dll", "b.dll", "c.dll"].map((name) => ({
  operation: makeRestoreOperation({ destinationPath: `/game/${name}` }),
  backupPath: `/game/${name}.backup`,
}));

describe("sqlJournalStorageAt", () => {
  let databaseFile: string;
  let journal: JournalRun;

  beforeEach(async () => {
    databaseFile = path.join(await makeTempDir("sql-journal-"), "work", "journal.db");
    const created = sqlJournalStorageAt(databaseFile);
    journal = created;
    onTestFinished(() => created.close());
  });

  /** Changes the database as nothing in Vortex does. */
  const tamper = (sql: string) => {
    const database = new DatabaseSync(databaseFile, { enableForeignKeyConstraints: false });
    database.exec(sql);
    database.close();
  };

  it("finds nothing, and makes no file, when no run was started", async () => {
    expect(await journal.read()).toEqual({ status: JournalReadStatus.None });
    await journal.finish();

    await expect(fs.stat(databaseFile)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("reads back a new run with its details and nothing done", async () => {
    const details = {
      manifestSaveDetails: {
        deploymentMethod: VortexDeploymentMethodId("hardlink_activator"),
        clearedDestinations: ["/game/gone.esp"],
      },
      generatedFiles: [makeGeneratedFileSource()],
    };

    expect(await journal.start(ENTRIES, RUN_ID, details)).toBe(true);

    expect(await journal.read()).toEqual({
      status: JournalReadStatus.Found,
      journal: {
        ...details,
        runId: RUN_ID,
        entries: ENTRIES,
        phase: JournalPhase.Applying,
        changing: new Set(),
        done: new Set(),
        kept: new Set(),
        undone: new Set(),
        createdFolders: [],
        removedFolders: [],
      },
    });
  });

  it("reads back what a run recorded, without it being closed", async () => {
    await journal.start(ENTRIES, RUN_ID);

    await journal.markChanging(1);
    await journal.recordFolder(1, "/game/sub/deep");
    await journal.recordFolder(1, "/game/sub");
    await journal.recordRemovedFolder({ path: "/game/emptied" });
    await journal.recordRemovedFolder({ index: 1 });
    await journal.markDone(0);
    await journal.markDone(1, true);
    await journal.startRollback();
    await journal.markUndone(1);

    expect(await sqlJournalStorageAt(databaseFile).read()).toMatchObject({
      status: JournalReadStatus.Found,
      journal: {
        phase: JournalPhase.RollingBack,
        changing: new Set([1]),
        done: new Set([0, 1]),
        kept: new Set([1]),
        undone: new Set([1]),
        createdFolders: [
          { index: 1, path: "/game/sub/deep" },
          { index: 1, path: "/game/sub" },
        ],
        removedFolders: [{ path: "/game/emptied" }, { index: 1 }],
      },
    });
  });

  it("records overlapping marks", async () => {
    await journal.start(ENTRIES, RUN_ID);

    await Promise.all(ENTRIES.map((_, index) => journal.markDone(index)));

    expect(await journal.read()).toMatchObject({ journal: { done: new Set([0, 1, 2]) } });
  });

  it("records a mark still waiting when it closes", async () => {
    await journal.start(ENTRIES, RUN_ID);

    const marking = journal.markDone(0);
    await journal.close();
    await marking;

    expect(await journal.read()).toMatchObject({ journal: { done: new Set([0]) } });
  });

  it("lets only one of two overlapping runs start", async () => {
    const [firstStarted, secondStarted] = await Promise.all([
      journal.start(ENTRIES, "first-run"),
      sqlJournalStorageAt(databaseFile).start(ENTRIES, "second-run"),
    ]);

    expect(firstStarted).not.toBe(secondStarted);
    expect(await journal.read()).toMatchObject({
      journal: { runId: firstStarted ? "first-run" : "second-run", entries: ENTRIES },
    });
  });

  it("holds no journal once finished, and takes another run", async () => {
    await journal.start(ENTRIES, RUN_ID);
    await journal.recordFolder(0, "/game/sub");
    await journal.recordRemovedFolder({ index: 0 });

    await journal.finish();

    expect(await journal.read()).toEqual({ status: JournalReadStatus.None });
    expect(await journal.start([], "second-run")).toBe(true);
    expect(await journal.read()).toMatchObject({
      journal: { runId: "second-run", entries: [], createdFolders: [], removedFolders: [] },
    });
  });

  it("fails to record progress of an entry the run doesn't have", async () => {
    await journal.start(ENTRIES, RUN_ID);

    await expect(journal.markDone(3)).rejects.toThrow("doesn't hold");
    await expect(journal.recordFolder(3, "/game/sub")).rejects.toThrow("FOREIGN KEY");
  });

  it.each([
    ["has an unknown version", `UPDATE journal_run SET header = json_set(header, '$.version', 99)`],
    ["has an unknown phase", "UPDATE journal_run SET phase = 'paused'"],
    ["lacks its last entry", "DELETE FROM journal_entries WHERE idx = 2"],
    ["lacks an entry before its last", "DELETE FROM journal_entries WHERE idx = 1"],
    ["holds an entry that isn't JSON", "UPDATE journal_entries SET entry = '{' WHERE idx = 0"],
    ["has a relative path", "INSERT INTO journal_created_folders VALUES (0, 'game/sub')"],
  ])("refuses a journal that %s, and keeps it", async (_name, sql) => {
    await journal.start(ENTRIES, RUN_ID);
    tamper(sql);

    expect(await journal.read()).toEqual({ status: JournalReadStatus.Invalid });
    expect(await journal.start([], "second-run")).toBe(false);
  });

  it("refuses a file that isn't a database, and keeps it", async () => {
    const contents = "not a database".repeat(100);
    await fs.mkdir(path.dirname(databaseFile));
    await fs.writeFile(databaseFile, contents);

    expect(await journal.read()).toEqual({ status: JournalReadStatus.Invalid });
    expect(await fs.readFile(databaseFile, "utf8")).toBe(contents);
  });

  it("carries a run of Apply that couldn't end to a resume that ends it", async () => {
    const disk = new InMemoryFSBuilder()
      .dir(QualifiedPath.fromNative("/game"))
      .file(QualifiedPath.fromNative("/staging/a.dll"), { type: "text", data: "a" })
      .build();
    const options = { fs: disk, hashOf: () => Promise.resolve("unstaged-content") };
    const file = makeNexusFileSource({ fileHash: "a", destinationPath: "/game/sub/a.dll" });

    const result = await apply([makeAddOperation({ file })], {
      ...options,
      journal: heldAtFinish(journal),
      stagedFiles: { pathOf: () => "/staging/a.dll" },
      backupPathOf: (destinationPath) => `${destinationPath}.backup`,
      keptPathOf: (destinationPath) => `${destinationPath}.kept`,
    });

    expect(result.status).toBe(ApplyStatus.Unfinished);
    expect(await journal.read()).toMatchObject({
      journal: { done: new Set([0]), createdFolders: [{ index: 0, path: "/game/sub" }] },
    });
    const resumed = await resumeApply({ ...options, journal: sqlJournalStorageAt(databaseFile) });
    expect(resumed.status).toBe(ApplyStatus.Applied);
    expect(await journal.read()).toEqual({ status: JournalReadStatus.None });
  });

  it("starts and reads a journal the size of a large setup", { timeout: 60_000 }, async () => {
    const entries = Array.from({ length: 223_000 }, () => ENTRIES[0]);

    await journal.start(entries, RUN_ID);

    const read = await journal.read();
    expect(read.status === JournalReadStatus.Found && read.journal.entries.length).toBe(223_000);
  });
});

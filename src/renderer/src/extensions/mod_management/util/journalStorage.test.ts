import * as fs from "node:fs/promises";
import * as path from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";

import { JournalReadStatus, type JournalRun } from "./apply/journal";

// the real disk, with rm, open and copyFile able to fail in a way no file handle can cause on Windows
vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof fs>();
  const rm = vi.fn(actual.rm);
  const open = vi.fn(actual.open);
  const copyFile = vi.fn(actual.copyFile);
  return { ...actual, default: { ...actual, rm, open, copyFile }, rm, open, copyFile };
});

import { makeNodeFileError } from "@/test-utils/builders";
import { makeRestoreOperation } from "@/test-utils/operationBuilders";
import { makeTempDir } from "@/test-utils/tempDir";
import { delayed } from "@/util/util";

import { journalStorageAt, journalStorageKeeping } from "./journalStorage";

const RUN_ID = "fixture-run";
const TORN_LINE = '{"type":"done","ind';
const ENTRIES = [
  { operation: makeRestoreOperation({ destinationPath: "/game/a.dll" }) },
  { operation: makeRestoreOperation({ destinationPath: "/game/b.dll" }) },
];
const busy = () => makeNodeFileError();

/** Continues the run the journal holds. */
async function resume(journal: JournalRun) {
  const read = await journal.read();
  if (read.status !== JournalReadStatus.Found) {
    throw new Error(`no journal: ${read.status}`);
  }
  await journal.resume(read);
}

/** What reading the journal of a run with these entries done gives. */
const foundWithDone = (...done: number[]) => ({
  status: JournalReadStatus.Found,
  journal: { runId: RUN_ID, done: new Set(done) },
});

describe("journalStorageAt", () => {
  let journalFile: string;
  let journal: JournalRun;

  beforeEach(async () => {
    journalFile = path.join(await makeTempDir("journal-storage-"), "work", "journal.ndjson");
    journal = journalStorageAt(journalFile);
  });

  it("starts a run when its temporary file can't be cleaned up", async () => {
    vi.mocked(fs.rm).mockRejectedValueOnce(busy());

    expect(await journal.start(ENTRIES, RUN_ID)).toBe(true);

    expect(await journal.read()).toMatchObject(foundWithDone());
  });

  it("removes the journal once another process lets go of it", async () => {
    await journal.start(ENTRIES, RUN_ID);
    vi.mocked(fs.rm).mockRejectedValueOnce(busy());

    await journal.finish();

    expect(await journal.read()).toEqual({ status: JournalReadStatus.None });
  });

  it("records progress once another process lets go of the journal", async () => {
    await journal.start(ENTRIES, RUN_ID);
    vi.mocked(fs.open).mockRejectedValueOnce(busy());

    await journal.markDone(0);
    await journal.close();

    expect(await journal.read()).toMatchObject(foundWithDone(0));
  });

  it("leaves only the journal after two overlapping starts", async () => {
    await Promise.all(
      ["first-run", "second-run"].map((runId) =>
        journalStorageAt(journalFile).start(ENTRIES, runId),
      ),
    );

    expect(await fs.readdir(path.dirname(journalFile))).toEqual([path.basename(journalFile)]);
  });

  it("keeps one handle through overlapping marks", async () => {
    await journal.start(ENTRIES, RUN_ID);
    vi.mocked(fs.open).mockClear();

    await Promise.all([journal.markDone(0), journal.markDone(1)]);
    await journal.close();

    expect(fs.open).toHaveBeenCalledOnce();
    expect(await journal.read()).toMatchObject(foundWithDone(0, 1));
  });

  it("removes a torn last line from a journal it is appending to", async () => {
    await journal.start(ENTRIES, RUN_ID);
    await journal.markDone(0);
    await fs.appendFile(journalFile, TORN_LINE);

    await resume(journal);
    await journal.markDone(1);
    await journal.close();

    expect(await journal.read()).toMatchObject(foundWithDone(0, 1));
  });

  it("removes a torn last line once another process lets go of the journal", async () => {
    await journal.start(ENTRIES, RUN_ID);
    await fs.appendFile(journalFile, TORN_LINE);
    const scanner = await fs.open(journalFile, "r");
    const released = delayed(150).then(() => scanner.close());

    await resume(journal);
    await released;

    expect(await fs.readFile(journalFile, "utf8")).not.toContain(TORN_LINE);
    expect(await journal.read()).toMatchObject(foundWithDone());
  });

  it("ignores a temporary file a kill left behind", async () => {
    await fs.mkdir(path.dirname(journalFile));
    await fs.writeFile(`${journalFile}.tmp`, "part of a jour");

    expect(await journal.read()).toEqual({ status: JournalReadStatus.None });

    await journal.start(ENTRIES, RUN_ID);
    await fs.appendFile(journalFile, TORN_LINE);
    await resume(journal);

    expect(await journal.read()).toMatchObject(foundWithDone());
  });

  it("finishes without a journal", async () => {
    await expect(journal.finish()).resolves.toBeUndefined();
  });
});

describe("journalStorageKeeping", () => {
  let journalFile: string;
  let copyFile: string;
  let journal: JournalRun;

  beforeEach(async () => {
    const workFolder = path.join(await makeTempDir("journal-storage-"), "work");
    journalFile = path.join(workFolder, "journal.ndjson");
    copyFile = path.join(workFolder, "journals", "last.ndjson");
    journal = journalStorageKeeping(journalFile, copyFile);
  });

  it("keeps a copy of the journal it removes", async () => {
    await journal.start(ENTRIES, RUN_ID);
    await journal.markDone(0);
    const contents = await fs.readFile(journalFile, "utf8");

    await journal.finish();

    expect(await fs.readFile(copyFile, "utf8")).toBe(contents);
    expect(await journal.read()).toEqual({ status: JournalReadStatus.None });
  });

  it("keeps a copy of the journal once another process lets go of it", async () => {
    await journal.start(ENTRIES, RUN_ID);
    const contents = await fs.readFile(journalFile, "utf8");
    vi.mocked(fs.copyFile).mockRejectedValueOnce(busy());

    await journal.finish();

    expect(await fs.readFile(copyFile, "utf8")).toBe(contents);
  });

  it("removes nothing and keeps no copy when there is no journal", async () => {
    await journal.finish();

    await expect(fs.stat(copyFile)).rejects.toMatchObject({ code: "ENOENT" });
  });
});

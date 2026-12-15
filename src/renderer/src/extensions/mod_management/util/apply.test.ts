import { KeptReason, type Operation } from "@nexusmods/mod-pipeline";
import { getErrorMessageOrDefault } from "@vortex/shared";
import {
  InMemoryFS,
  InMemoryFSBuilder,
  QualifiedPath,
  type FileSystem,
  type InMemoryStore,
} from "@vortex/shared/filesystem";
import { describe, expect, test, vi } from "vitest";

import { makeGeneratedFileSource, makeNexusFileSource } from "@/test-utils/lockfileBuilders";
import {
  makeAddOperation,
  makeRemoveOperation,
  makeRestoreOperation,
} from "@/test-utils/operationBuilders";

import { BACKUP_TAG } from "../LinkingDeployment";
import {
  apply,
  ApplyStatus,
  RefusalReason,
  resumeApply,
  rollback,
  type ResumeResult,
  type RunOptions,
  type StagedFiles,
} from "./apply/apply";
import { FIXTURE_FOLDER_TAG, FixtureFS, stagedContentHasher } from "./apply/fixtureDisk";
import { JournalPhase, JournalReadStatus, type JournalRun } from "./apply/journal";
import { heldAtFinish, mockJournalRun, mockUnreadableJournalRun } from "./apply/mockJournalRun";

const ROOT = "/fixture-root";
const GAME = `${ROOT}/game`;
const STAGING = `${ROOT}/staging`;
const WORK = `${ROOT}/work`;
const KEPT = `${WORK}/kept`;
const OTHER_DRIVE = `${ROOT}/other-drive`;
const RUN_ID = "fixture-run";

const qualified = (filePath: string) => QualifiedPath.fromNative(filePath);
const inGame = (name: string) => `${GAME}/${name}`;
const inStaging = (name: string) => `${STAGING}/${name}`;
const backupPathOf = (destinationPath: string) => `${destinationPath}${BACKUP_TAG}`;
const backupOf = (name: string) => backupPathOf(inGame(name));
const keptPathOf = (_destinationPath: string, runId: string, entryIndex: number) =>
  `${KEPT}/${runId}/${entryIndex}`;

const fileNamed = (name: string) =>
  makeNexusFileSource({ fileHash: name, destinationPath: inGame(name) });
const restore = (name: string) => makeRestoreOperation({ destinationPath: inGame(name) });
const remove = (name: string) => makeRemoveOperation({ file: fileNamed(name) });
const add = (name: string) => makeAddOperation({ file: fileNamed(name) });

const stagedFiles: StagedFiles = { pathOf: (file) => inStaging(file.fileHash) };

interface Setup {
  /** files only in staging */
  staged?: string[];
  /** other files, by path, with their contents */
  other?: Record<string, string>;
}

function seeded({ staged = [], other = {} }: Setup): InMemoryFSBuilder {
  const builder = new InMemoryFSBuilder().dir(qualified(GAME)).dir(qualified(WORK));
  for (const name of staged) {
    builder.file(qualified(inStaging(name)), { type: "text", data: `staged ${name}` });
  }
  for (const [filePath, data] of Object.entries(other)) {
    builder.file(qualified(filePath), { type: "text", data });
  }
  return builder;
}

const seed = (setup: Setup): FileSystem => seeded(setup).build();

const busy = () => Object.assign(new Error("EBUSY: resource busy or locked"), { code: "EBUSY" });

/**
 * Removing `heldFolder` takes its tag and then fails, as when another program has the folder open;
 * while `tagWritesFail`, so does writing a tag.
 */
class HeldFolderFS extends InMemoryFS {
  isHeld = true;
  tagWritesFail = false;

  constructor(
    store: InMemoryStore,
    readonly heldFolder: string,
  ) {
    super(store);
  }

  override async deleteRecursive(folder: QualifiedPath): Promise<void> {
    if (this.isHeld && folder.path === this.heldFolder) {
      await super.delete(folder.join(FIXTURE_FOLDER_TAG.name));
      throw busy();
    }
    return super.deleteRecursive(folder);
  }

  override writeFile(filePath: QualifiedPath, contents: Uint8Array): Promise<void> {
    return this.tagWritesFail && filePath.basename === FIXTURE_FOLDER_TAG.name
      ? Promise.reject(busy())
      : super.writeFile(filePath, contents);
  }
}

/** A folder holding a deployed file and its tag, whose removal a held folder disk fails. */
function heldTaggedFolder() {
  const tagPath = inGame(`SkyUI/${FIXTURE_FOLDER_TAG.name}`);
  const builder = seeded({
    staged: ["SkyUI/a.dll"],
    other: { [tagPath]: FIXTURE_FOLDER_TAG.contents },
  });
  const fs = new HeldFolderFS(builder.store, inGame("SkyUI"));
  const withDeployedFile = async () => {
    await fs.createLink(
      qualified(inStaging("SkyUI/a.dll")),
      qualified(inGame("SkyUI/a.dll")),
      "hardlink",
    );
    return fs;
  };
  return { tagPath, withDeployedFile };
}

const removeInHeldFolder = (
  fs: FileSystem,
  journal: JournalRun,
  recordDeployment?: () => Promise<void>,
) =>
  apply([remove("SkyUI/a.dll")], {
    ...optionsOn(fs, journal),
    backupPathOf,
    keptPathOf,
    stagedFiles,
    folderTag: FIXTURE_FOLDER_TAG,
    recordDeployment,
  });

/** Files as `contents#id`, folders as `folder`. */
async function snapshot(fs: FileSystem): Promise<Record<string, string>> {
  const entries: Record<string, string> = {};
  const listing = await fs.enumerateDirectory(qualified(ROOT), {
    includeStatus: true,
    recursive: true,
  });
  for await (const [entryPath, status] of listing) {
    if (status.isFile) {
      const contents = new TextDecoder().decode(await fs.readFile(entryPath));
      entries[entryPath.path] = `${contents}#${status.id}`;
    } else {
      entries[entryPath.path] = "folder";
    }
  }
  return entries;
}

/** Recognises no staged content, so a copy is never ours. */
const optionsOn = (fs: FileSystem, journal: JournalRun): RunOptions => ({
  fs,
  journal,
  hashOf: stagedContentHasher(fs, {}),
});

const runApply = (fs: FileSystem, operations: readonly Operation[], journal: JournalRun) =>
  apply(operations, {
    ...optionsOn(fs, journal),
    backupPathOf,
    keptPathOf,
    stagedFiles,
  });

const journalStatusOf = async (journal: JournalRun) => (await journal.read()).status;

function expectStatus<S extends ResumeResult["status"]>(
  result: ResumeResult,
  status: S,
): asserts result is Extract<ResumeResult, { status: S }> {
  expect(result.status).toBe(status);
}

describe("apply", () => {
  test("a failed step rolls back the steps of its batch that finished", async () => {
    const files = Array.from({ length: 6 }, (_, index) => `file${index}.dll`);
    const fs = seed({ staged: files });
    for (const name of files) {
      await fs.createLink(qualified(inStaging(name)), qualified(inGame(name)), "hardlink");
    }
    const before = await snapshot(fs);
    const deleteFile = fs.delete.bind(fs);
    vi.spyOn(fs, "delete").mockImplementation((filePath) =>
      filePath.path === inGame(files[3]) ? Promise.reject(busy()) : deleteFile(filePath),
    );

    const result = await runApply(fs, files.map(remove), mockJournalRun());

    expectStatus(result, ApplyStatus.RolledBack);
    expect(result.failedAt?.index).toBe(3);
    expect(await snapshot(fs)).toEqual(before);
  });

  test("a rolled back run removes the folders its steps made, whichever step made them", async () => {
    const fs = seed({ staged: ["p/q/a.dll", "p/b.dll"] });
    const before = await snapshot(fs);
    const createLink = fs.createLink.bind(fs);
    // the first step's link is slow, so the second makes the folder both share
    vi.spyOn(fs, "createLink").mockImplementation(async (source, target, type) => {
      if (target.path === inGame("p/q/a.dll")) {
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
      return createLink(source, target, type);
    });

    const result = await runApply(
      fs,
      [add("p/q/a.dll"), add("p/b.dll"), add("missing.dll")],
      mockJournalRun(),
    );

    expectStatus(result, ApplyStatus.RolledBack);
    expect(await snapshot(fs)).toEqual(before);
  });

  test("keeps a finished run when its journal can't be removed, for a resume to end", async () => {
    const fs = seed({ staged: ["a.dll"] });
    const journal = mockJournalRun();
    const failing = heldAtFinish(journal);

    const result = await runApply(fs, [add("a.dll")], failing);

    expectStatus(result, ApplyStatus.Unfinished);
    const after = await snapshot(fs);
    expect(after[inGame("a.dll")]).toBe(after[inStaging("a.dll")]);
    expectStatus(await resumeApply(optionsOn(fs, journal)), ApplyStatus.Applied);
    expect(await journalStatusOf(journal)).toBe(JournalReadStatus.None);
  });

  test("reports each step it completes, rising to the total", async () => {
    const fs = seed({ staged: ["a.dll", "b.dll", "c.dll"] });
    const onProgress = vi.fn<NonNullable<RunOptions["onProgress"]>>();

    await apply([add("a.dll"), add("b.dll"), add("c.dll")], {
      ...optionsOn(fs, mockJournalRun()),
      backupPathOf,
      keptPathOf,
      stagedFiles,
      onProgress,
    });

    expect(onProgress.mock.calls).toEqual([
      [1, 3, JournalPhase.Applying],
      [2, 3, JournalPhase.Applying],
      [3, 3, JournalPhase.Applying],
    ]);
  });

  test("reports its rollback's steps after a step fails, rising to the steps that changed the disk", async () => {
    const fs = seed({ staged: ["a.dll", "b.dll"] });
    const onProgress = vi.fn<NonNullable<RunOptions["onProgress"]>>();

    const result = await apply([add("a.dll"), add("missing.dll"), add("b.dll")], {
      ...optionsOn(fs, mockJournalRun()),
      backupPathOf,
      keptPathOf,
      stagedFiles,
      onProgress,
    });

    expectStatus(result, ApplyStatus.RolledBack);
    expect(
      onProgress.mock.calls.filter(([, , phase]) => phase === JournalPhase.RollingBack),
    ).toEqual([
      [1, 2, JournalPhase.RollingBack],
      [2, 2, JournalPhase.RollingBack],
    ]);
  });

  test("a progress callback that fails leaves the step it reported in place", async () => {
    const fs = seed({ staged: ["a.dll"] });

    const running = apply([add("a.dll")], {
      ...optionsOn(fs, mockJournalRun()),
      backupPathOf,
      keptPathOf,
      stagedFiles,
      onProgress: () => {
        throw new Error("the progress bar is gone");
      },
    });

    await expect(running).rejects.toThrow("the progress bar is gone");
    const after = await snapshot(fs);
    expect(after[inGame("a.dll")]).toBe(after[inStaging("a.dll")]);
  });

  test("records its deployment from its operations once they ran, before its journal ends", async () => {
    const fs = seed({ staged: ["a.dll"] });
    const journal = mockJournalRun();
    const recorded: unknown[] = [];

    const result = await apply([add("a.dll")], {
      ...optionsOn(fs, journal),
      backupPathOf,
      keptPathOf,
      stagedFiles,
      recordDeployment: async (entries) => {
        recorded.push({
          entries,
          added: (await snapshot(fs))[inGame("a.dll")] !== undefined,
          journal: await journalStatusOf(journal),
        });
      },
    });

    expectStatus(result, ApplyStatus.Applied);
    expect(recorded).toEqual([
      {
        entries: [{ operation: add("a.dll"), stagedPath: inStaging("a.dll") }],
        added: true,
        journal: JournalReadStatus.Found,
      },
    ]);
  });

  test("keeps a run whose deployment can't be recorded, for a resume to record", async () => {
    const fs = seed({ staged: ["a.dll"] });
    const journal = mockJournalRun();
    const recorded: unknown[] = [];

    const result = await apply([add("a.dll")], {
      ...optionsOn(fs, journal),
      backupPathOf,
      keptPathOf,
      stagedFiles,
      recordDeployment: () => Promise.reject(new Error("the manifest is held open")),
    });

    expectStatus(result, ApplyStatus.Unfinished);
    expect(await journalStatusOf(journal)).toBe(JournalReadStatus.Found);
    const resumed = await resumeApply({
      ...optionsOn(fs, journal),
      recordDeployment: (entries) => Promise.resolve(void recorded.push(entries)),
    });
    expectStatus(resumed, ApplyStatus.Applied);
    expect(recorded).toEqual([[{ operation: add("a.dll"), stagedPath: inStaging("a.dll") }]]);
    expect(await journalStatusOf(journal)).toBe(JournalReadStatus.None);
  });

  test("records no deployment for a run it rolls back", async () => {
    const fs = seed({ staged: ["a.dll"] });
    const recorded: unknown[] = [];

    const result = await apply([add("a.dll"), add("missing.dll")], {
      ...optionsOn(fs, mockJournalRun()),
      backupPathOf,
      keptPathOf,
      stagedFiles,
      recordDeployment: (entries) => Promise.resolve(void recorded.push(entries)),
    });

    expectStatus(result, ApplyStatus.RolledBack);
    expect(recorded).toEqual([]);
  });

  test("tags again an emptied folder whose removal took only its tag, and ends applied", async () => {
    const { tagPath, withDeployedFile } = heldTaggedFolder();
    const fs = await withDeployedFile();

    const result = await removeInHeldFolder(fs, mockJournalRun());

    expectStatus(result, ApplyStatus.Applied);
    const after = await snapshot(fs);
    expect(after[inGame("SkyUI/a.dll")]).toBeUndefined();
    expect(after[tagPath]).toMatch(/^a folder Vortex made#/);
  });

  test("records its deployment and ends applied when an emptied folder can neither be removed nor tagged again", async () => {
    const { withDeployedFile } = heldTaggedFolder();
    const fs = await withDeployedFile();
    fs.tagWritesFail = true;
    const recordDeployment = vi.fn(() => Promise.resolve());

    const result = await removeInHeldFolder(fs, mockJournalRun(), recordDeployment);

    expectStatus(result, ApplyStatus.Applied);
    expect(recordDeployment).toHaveBeenCalledOnce();
  });

  test("a resumed run removes a folder it recorded whose removal took only its tag", async () => {
    const { withDeployedFile } = heldTaggedFolder();
    const fs = await withDeployedFile();
    fs.tagWritesFail = true;
    const journal = mockJournalRun();
    const failing = heldAtFinish(journal);
    expectStatus(await removeInHeldFolder(fs, failing), ApplyStatus.Unfinished);
    fs.isHeld = false;
    fs.tagWritesFail = false;

    expectStatus(
      await resumeApply({ ...optionsOn(fs, journal), folderTag: FIXTURE_FOLDER_TAG }),
      ApplyStatus.Applied,
    );

    expect((await snapshot(fs))[inGame("SkyUI")]).toBeUndefined();
  });

  test("rolling back puts the tag back in a folder whose removal took only its tag", async () => {
    const { tagPath, withDeployedFile } = heldTaggedFolder();
    const fs = await withDeployedFile();
    fs.tagWritesFail = true;
    const journal = mockJournalRun();
    const failing = heldAtFinish(journal);
    expectStatus(await removeInHeldFolder(fs, failing), ApplyStatus.Unfinished);
    fs.isHeld = false;
    fs.tagWritesFail = false;

    expectStatus(
      await rollback({ ...optionsOn(fs, journal), folderTag: FIXTURE_FOLDER_TAG }),
      ApplyStatus.RolledBack,
    );

    const after = await snapshot(fs);
    expect(after[inGame("SkyUI/a.dll")]).toBe(after[inStaging("SkyUI/a.dll")]);
    expect(after[tagPath]).toMatch(/^a folder Vortex made#/);
  });

  test.each([
    ["a folder there", `${OTHER_DRIVE}/a.dll`],
    ["a folder not made yet", `${OTHER_DRIVE}/new/a.dll`],
  ])("rolls back a move into %s on another drive", async (_, keptPath) => {
    const builder = seeded({ staged: ["a.dll"], other: { [inGame("a.dll")]: "my edit" } });
    const fs = new FixtureFS(builder.dir(qualified(OTHER_DRIVE)).store, OTHER_DRIVE);
    const before = await snapshot(fs);

    const result = await apply([remove("a.dll")], {
      ...optionsOn(fs, mockJournalRun()),
      backupPathOf,
      keptPathOf: () => keptPath,
      stagedFiles,
    });

    expectStatus(result, ApplyStatus.RolledBack);
    expect(getErrorMessageOrDefault(result.failedAt?.cause)).toContain("another drive");
    expect(await snapshot(fs)).toEqual(before);
  });

  test("copies a generated file to another drive", async () => {
    const fs = new FixtureFS(
      seeded({ staged: ["plugins.txt"] }).dir(qualified(OTHER_DRIVE)).store,
      OTHER_DRIVE,
    );
    const file = makeGeneratedFileSource({
      fileHash: "plugins.txt",
      destinationPath: `${OTHER_DRIVE}/plugins.txt`,
    });

    const result = await apply([makeAddOperation({ file })], {
      ...optionsOn(fs, mockJournalRun()),
      hashOf: stagedContentHasher(fs, { "plugins.txt": inStaging("plugins.txt") }),
      backupPathOf,
      keptPathOf,
      stagedFiles,
    });

    expectStatus(result, ApplyStatus.Applied);
    const after = await snapshot(fs);
    expect(after[`${OTHER_DRIVE}/plugins.txt`]).toMatch(/^staged plugins\.txt#/);
    expect(after[`${OTHER_DRIVE}/plugins.txt`]).not.toBe(after[inStaging("plugins.txt")]);
  });

  describe("refuses, changing nothing", () => {
    test("a staged path its journal couldn't read back", async () => {
      const fs = seed({ staged: ["a.dll"] });
      const before = await snapshot(fs);
      const journal = mockJournalRun();

      const result = await apply([add("a.dll")], {
        ...optionsOn(fs, journal),
        backupPathOf,
        keptPathOf,
        stagedFiles: { pathOf: () => "C:\\staging\\a.dll" },
      });

      expectStatus(result, ApplyStatus.Refused);
      expect(result.reason).toBe(RefusalReason.InvalidPath);
      expect(await snapshot(fs)).toEqual(before);
      expect(await journalStatusOf(journal)).toBe(JournalReadStatus.None);
    });

    test("a journal in progress", async () => {
      const fs = seed({ staged: ["a.dll"] });
      const before = await snapshot(fs);
      const journal = mockJournalRun();
      await journal.start([], RUN_ID);

      const result = await runApply(fs, [add("a.dll")], journal);

      expectStatus(result, ApplyStatus.Refused);
      expect(result.reason).toBe(RefusalReason.JournalExists);
      expect(await snapshot(fs)).toEqual(before);
    });

    test("a journal another run started after this one looked", async () => {
      const fs = seed({ staged: ["a.dll"] });
      const before = await snapshot(fs);
      const journal = mockJournalRun();
      await journal.start([], RUN_ID);
      const lookedTooEarly = {
        ...journal,
        read: () => Promise.resolve({ status: JournalReadStatus.None }),
      };

      const result = await runApply(fs, [add("a.dll")], lookedTooEarly);

      expectStatus(result, ApplyStatus.Refused);
      expect(result.reason).toBe(RefusalReason.JournalExists);
      expect(await snapshot(fs)).toEqual(before);
    });

    test("a journal that can't be read, keeping it", async () => {
      const fs = seed({ staged: ["a.dll"] });
      const journal = mockUnreadableJournalRun();

      const result = await runApply(fs, [add("a.dll")], journal);

      expectStatus(result, ApplyStatus.Refused);
      expect(result.reason).toBe(RefusalReason.JournalUnavailable);
      expect(await journalStatusOf(journal)).toBe(JournalReadStatus.Invalid);
    });
  });
});

describe.each([
  ["resumeApply", resumeApply],
  ["rollback", rollback],
])("%s", (_name, settle) => {
  test("has nothing to do without a journal", async () => {
    const result = await settle(optionsOn(seed({}), mockJournalRun()));

    expectStatus(result, ApplyStatus.NothingToDo);
  });

  test("refuses a journal that can't be read, keeping it", async () => {
    const journal = mockUnreadableJournalRun();

    const result = await settle(optionsOn(seed({}), journal));

    expectStatus(result, ApplyStatus.Refused);
    expect(result.reason).toBe(RefusalReason.JournalUnavailable);
    expect(await journalStatusOf(journal)).toBe(JournalReadStatus.Invalid);
  });
});

describe("resumeApply", () => {
  test("a resumed rollback reports its progress from the steps already undone", async () => {
    const fs = seed({ staged: ["a.dll", "b.dll"] });
    const journal = mockJournalRun();
    await journal.start(
      [
        { operation: add("a.dll"), stagedPath: inStaging("a.dll") },
        { operation: add("b.dll"), stagedPath: inStaging("b.dll") },
      ],
      RUN_ID,
    );
    await journal.markChanging(0);
    await journal.markChanging(1);
    await journal.startRollback();
    await journal.markUndone(1);
    await journal.close();
    const onProgress = vi.fn<NonNullable<RunOptions["onProgress"]>>();

    expectStatus(
      await resumeApply({ ...optionsOn(fs, journal), onProgress }),
      ApplyStatus.RolledBack,
    );

    expect(onProgress.mock.calls).toEqual([[2, 2, JournalPhase.RollingBack]]);
  });

  test("rolls back when a RESTORE finds its destination occupied", async () => {
    const fs = seed({
      other: { [inGame("a.dll")]: "someone else's", [backupOf("a.dll")]: "original" },
    });
    const before = await snapshot(fs);
    const journal = mockJournalRun();
    await journal.start([{ operation: restore("a.dll"), backupPath: backupOf("a.dll") }], RUN_ID);
    await journal.close();

    expectStatus(await resumeApply(optionsOn(fs, journal)), ApplyStatus.RolledBack);

    expect(await snapshot(fs)).toEqual(before);
  });

  test.each([
    ["marked done as kept", true],
    ["moved before a kill, not marked", false],
  ])("reports a file a REMOVE kept %s", async (_, markedDone) => {
    const keptPath = keptPathOf(inGame("a.dll"), RUN_ID, 0);
    const fs = seed({ staged: ["a.dll"], other: { [keptPath]: "my edit" } });
    const journal = mockJournalRun();
    await journal.start(
      [{ operation: remove("a.dll"), stagedPath: inStaging("a.dll"), keptPath }],
      RUN_ID,
    );
    if (markedDone) {
      await journal.markDone(0, true);
    }
    await journal.close();

    const result = await resumeApply(optionsOn(fs, journal));

    expectStatus(result, ApplyStatus.Applied);
    expect(result.kept).toEqual([
      { destinationPath: inGame("a.dll"), keptPath, reason: KeptReason.NotOurs },
    ]);
  });

  test("finishes a rollback rather than run it forward", async () => {
    const fs = seed({ staged: ["a.dll"] });
    const before = await snapshot(fs);
    const journal = mockJournalRun();
    await journal.start([{ operation: add("a.dll"), stagedPath: inStaging("a.dll") }], RUN_ID);
    await journal.startRollback();
    await journal.close();

    expectStatus(await resumeApply(optionsOn(fs, journal)), ApplyStatus.RolledBack);

    expect(await snapshot(fs)).toEqual(before);
    expect(await journalStatusOf(journal)).toBe(JournalReadStatus.None);
  });
});

describe("rollback", () => {
  test("leaves a folder the run created when something else is in it", async () => {
    const fs = seed({ other: { [inGame("new/mine.txt")]: "mine" } });
    const journal = mockJournalRun();
    await journal.start(
      [{ operation: add("new/a.dll"), stagedPath: inStaging("new/a.dll") }],
      RUN_ID,
    );
    await journal.markChanging(0);
    await journal.recordFolder(0, inGame("new"));
    await journal.close();

    expectStatus(await rollback(optionsOn(fs, journal)), ApplyStatus.RolledBack);

    expect(await snapshot(fs)).toHaveProperty([inGame("new/mine.txt")]);
  });

  test("fails and keeps the journal when an ADD's destination is no longer ours", async () => {
    const fs = seed({ staged: ["a.dll"], other: { [inGame("a.dll")]: "someone else's" } });
    const journal = mockJournalRun();
    await journal.start([{ operation: add("a.dll"), stagedPath: inStaging("a.dll") }], RUN_ID);
    await journal.markChanging(0);
    await journal.markDone(0);
    await journal.close();

    const result = await rollback(optionsOn(fs, journal));

    expectStatus(result, ApplyStatus.RollbackFailed);
    expect(result.rollbackFailedAt).toMatchObject({ index: 0 });
    expect(await journalStatusOf(journal)).toBe(JournalReadStatus.Found);
  });
});

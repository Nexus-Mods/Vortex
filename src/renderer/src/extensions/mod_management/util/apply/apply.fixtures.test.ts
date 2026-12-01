import { readdirSync, readFileSync } from "node:fs";
import * as path from "node:path";

import { InMemoryFS } from "@vortex/shared/filesystem";
import { describe, expect, test } from "vitest";

import {
  apply,
  ApplyStatus,
  OLD_FILE_SUFFIX,
  resumeApply,
  rollback,
  type ApplyOptions,
} from "./apply";
import type { ApplyFixture } from "./applyFixture";
import { ApplyFixtureSchema } from "./applyFixture";
import {
  FIXTURE_FOLDER_TAG,
  fixtureStore,
  killAfter,
  snapshotOf,
  type FixtureDisk,
} from "./fixtureDisk";
import { JournalReadStatus, readJournal, type JournalStorage } from "./journal";
import { memoryJournalStorage } from "./testJournalStorage";

const fixtureDir = path.join(__dirname, "fixtures");
const fixtures = readdirSync(fixtureDir)
  .filter((fileName) => fileName.endsWith(".json"))
  .toSorted()
  .map((fileName) => {
    const parsed = ApplyFixtureSchema.safeParse(
      JSON.parse(readFileSync(path.join(fixtureDir, fileName), "utf8")),
    );
    if (!parsed.success) {
      throw new Error(`${fileName} is not an apply fixture: ${parsed.error.message}`);
    }
    return parsed.data;
  });

/** Fixtures name a destination's backup by this suffix, and keep a set-aside file by its entry. */
const optionsFor = (fixture: ApplyFixture): Omit<ApplyOptions, "fs" | "journal"> => ({
  stagedFiles: { pathOf: (file) => fixture.staged[file.fileHash] },
  newFiles: { pathOf: (file) => fixture.newFiles?.[file.fileHash] },
  backupPathOf: (destinationPath) => `${destinationPath}.backup`,
  keptPathOf: (_destinationPath, _runId, entryIndex) => `/fixture-root/kept/${entryIndex}`,
  folderTag: FIXTURE_FOLDER_TAG,
});

const journalStatusOf = async (journal: JournalStorage) => (await readJournal(journal)).status;

/** A disk without the copies WRITEs keep, which a rolled back WRITE may have removed. */
const withoutOldCopies = (disk: FixtureDisk): FixtureDisk => ({
  ...disk,
  files: Object.fromEntries(
    Object.entries(disk.files).filter(([filePath]) => !filePath.endsWith(OLD_FILE_SUFFIX)),
  ),
});

/** What the fixture's result must hold. */
function resultOf({ expected }: ApplyFixture) {
  switch (expected.status) {
    case ApplyStatus.Applied:
      return { status: expected.status, kept: expected.kept };
    case ApplyStatus.RolledBack:
      return { status: expected.status, failedAt: { index: expected.failedAt } };
    case ApplyStatus.Refused:
      return { status: expected.status, reason: expected.reason };
    default: {
      const exhausted: never = expected;
      throw new Error(`unknown outcome ${JSON.stringify(exhausted)}`);
    }
  }
}

async function killedRun(fixture: ApplyFixture, calls: number) {
  const store = await fixtureStore(fixture.disk);
  const journal = memoryJournalStorage();
  const kill = killAfter(calls);
  await apply(fixture.operations, {
    ...optionsFor(fixture),
    fs: kill.fs(store),
    journal: kill.journal(journal),
  });
  return { fs: new InMemoryFS(store), journal, callsUsed: kill.callsUsed() };
}

const killPoints = async (fixture: ApplyFixture) => {
  const { callsUsed } = await killedRun(fixture, Number.POSITIVE_INFINITY);
  return Array.from({ length: callsUsed }, (_, index) => index);
};

test("the apply fixtures are present", () => {
  expect(fixtures.length).toBeGreaterThan(0);
});

describe.each(fixtures)("$name", async (fixture) => {
  const before = await snapshotOf(new InMemoryFS(await fixtureStore(fixture.disk)));
  /** a run that doesn't apply leaves the disk as it found it */
  const after = fixture.expected.status === ApplyStatus.Applied ? fixture.expected.disk : before;

  test("the run ends as expected", async () => {
    const fs = new InMemoryFS(await fixtureStore(fixture.disk));
    const journal = memoryJournalStorage();

    const result = await apply(fixture.operations, { ...optionsFor(fixture), fs, journal });

    expect(result).toMatchObject(resultOf(fixture));
    expect(await snapshotOf(fs)).toEqual(after);
    expect(await journalStatusOf(journal)).toBe(JournalReadStatus.None);
  });

  if (fixture.expected.status === ApplyStatus.Refused) {
    return;
  }
  const kills = await killPoints(fixture);

  test.each(kills)("resuming settles a run killed at call %i", async (calls) => {
    const { fs, journal } = await killedRun(fixture, calls);
    const started = (await journalStatusOf(journal)) === JournalReadStatus.Found;

    const result = await resumeApply({ fs, journal, folderTag: FIXTURE_FOLDER_TAG });

    expect(result.status).toBe(started ? fixture.expected.status : ApplyStatus.NothingToDo);
    // a run killed before its journal holds nothing, and one killed after it ends is done
    const settled = started ? [after] : [before, after];
    expect(settled).toContainEqual(await snapshotOf(fs));
    expect(await journalStatusOf(journal)).toBe(JournalReadStatus.None);
  });

  test.each(kills)("rolling back undoes a run killed at call %i", async (calls) => {
    const { fs, journal } = await killedRun(fixture, calls);
    const started = (await journalStatusOf(journal)) === JournalReadStatus.Found;

    const result = await rollback({ fs, journal, folderTag: FIXTURE_FOLDER_TAG });

    expect(result.status).toBe(started ? ApplyStatus.RolledBack : ApplyStatus.NothingToDo);
    const settled = started ? [before] : [before, after];
    expect(settled.map(withoutOldCopies)).toContainEqual(withoutOldCopies(await snapshotOf(fs)));
    expect(await journalStatusOf(journal)).toBe(JournalReadStatus.None);
  });
});

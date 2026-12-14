import { readdirSync, readFileSync } from "node:fs";
import * as path from "node:path";

import { pathKeyOf } from "@nexusmods/mod-pipeline";
import type { InMemoryStore } from "@vortex/shared/filesystem";
import { describe, expect, test } from "vitest";

import {
  apply,
  ApplyStatus,
  NEW_FILE_SUFFIX,
  OLD_FILE_SUFFIX,
  resumeApply,
  rollback,
  type ApplyOptions,
} from "./apply";
import type { ApplyFixture } from "./applyFixture";
import { ApplyFixtureSchema } from "./applyFixture";
import {
  FIXTURE_FOLDER_TAG,
  FixtureFS,
  fixtureStore,
  killAfter,
  snapshotOf,
  stagedContentHasher,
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

/** The fixture's disk in `store`, with its second drive. */
const diskOf = (fixture: ApplyFixture, store: InMemoryStore) =>
  new FixtureFS(store, fixture.otherDrive);

/**
 * What a fixture's runs use beside their disk and journal. Fixtures name a destination's backup by
 * this suffix, and keep a set-aside file by its entry, on the destination's drive.
 */
const optionsFor = (
  fixture: ApplyFixture,
  fs: FixtureFS,
): Omit<ApplyOptions, "fs" | "journal"> => ({
  folderTag: FIXTURE_FOLDER_TAG,
  hashOf: stagedContentHasher(fs, fixture.staged),
  stagedFiles: { pathOf: (file) => fixture.staged[file.fileHash] },
  newContents: new Map(
    Object.entries(fixture.newContents ?? {}).map(([destinationPath, text]) => [
      pathKeyOf(destinationPath),
      new TextEncoder().encode(text),
    ]),
  ),
  backupPathOf: (destinationPath) => `${destinationPath}.backup`,
  keptPathOf: (destinationPath, _runId, entryIndex) =>
    fixture.otherDrive !== undefined && destinationPath.startsWith(`${fixture.otherDrive}/`)
      ? `${fixture.otherDrive}/kept/${entryIndex}`
      : `/fixture-root/kept/${entryIndex}`,
});

const journalStatusOf = async (journal: JournalStorage) => (await readJournal(journal)).status;

/** A disk without the files beside a WRITE's destination that end with `suffix`. */
const withoutFilesEndingWith =
  (suffix: string) =>
  (disk: FixtureDisk): FixtureDisk => ({
    ...disk,
    files: Object.fromEntries(
      Object.entries(disk.files).filter(([filePath]) => !filePath.endsWith(suffix)),
    ),
  });

/** A rolled back WRITE may have removed the copy an earlier WRITE kept. */
const withoutOldCopies = withoutFilesEndingWith(OLD_FILE_SUFFIX);

/** A run killed before its journal holds nothing may leave the new files it wrote. */
const withoutNewFiles = withoutFilesEndingWith(NEW_FILE_SUFFIX);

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
  const fs = diskOf(fixture, store);
  await apply(fixture.operations, {
    ...optionsFor(fixture, fs),
    fs: kill.fs(store, fixture.otherDrive),
    journal: kill.journal(journal),
  });
  return { fs, journal, callsUsed: kill.callsUsed() };
}

const killPoints = async (fixture: ApplyFixture) => {
  const { callsUsed } = await killedRun(fixture, Number.POSITIVE_INFINITY);
  return Array.from({ length: callsUsed }, (_, index) => index);
};

test("the apply fixtures are present", () => {
  expect(fixtures.length).toBeGreaterThan(0);
});

describe.each(fixtures)("$name", async (fixture) => {
  const before = await snapshotOf(diskOf(fixture, await fixtureStore(fixture.disk)));
  /** a run that doesn't apply leaves the disk as it found it */
  const after = fixture.expected.status === ApplyStatus.Applied ? fixture.expected.disk : before;

  test("the run ends as expected", async () => {
    const fs = diskOf(fixture, await fixtureStore(fixture.disk));
    const journal = memoryJournalStorage();

    const result = await apply(fixture.operations, {
      ...optionsFor(fixture, fs),
      fs,
      journal,
    });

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

    const result = await resumeApply({ ...optionsFor(fixture, fs), fs, journal });

    expect(result.status).toBe(started ? fixture.expected.status : ApplyStatus.NothingToDo);
    // a run killed before its journal holds nothing, and one killed after it ends is done
    if (started) {
      expect(await snapshotOf(fs)).toEqual(after);
    } else {
      expect([before, after].map(withoutNewFiles)).toContainEqual(
        withoutNewFiles(await snapshotOf(fs)),
      );
    }
    expect(await journalStatusOf(journal)).toBe(JournalReadStatus.None);
  });

  test.each(kills)("rolling back undoes a run killed at call %i", async (calls) => {
    const { fs, journal } = await killedRun(fixture, calls);
    const started = (await journalStatusOf(journal)) === JournalReadStatus.Found;

    const result = await rollback({ ...optionsFor(fixture, fs), fs, journal });

    expect(result.status).toBe(started ? ApplyStatus.RolledBack : ApplyStatus.NothingToDo);
    const [settled, leftOut] = started
      ? [[before], withoutOldCopies]
      : [[before, after], withoutNewFiles];
    expect(settled.map(leftOut)).toContainEqual(leftOut(await snapshotOf(fs)));
    expect(await journalStatusOf(journal)).toBe(JournalReadStatus.None);
  });
});

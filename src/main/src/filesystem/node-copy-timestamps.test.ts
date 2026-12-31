import * as nodeFs from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

/**
 * Pins how Node.js (and libuv underneath it) treats timestamps when copying.
 *
 * These tests deliberately exercise `node:fs/promises` directly, not our
 * filesystem abstraction: they document facts about the platform that our API
 * design depends on. If one fails after a Node.js, libuv or OS upgrade, the
 * assumptions behind `FileSystem.copy` and `move` need to be revisited.
 *
 * Measured with `fs.cp` / `fs.copyFile` on Linux (Node 24.22.3, libuv 1.52.1;
 * the Node version pinned in `engines` and bundled by Electron 45.4.1) and
 * Windows (NTFS, Node 24.22.3, measured with a script, not yet with this test
 * file; Node 22.23.4 gave the same results except for directories):
 *
 * - `cp({ preserveTimestamps: true })` restores the mtime of FILES via a
 *   JS-level `utimes`, identically on all platforms.
 * - Since some Node 24.x release after 24.17.0 it also restores the mtime of
 *   DIRECTORIES, after their contents were copied (a later pass, because
 *   writing a child bumps its parent). Node 24.17.0 and 22.x do not do this.
 * - It goes through millisecond-precision `Date`s, so sub-millisecond
 *   precision of the mtime is rounded away.
 * - The atime is NOT reliable and therefore not asserted with the option:
 *   Node copies the source's atime as read after the copy, and reading the
 *   source bumps its atime on `relatime` mounts (the default on Linux, and
 *   what CI uses). The copy ends up with roughly "now", not the original.
 *   On Windows the directory atime also came back fresh.
 * - Without the option directories always get fresh times.
 * - Without the option the result for files is platform-dependent:
 *   - Linux: libuv copies the source atime/mtime (read before the data) onto
 *     the target first, then writing the data resets mtime. Result: atime of
 *     the source before the copy, mtime fresh.
 *   - Windows: libuv calls a bare `CopyFileW`. Result: mtime kept, atime fresh.
 * - The creation time (birthtime) of a copy is not measured: the source's
 *   birthtime is also "now" in a test, so a fresh and a preserved value look
 *   the same.
 *
 * All comparisons are against a snapshot of the source taken BEFORE the copy,
 * never against the source afterwards: the copy itself can change the
 * source's atime.
 *
 * macOS has not been measured, so there is no default-behavior test for it.
 */

const sourceTimes = {
  file: {
    atime: new Date("2001-01-01T00:00:00.123Z"),
    mtime: new Date("2002-02-02T00:00:00.456Z"),
  },
  nestedFile: { atime: new Date("2007-07-07T00:00:00Z"), mtime: new Date("2008-08-08T00:00:00Z") },
  subDir: { atime: new Date("2003-03-03T00:00:00Z"), mtime: new Date("2004-04-04T00:00:00Z") },
  rootDir: { atime: new Date("2005-05-05T00:00:00Z"), mtime: new Date("2006-06-06T00:00:00Z") },
};

const ONE_DAY_MS = 24 * 60 * 60 * 1000;

type Times = { atimeNs: bigint; mtimeNs: bigint };

async function timesOf(path: string): Promise<Times> {
  const stats = await nodeFs.stat(path, { bigint: true });
  return { atimeNs: stats.atimeNs, mtimeNs: stats.mtimeNs };
}

function iso(ns: bigint): string {
  return new Date(Number(ns / 1_000_000n)).toISOString();
}

/** True if the timestamp was assigned during this test run, i.e. is not one of the old fixture dates. */
function isFresh(ns: bigint): boolean {
  return Math.abs(Date.now() - Number(ns / 1_000_000n)) < ONE_DAY_MS;
}

/**
 * True if the timestamp is a whole number of milliseconds, give or take the
 * error of the seconds-as-double that `utimes` goes through (a few hundred ns).
 */
function isMillisecondAligned(ns: bigint): boolean {
  const remainder = ns % 1_000_000n;
  return remainder < 1_000n || remainder > 999_000n;
}

function expectFresh(ns: bigint, label: string): void {
  expect(isFresh(ns), `${label}=${iso(ns)} should be fresh (now=${new Date().toISOString()})`).toBe(
    true,
  );
}

/**
 * Describes every atime/mtime among `paths` whose freshness differs from `wantFresh`.
 * Empty means all as expected; otherwise the entries show up in the failing assertion.
 */
async function unexpectedTimes(paths: string[], wantFresh: boolean): Promise<string[]> {
  const all = await Promise.all(paths.map(timesOf));

  return all.flatMap((times, index) =>
    [
      ["atime", times.atimeNs],
      ["mtime", times.mtimeNs],
    ].flatMap(([kind, ns]) =>
      isFresh(ns as bigint) === wantFresh ? [] : [`${paths[index]} ${kind}=${iso(ns as bigint)}`],
    ),
  );
}

const copiers = [
  { name: "fs.copyFile", copy: (from: string, to: string) => nodeFs.copyFile(from, to) },
  { name: "fs.cp", copy: (from: string, to: string) => nodeFs.cp(from, to) },
];

describe("Node.js copy timestamp behavior", () => {
  let root: string;
  let src: string;

  beforeEach(async () => {
    root = await nodeFs.mkdtemp(join(tmpdir(), "node-copy-timestamps-"));
    src = join(root, "src");

    // Layout: src/a.txt and src/sub/b.txt. Children are stamped first and
    // directories last, because writing into a directory bumps its times.
    await nodeFs.mkdir(join(src, "sub"), { recursive: true });
    await nodeFs.writeFile(join(src, "a.txt"), "a");
    await nodeFs.writeFile(join(src, "sub", "b.txt"), "b");

    const { file, nestedFile, subDir, rootDir } = sourceTimes;
    await nodeFs.utimes(join(src, "a.txt"), file.atime, file.mtime);
    await nodeFs.utimes(join(src, "sub", "b.txt"), nestedFile.atime, nestedFile.mtime);
    await nodeFs.utimes(join(src, "sub"), subDir.atime, subDir.mtime);
    await nodeFs.utimes(src, rootDir.atime, rootDir.mtime);
  });

  afterEach(async () => {
    await nodeFs.rm(root, { recursive: true, force: true });
  });

  it("sets up a source whose times are not fresh", async () => {
    // Guards the fixture itself: if utimes stopped working, every test below would pass vacuously.
    const paths = [src, join(src, "a.txt"), join(src, "sub"), join(src, "sub", "b.txt")];

    expect(await unexpectedTimes(paths, false)).toEqual([]);
  });

  describe("with preserveTimestamps: true", () => {
    it("restores the mtime of a copied file", async () => {
      const before = await timesOf(join(src, "a.txt"));

      const dst = join(root, "copy.txt");
      await nodeFs.cp(join(src, "a.txt"), dst, { preserveTimestamps: true });

      expect((await timesOf(dst)).mtimeNs).toBe(before.mtimeNs);
    });

    it("restores the mtime of files inside a recursively copied directory", async () => {
      const [aBefore, bBefore] = await Promise.all([
        timesOf(join(src, "a.txt")),
        timesOf(join(src, "sub", "b.txt")),
      ]);

      const dst = join(root, "dst");
      await nodeFs.cp(src, dst, { recursive: true, preserveTimestamps: true });

      const [a, b] = await Promise.all([
        timesOf(join(dst, "a.txt")),
        timesOf(join(dst, "sub", "b.txt")),
      ]);
      expect(a.mtimeNs).toBe(aBefore.mtimeNs);
      expect(b.mtimeNs).toBe(bBefore.mtimeNs);
    });

    it("restores the mtime of copied directories", async () => {
      const [subBefore, rootBefore] = await Promise.all([timesOf(join(src, "sub")), timesOf(src)]);

      const dst = join(root, "dst");
      await nodeFs.cp(src, dst, { recursive: true, preserveTimestamps: true });

      const [sub, top] = await Promise.all([timesOf(join(dst, "sub")), timesOf(dst)]);
      expect(sub.mtimeNs).toBe(subBefore.mtimeNs);
      expect(top.mtimeNs).toBe(rootBefore.mtimeNs);
    });

    it("rounds the mtime to millisecond precision", async () => {
      // The other tests use millisecond-aligned fixture times, which survive
      // the round trip through a `Date` exactly. Real files have sub-ms times.
      const file = join(src, "a.txt");
      const subMillisecond = 1_700_000_000.123456;
      await nodeFs.utimes(file, subMillisecond, subMillisecond);

      const before = await timesOf(file);
      expect(isMillisecondAligned(before.mtimeNs), `fixture mtime ${before.mtimeNs}`).toBe(false);

      const dst = join(root, "copy.txt");
      await nodeFs.cp(file, dst, { preserveTimestamps: true });

      const { mtimeNs } = await timesOf(dst);
      expect(isMillisecondAligned(mtimeNs), `copied mtime ${mtimeNs}`).toBe(true);

      const difference =
        mtimeNs > before.mtimeNs ? mtimeNs - before.mtimeNs : before.mtimeNs - mtimeNs;
      expect(difference).toBeLessThan(1_000_000n);
    });
  });

  describe("without preserveTimestamps", () => {
    it("gives copied directories fresh times (all platforms)", async () => {
      const dst = join(root, "dst");
      await nodeFs.cp(src, dst, { recursive: true });

      expect(await unexpectedTimes([dst, join(dst, "sub")], true)).toEqual([]);
    });

    // Linux: atime is carried over by libuv's futimens before the data is
    // written, the data write then resets mtime.
    describe.runIf(process.platform === "linux")("on Linux", () => {
      it.each(copiers)("$name keeps atime and resets mtime of a file", async ({ copy }) => {
        const before = await timesOf(join(src, "a.txt"));

        const dst = join(root, "copy.txt");
        await copy(join(src, "a.txt"), dst);

        const result = await timesOf(dst);
        expect(result.atimeNs).toBe(before.atimeNs);
        expectFresh(result.mtimeNs, "mtime");
      });

      it("fs.cp keeps atime and resets mtime of files inside a recursive copy", async () => {
        const before = await timesOf(join(src, "sub", "b.txt"));

        const dst = join(root, "dst");
        await nodeFs.cp(src, dst, { recursive: true });

        const result = await timesOf(join(dst, "sub", "b.txt"));
        expect(result.atimeNs).toBe(before.atimeNs);
        expectFresh(result.mtimeNs, "mtime");
      });
    });

    // Windows: libuv calls a bare CopyFileW, which keeps the last write time
    // and gives the new file a fresh last access time.
    describe.runIf(process.platform === "win32")("on Windows", () => {
      it.each(copiers)("$name keeps mtime and resets atime of a file", async ({ copy }) => {
        const before = await timesOf(join(src, "a.txt"));

        const dst = join(root, "copy.txt");
        await copy(join(src, "a.txt"), dst);

        const result = await timesOf(dst);
        expect(result.mtimeNs).toBe(before.mtimeNs);
        expectFresh(result.atimeNs, "atime");
      });

      it("fs.cp keeps mtime and resets atime of files inside a recursive copy", async () => {
        const before = await timesOf(join(src, "sub", "b.txt"));

        const dst = join(root, "dst");
        await nodeFs.cp(src, dst, { recursive: true });

        const result = await timesOf(join(dst, "sub", "b.txt"));
        expect(result.mtimeNs).toBe(before.mtimeNs);
        expectFresh(result.atimeNs, "atime");
      });
    });
  });
});

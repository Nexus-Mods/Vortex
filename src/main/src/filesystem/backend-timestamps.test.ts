import * as nodeFs from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { NodeFileSystemBackendImpl } from "./backend";

// Lets a test make `rename` fail the way it does between devices.
const rename = vi.hoisted(() => ({ failWithCrossDevice: false }));

vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof nodeFs>();

  return {
    ...actual,
    rename: async (...args: Parameters<typeof actual.rename>) => {
      if (rename.failWithCrossDevice) {
        throw Object.assign(new Error("EXDEV: cross-device link not permitted, rename"), {
          code: "EXDEV",
          errno: -18,
          syscall: "rename",
        });
      }

      return actual.rename(...args);
    },
  };
});

// Millisecond-aligned and years in the past, so "kept" and "fresh" can't be confused.
const fileMtime = new Date("2002-02-02T00:00:00.456Z");
const subDirMtime = new Date("2004-04-04T00:00:00Z");
const rootDirMtime = new Date("2006-06-06T00:00:00Z");

async function mtimeNs(path: string): Promise<bigint> {
  return (await nodeFs.stat(path, { bigint: true })).mtimeNs;
}

/** Whether two mtimes agree to the precision `preserveModifiedTime` promises (1 ms). */
function sameToTheMillisecond(a: bigint, b: bigint): boolean {
  const difference = a > b ? a - b : b - a;
  return difference < 1_000_000n;
}

describe("NodeFileSystemBackendImpl modification times", () => {
  let root: string;
  let src: string;
  let backend: NodeFileSystemBackendImpl;

  beforeEach(async () => {
    rename.failWithCrossDevice = false;
    root = await nodeFs.mkdtemp(join(tmpdir(), "node-fs-backend-timestamps-"));
    src = join(root, "src");
    backend = new NodeFileSystemBackendImpl();

    // src/a.txt and src/sub/b.txt, stamped children first: writing into a
    // directory changes its mtime.
    await nodeFs.mkdir(join(src, "sub"), { recursive: true });
    await nodeFs.writeFile(join(src, "a.txt"), "a");
    await nodeFs.writeFile(join(src, "sub", "b.txt"), "b");
    await nodeFs.utimes(join(src, "a.txt"), fileMtime, fileMtime);
    await nodeFs.utimes(join(src, "sub", "b.txt"), fileMtime, fileMtime);
    await nodeFs.utimes(join(src, "sub"), subDirMtime, subDirMtime);
    await nodeFs.utimes(src, rootDirMtime, rootDirMtime);
  });

  afterEach(async () => {
    rename.failWithCrossDevice = false;
    await nodeFs.rm(root, { recursive: true, force: true });
  });

  /** Source mtimes by relative path, read before anything touches the tree. */
  async function snapshot(): Promise<Record<string, bigint>> {
    const entries = ["", "a.txt", "sub", join("sub", "b.txt")];
    const times = await Promise.all(entries.map((entry) => mtimeNs(join(src, entry))));
    return Object.fromEntries(entries.map((entry, index) => [entry, times[index]!]));
  }

  /** Relative paths whose mtime under `target` no longer matches the snapshot. */
  async function mismatches(target: string, expected: Record<string, bigint>): Promise<string[]> {
    const entries = Object.keys(expected);
    const actual = await Promise.all(entries.map((entry) => mtimeNs(join(target, entry))));
    return entries.filter(
      (entry, index) => !sameToTheMillisecond(actual[index]!, expected[entry]!),
    );
  }

  describe("copy", () => {
    it("keeps the mtime of a file with preserveModifiedTime", async () => {
      const expected = await mtimeNs(join(src, "a.txt"));

      const dst = join(root, "copy.txt");
      await backend.copy(join(src, "a.txt"), dst, {
        overwrite: false,
        preserveModifiedTime: true,
      });

      expect(sameToTheMillisecond(await mtimeNs(dst), expected)).toBe(true);
    });

    it("keeps the mtime of every file and directory in a tree with preserveModifiedTime", async () => {
      const expected = await snapshot();

      const dst = join(root, "dst");
      await backend.copy(src, dst, {
        overwrite: false,
        preserveModifiedTime: true,
      });

      // Directory mtimes need a Node that restores them after the contents are
      // copied (24.22.0+), see docs/filesystem.md.
      expect(await mismatches(dst, expected)).toEqual([]);
    });
  });

  describe("setModifiedTime", () => {
    const newMtime = Temporal.Instant.from("2010-10-10T10:10:10.789Z");
    const oldAtime = new Date("2001-01-01T00:00:00Z");

    async function atimeNs(path: string): Promise<bigint> {
      return (await nodeFs.stat(path, { bigint: true })).atimeNs;
    }

    /**
     * Whether `ns` is `newMtime` to within a microsecond. libuv takes the time as a double
     * of seconds, so the stored value can be off by tens of nanoseconds, but a sub-millisecond
     * part that wasn't dropped would be hundreds of microseconds away.
     */
    function isNewMtime(ns: bigint): boolean {
      const difference =
        ns > newMtime.epochNanoseconds
          ? ns - newMtime.epochNanoseconds
          : newMtime.epochNanoseconds - ns;
      return difference < 1_000n;
    }

    it("sets the mtime of a file and leaves its atime alone", async () => {
      const file = join(src, "a.txt");
      await nodeFs.utimes(file, oldAtime, fileMtime);
      const atimeBefore = await atimeNs(file);

      await backend.setModifiedTime(file, newMtime);

      expect(isNewMtime(await mtimeNs(file))).toBe(true);
      expect(sameToTheMillisecond(await atimeNs(file), atimeBefore)).toBe(true);
    });

    it("sets the mtime of a directory", async () => {
      await backend.setModifiedTime(join(src, "sub"), newMtime);

      expect(isNewMtime(await mtimeNs(join(src, "sub")))).toBe(true);
    });

    it("drops anything finer than a millisecond", async () => {
      const file = join(src, "a.txt");

      await backend.setModifiedTime(file, Temporal.Instant.from("2010-10-10T10:10:10.789654321Z"));

      expect(isNewMtime(await mtimeNs(file))).toBe(true);
    });

    it("throws fs:not-found when the path does not exist", async () => {
      const error = await backend
        .setModifiedTime(join(src, "missing.txt"), newMtime)
        .catch((err: unknown) => err);

      expect(error).toMatchObject({ data: { kind: "fs:not-found" } });
    });
  });

  describe("move across devices", () => {
    it("keeps the mtime of every file and directory, like a rename", async () => {
      const expected = await snapshot();
      rename.failWithCrossDevice = true;

      const dst = join(root, "dst");
      await backend.move(src, dst, { overwrite: false });

      expect(await mismatches(dst, expected)).toEqual([]);
      expect(await nodeFs.stat(src).catch(() => undefined)).toBeUndefined();
    });
  });
});

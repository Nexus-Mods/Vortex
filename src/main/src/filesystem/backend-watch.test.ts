import * as nodeFs from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { VortexError } from "@vortex/shared";
import type { FileWatcher, ResolvedPath, WatchEvent } from "@vortex/shared/filesystem";
import { afterEach, assert, beforeEach, describe, expect, it } from "vitest";

import { NodeFileSystemBackendImpl } from "./backend";

// These run against the real filesystem, so they only rely on what the documentation of the
// watcher promises: the state of a path once it has settled, not the sequence of events.
// See "What `fs.watch` does" in docs/filesystem.md for what the operating system reports.

type State = Map<string, WatchEvent<ResolvedPath>["kind"]>;

/** Reads batches until `done` is satisfied by the latest event for each path. */
async function until(
  watcher: FileWatcher<ResolvedPath>,
  done: (state: State) => boolean,
  timeoutMs = 3000,
): Promise<State> {
  const state: State = new Map();
  const deadline = Date.now() + timeoutMs;

  while (!done(state)) {
    const remaining = deadline - Date.now();
    const result = await Promise.race([
      watcher.next(),
      sleep(Math.max(remaining, 0), "timeout" as const),
    ]);
    assert(result !== "timeout", `timed out, state so far: ${JSON.stringify([...state])}`);
    if (result.done === true) break;

    for (const event of result.value) state.set(event.path, event.kind);
  }

  return state;
}

/** Whether the watcher delivers anything within `ms`. */
async function quietFor(watcher: FileWatcher<ResolvedPath>, ms: number): Promise<boolean> {
  const result = await Promise.race([watcher.next(), sleep(ms, "quiet" as const)]);
  return result === "quiet";
}

async function failure(promise: Promise<unknown>): Promise<VortexError> {
  try {
    await promise;
  } catch (err) {
    assert(err instanceof VortexError, `expected a VortexError, got: ${String(err)}`);
    return err;
  }
  return expect.unreachable("expected the call to reject");
}

describe("NodeFileSystemBackendImpl watching", () => {
  let root: string;
  let backend: NodeFileSystemBackendImpl;
  const watchers: FileWatcher<ResolvedPath>[] = [];

  /** Keeps track of what to close, so a failing test does not leave a watcher running. */
  const track = <T extends FileWatcher<ResolvedPath>>(watcher: T): T => {
    watchers.push(watcher);
    return watcher;
  };

  beforeEach(async () => {
    root = await nodeFs.mkdtemp(join(tmpdir(), "node-fs-watch-"));
    backend = new NodeFileSystemBackendImpl();
  });

  afterEach(async () => {
    await Promise.all(watchers.splice(0).map((watcher) => watcher.close()));
    await nodeFs.rm(root, { recursive: true, force: true });
  });

  describe("watchDirectory", () => {
    it("sees a change made right after it resolves", async () => {
      const watcher = track(await backend.watchDirectory(root));

      await nodeFs.writeFile(join(root, "a.txt"), "x");

      const state = await until(watcher, (s) => s.has(join(root, "a.txt")));
      expect(state.get(join(root, "a.txt"))).toBe("created");
    });

    it("reports a change to an existing file as modified", async () => {
      await nodeFs.writeFile(join(root, "a.txt"), "x");
      const watcher = track(await backend.watchDirectory(root));

      await nodeFs.writeFile(join(root, "a.txt"), "yy");

      const state = await until(watcher, (s) => s.has(join(root, "a.txt")));
      expect(state.get(join(root, "a.txt"))).toBe("modified");
    });

    it("reports a deleted file as deleted", async () => {
      await nodeFs.writeFile(join(root, "a.txt"), "x");
      const watcher = track(await backend.watchDirectory(root));

      await nodeFs.rm(join(root, "a.txt"));

      const state = await until(watcher, (s) => s.has(join(root, "a.txt")));
      expect(state.get(join(root, "a.txt"))).toBe("deleted");
    });

    it("reports a rename as the old path deleted and the new one created", async () => {
      await nodeFs.writeFile(join(root, "old.txt"), "x");
      const watcher = track(await backend.watchDirectory(root));

      await nodeFs.rename(join(root, "old.txt"), join(root, "new.txt"));

      const state = await until(watcher, (s) => s.size >= 2);
      expect(state.get(join(root, "old.txt"))).toBe("deleted");
      expect(state.get(join(root, "new.txt"))).toBe("created");
    });

    it("turns an atomic save into the final state of both names", async () => {
      await nodeFs.writeFile(join(root, "a.txt"), "x");
      const watcher = track(await backend.watchDirectory(root));

      await nodeFs.writeFile(join(root, "a.tmp"), "new");
      await nodeFs.rename(join(root, "a.tmp"), join(root, "a.txt"));

      const state = await until(watcher, (s) => s.has(join(root, "a.txt")));
      expect(state.get(join(root, "a.txt"))).toBe("created");
      // The temporary name is reported as gone too, if it is reported at all.
      expect([undefined, "deleted"]).toContain(state.get(join(root, "a.tmp")));
    });

    it("delivers a burst of writes as one batch", async () => {
      const watcher = track(await backend.watchDirectory(root));

      for (let i = 0; i < 10; i++) await nodeFs.writeFile(join(root, "a.txt"), `${i}`);

      const first = await watcher.next();
      assert(first.done !== true);
      expect(first.value.map((event) => event.path)).toEqual([join(root, "a.txt")]);
      expect(await quietFor(watcher, 300)).toBe(true);
    });

    it("reports a deleted subdirectory but nothing inside it", async () => {
      await nodeFs.mkdir(join(root, "d"));
      await nodeFs.writeFile(join(root, "d", "a"), "x");
      const watcher = track(await backend.watchDirectory(root));

      await nodeFs.rm(join(root, "d"), { recursive: true });

      const state = await until(watcher, (s) => s.has(join(root, "d")));
      expect([...state.keys()]).toEqual([join(root, "d")]);
      expect(state.get(join(root, "d"))).toBe("deleted");
    });

    it("does not report changes inside a subdirectory", async () => {
      await nodeFs.mkdir(join(root, "d"));
      const watcher = track(await backend.watchDirectory(root));

      await nodeFs.writeFile(join(root, "d", "a"), "x");

      expect(await quietFor(watcher, 300)).toBe(true);
    });

    it("only reports what matches include", async () => {
      const watcher = track(await backend.watchDirectory(root, { include: "**/*.txt" }));

      await nodeFs.writeFile(join(root, "a.log"), "x");
      await nodeFs.writeFile(join(root, "a.txt"), "x");

      const state = await until(watcher, (s) => s.has(join(root, "a.txt")));
      expect([...state.keys()]).toEqual([join(root, "a.txt")]);
    });

    it("reports itself as deleted and ends when the directory is deleted", async () => {
      const watched = join(root, "w");
      await nodeFs.mkdir(watched);
      const watcher = track(await backend.watchDirectory(watched));

      await nodeFs.rm(watched, { recursive: true });

      const state = await until(watcher, (s) => s.has(watched));
      expect(state.get(watched)).toBe("deleted");
      expect(await watcher.next()).toEqual({ done: true, value: undefined });
    });

    it("asks for a rescan and keeps watching when the directory is deleted and created again", async () => {
      const watched = join(root, "w");
      await nodeFs.mkdir(watched);
      // Long enough that the delete and the create are one flush however slow the disk is,
      // otherwise a flush in between rightly reports the directory as gone.
      const watcher = track(
        await backend.watchDirectory(watched, {
          settleTime: Temporal.Duration.from({ milliseconds: 500 }),
        }),
      );

      await nodeFs.rm(watched, { recursive: true });
      await nodeFs.mkdir(watched);

      // Not a deletion of anything inside, in particular not of `w/w`.
      const state = await until(watcher, (s) => s.has(watched));
      expect(state.get(watched)).toBe("rescan");
      expect([...state.keys()]).toEqual([watched]);

      const file = join(watched, "a.txt");
      await nodeFs.writeFile(file, "x");
      expect((await until(watcher, (s) => s.has(file))).get(file)).toBe("created");
    });

    it("applies a settle time longer than the default upper bound", async () => {
      const watcher = track(
        await backend.watchDirectory(root, {
          settleTime: Temporal.Duration.from({ milliseconds: 1500 }),
        }),
      );
      const started = Date.now();
      await nodeFs.writeFile(join(root, "a.txt"), "x");

      await until(watcher, (s) => s.has(join(root, "a.txt")));
      expect(Date.now() - started).toBeGreaterThanOrEqual(1400);
    });

    it("reports a rescan once it has been quiet for the reconcile interval", async () => {
      const watcher = track(
        await backend.watchDirectory(root, {
          reconcileInterval: Temporal.Duration.from({ milliseconds: 100 }),
        }),
      );

      const state = await until(watcher, (s) => s.has(root));
      expect(state.get(root)).toBe("rescan");
    });

    it("does not report a rescan when the reconcile interval is off", async () => {
      const watcher = track(await backend.watchDirectory(root, { reconcileInterval: false }));

      expect(await quietFor(watcher, 300)).toBe(true);
    });

    it("rejects with fs:not-found when the directory does not exist", async () => {
      const error = await failure(backend.watchDirectory(join(root, "missing")));
      expect(error.data.kind).toBe("fs:not-found");
    });

    it("rejects with fs:not-a-directory for a file", async () => {
      await nodeFs.writeFile(join(root, "a.txt"), "x");

      const error = await failure(backend.watchDirectory(join(root, "a.txt")));
      expect(error.data.kind).toBe("fs:not-a-directory");
    });
  });

  describe("watchFile", () => {
    it("reports only that file", async () => {
      const file = join(root, "a.txt");
      const watcher = track(await backend.watchFile(file));

      await nodeFs.writeFile(join(root, "other.txt"), "x");
      await nodeFs.writeFile(file, "x");

      const state = await until(watcher, (s) => s.has(file));
      expect([...state.keys()]).toEqual([file]);
    });

    it("reports a file that does not exist yet when it appears", async () => {
      const file = join(root, "later.txt");
      const watcher = track(await backend.watchFile(file));

      await nodeFs.writeFile(file, "x");

      const state = await until(watcher, (s) => s.has(file));
      expect(state.get(file)).toBe("created");
    });

    it("keeps reporting after the file was replaced by an atomic save", async () => {
      const file = join(root, "a.txt");
      await nodeFs.writeFile(file, "x");
      const watcher = track(await backend.watchFile(file));

      for (const contents of ["one", "two"]) {
        await nodeFs.writeFile(join(root, "a.tmp"), contents);
        await nodeFs.rename(join(root, "a.tmp"), file);

        const state = await until(watcher, (s) => s.has(file));
        expect(state.get(file)).toBe("created");
      }

      // Writing to the file in place, after both replacements, is still seen.
      await nodeFs.writeFile(file, "three");
      const state = await until(watcher, (s) => s.has(file));
      expect(state.get(file)).toBe("modified");
    });

    it("reports the file deleted, and keeps watching", async () => {
      const file = join(root, "a.txt");
      await nodeFs.writeFile(file, "x");
      const watcher = track(await backend.watchFile(file));

      await nodeFs.rm(file);
      expect((await until(watcher, (s) => s.has(file))).get(file)).toBe("deleted");

      await nodeFs.writeFile(file, "x");
      expect((await until(watcher, (s) => s.has(file))).get(file)).toBe("created");
    });

    it("reports the file deleted and ends when its directory is deleted", async () => {
      const directory = join(root, "d");
      const file = join(directory, "a.txt");
      await nodeFs.mkdir(directory);
      await nodeFs.writeFile(file, "x");
      const watcher = track(await backend.watchFile(file));

      await nodeFs.rm(directory, { recursive: true });

      const state = await until(watcher, (s) => s.has(file));
      expect(state.get(file)).toBe("deleted");
      expect(await watcher.next()).toEqual({ done: true, value: undefined });
    });

    it("rejects with fs:not-found when the directory of the file does not exist", async () => {
      const error = await failure(backend.watchFile(join(root, "missing", "a.txt")));
      expect(error.data.kind).toBe("fs:not-found");
    });

    it("rejects with fs:not-a-file for a directory", async () => {
      await nodeFs.mkdir(join(root, "d"));

      const error = await failure(backend.watchFile(join(root, "d")));
      expect(error.data.kind).toBe("fs:not-a-file");
    });
  });

  describe("stopping", () => {
    it("close resolves a pending read as done", async () => {
      const watcher = await backend.watchDirectory(root);

      const pending = watcher.next();
      await watcher.close();

      expect(await pending).toEqual({ done: true, value: undefined });
    });

    it("close can be called again, and delivers nothing afterwards", async () => {
      const watcher = await backend.watchDirectory(root);

      await watcher.close();
      await watcher.close();
      await nodeFs.writeFile(join(root, "a.txt"), "x");

      expect(await watcher.next()).toEqual({ done: true, value: undefined });
    });

    it("breaking out of a for await closes it", async () => {
      const watcher = await backend.watchDirectory(root);
      await nodeFs.writeFile(join(root, "a.txt"), "x");

      for await (const _batch of watcher) break;

      expect(await watcher.next()).toEqual({ done: true, value: undefined });
    });

    it("stops without an error when the signal is aborted", async () => {
      const controller = new AbortController();
      const watcher = await backend.watchDirectory(root, { signal: controller.signal });

      const pending = watcher.next();
      controller.abort();

      expect(await pending).toEqual({ done: true, value: undefined });
    });

    it("is stopped from the start when the signal is already aborted", async () => {
      const watcher = await backend.watchDirectory(root, { signal: AbortSignal.abort() });

      expect(await watcher.next()).toEqual({ done: true, value: undefined });
    });
  });
});

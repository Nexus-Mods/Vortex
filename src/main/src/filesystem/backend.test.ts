import * as nodeFs from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, assert, beforeEach, describe, expect, it, type MockInstance, vi } from "vitest";

import { NodeFileSystemBackendImpl } from "./backend";

// The `close` of every directory the backend opens, so the tests can see when it's released.
const closeSpies = vi.hoisted(() => [] as MockInstance[]);
// Paths whose status can't be read, as a file denied to Vortex.
const unreadablePaths = vi.hoisted(() => new Set<string>());

vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof nodeFs>();

  return {
    ...actual,
    opendir: async (...args: Parameters<typeof actual.opendir>) => {
      const dir = await actual.opendir(...args);
      closeSpies.push(vi.spyOn(dir, "close"));
      return dir;
    },
    stat: (async (...args: Parameters<typeof actual.stat>) => {
      if (unreadablePaths.has(String(args[0]))) {
        throw Object.assign(new Error(`EACCES: permission denied, stat '${String(args[0])}'`), {
          code: "EACCES",
        });
      }
      return actual.stat(...args);
    }) as typeof actual.stat,
  };
});

describe("NodeFileSystemBackendImpl.enumerateDirectory", () => {
  let root: string;
  let backend: NodeFileSystemBackendImpl;

  beforeEach(async () => {
    closeSpies.length = 0;
    unreadablePaths.clear();
    root = await nodeFs.mkdtemp(join(tmpdir(), "node-fs-backend-"));
    backend = new NodeFileSystemBackendImpl();
  });

  afterEach(async () => {
    await nodeFs.rm(root, { recursive: true, force: true });
  });

  it("closes the directory once the listing is exhausted", async () => {
    for (const name of ["a", "b", "c"]) {
      await nodeFs.writeFile(join(root, name), name);
    }

    const iterator = await backend.enumerateDirectory(root);
    for await (const _entry of iterator) {
      // drained without calling return()
    }

    expect(closeSpies).toHaveLength(1);

    const [close] = closeSpies;
    assert(close !== undefined);

    expect(close).toHaveBeenCalledTimes(1);
  });

  it("closes the directory when every entry was filtered out", async () => {
    await nodeFs.mkdir(join(root, "sub"));

    const iterator = await backend.enumerateDirectory(root, { types: "files" });
    for await (const _entry of iterator) {
      // all filtered out
    }

    const [close] = closeSpies;
    assert(close !== undefined);

    expect(close).toHaveBeenCalledTimes(1);
  });

  it("doesn't leave the directory open while there are entries left", async () => {
    for (const name of ["a", "b"]) {
      await nodeFs.writeFile(join(root, name), name);
    }

    const iterator = await backend.enumerateDirectory(root);
    await iterator.next();

    const [close] = closeSpies;
    assert(close !== undefined);

    expect(close).not.toHaveBeenCalled();

    await iterator.return?.(undefined);

    expect(close).toHaveBeenCalledTimes(1);
  });

  it("lets return() be called after the listing is exhausted", async () => {
    await nodeFs.writeFile(join(root, "a"), "a");

    const iterator = await backend.enumerateDirectory(root);
    for await (const _entry of iterator) {
      // drained
    }

    await expect(iterator.return?.(undefined)).resolves.toEqual({ done: true, value: undefined });
  });

  it("lists every entry with its status, in listing order", async () => {
    // more entries than the statuses read at once
    await Promise.all(
      Array.from({ length: 150 }, (_, index) =>
        nodeFs.writeFile(join(root, `file-${index}`), "x".repeat(index)),
      ),
    );
    const listedPaths = await Array.fromAsync(await backend.enumerateDirectory(root));

    const entries = await Array.fromAsync(
      await backend.enumerateDirectory(root, { includeStatus: true }),
    );

    expect(entries.map(([entryPath, status]) => [entryPath, status.isFile && status.size])).toEqual(
      listedPaths.map((entryPath) => [entryPath, Number(entryPath.split("-").at(-1))]),
    );
  });

  it("hands out the entries before one whose status can't be read, then rejects", async () => {
    await Promise.all(["a", "b", "c"].map((name) => nodeFs.writeFile(join(root, name), name)));
    const unreadable = join(root, "b");
    unreadablePaths.add(unreadable);
    // the listing order is the file system's, so the unreadable entry may come anywhere in it
    const listedPaths = await Array.fromAsync(await backend.enumerateDirectory(root));
    const before = listedPaths.slice(0, listedPaths.indexOf(unreadable));
    const iterator = await backend.enumerateDirectory(root, { includeStatus: true });

    const handedOut: string[] = [];
    for (const _entry of before) {
      const result = await iterator.next();
      assert(result.done !== true);
      handedOut.push(result.value[0]);
    }

    expect(handedOut).toEqual(before);
    await expect(iterator.next()).rejects.toThrow("permission denied");
    await iterator.return?.(undefined);
  });

  it("closes the directory and hands out nothing more once stopped partway", async () => {
    // more entries than the statuses read at once, so some are still queued
    await Promise.all(
      Array.from({ length: 100 }, (_, index) => nodeFs.writeFile(join(root, `file-${index}`), "x")),
    );
    const iterator = await backend.enumerateDirectory(root, { includeStatus: true });
    await iterator.next();

    await iterator.return?.(undefined);

    const [close] = closeSpies;
    assert(close !== undefined);
    expect(close).toHaveBeenCalledTimes(1);
    await expect(iterator.next()).resolves.toEqual({ done: true, value: undefined });
  });

  it("reports done on every call after the listing is exhausted", async () => {
    await nodeFs.writeFile(join(root, "a"), "a");

    const iterator = await backend.enumerateDirectory(root);
    await iterator.next();

    expect((await iterator.next()).done).toBe(true);
    await expect(iterator.next()).resolves.toEqual({ done: true, value: undefined });
  });
});

import { QualifiedPath } from "@nexusmods/paths";
import { assert, describe, expect, expectTypeOf, it } from "vitest";

import { VortexError } from "../errors/base";
import type { StatusTime, WatchEvent } from "./filesystem";
import type { ClockChange } from "./in-memory";
import { InMemoryFS } from "./in-memory";
import { Builder, TimeSeed } from "./in-memory-builder";

const encode = (text: string): Uint8Array => new TextEncoder().encode(text);

const decode = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);

function build(seed: (builder: Builder) => void): InMemoryFS {
  const builder = new Builder();
  seed(builder);
  return builder.build();
}

async function fsError(promise: Promise<unknown>): Promise<VortexError> {
  try {
    await promise;
    return expect.unreachable("expected the fs call to reject");
  } catch (err) {
    assert(err instanceof VortexError, `expected VortexError, got: ${String(err)}`);
    return err;
  }
}

async function collect<T>(iterator: AsyncIterator<T, undefined>): Promise<T[]> {
  const entries: T[] = [];
  let result = await iterator.next();
  while (!result.done) {
    entries.push(result.value);
    result = await iterator.next();
  }
  return entries;
}

async function readAll(stream: ReadableStream): Promise<Uint8Array> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.length;
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }
  return merged;
}

function stringify(value: unknown): string {
  return JSON.stringify(value, (_key, entry) =>
    typeof entry === "bigint" ? entry.toString() : entry,
  );
}

function seedLink(builder: Builder, path: QualifiedPath, target: QualifiedPath): void {
  const ensure = builder.store.ensureDirectory(path.parent());
  assert(ensure.ok, `seed failed: ${stringify(ensure)}`);
  const attach = builder.store.attach(path, {
    type: "symlink",
    id: builder.store.nextId(),
    name: path.basename,
    times: {
      accessTime: TimeSeed,
      modifiedTime: TimeSeed,
      changeTime: TimeSeed,
      creationTime: TimeSeed,
    },
    target,
  });
  assert(attach.ok, `seed failed: ${stringify(attach)}`);
}

describe("InMemoryFS.readFile", () => {
  it("reads seeded text and binary contents", async () => {
    const fs = build((builder) => {
      builder.file(QualifiedPath.fromNative("/text.txt"), { type: "text", data: "hello" });
      builder.file(QualifiedPath.fromNative("/data.bin"), {
        type: "binary",
        data: new Uint8Array([1, 2, 3]),
      });
    });

    expect(decode(await fs.readFile(QualifiedPath.fromNative("/text.txt")))).toBe("hello");
    expect(await fs.readFile(QualifiedPath.fromNative("/data.bin"))).toEqual(
      new Uint8Array([1, 2, 3]),
    );
  });

  it("rejects with fs:not-found for a missing path", async () => {
    const fs = build(() => undefined);

    const error = await fsError(fs.readFile(QualifiedPath.fromNative("/missing.txt")));
    assert(error.data.kind === "fs:not-found");
    expect(error.data.path).toBe("native:///missing.txt");
  });

  it("rejects with fs:not-a-file when the path is a directory", async () => {
    const fs = build((builder) => builder.dir(QualifiedPath.fromNative("/dir")));

    const error = await fsError(fs.readFile(QualifiedPath.fromNative("/dir")));
    expect(error.data.kind).toBe("fs:not-a-file");
  });

  it("rejects with fs:not-a-directory when a file blocks the walk", async () => {
    const fs = build((builder) =>
      builder.file(QualifiedPath.fromNative("/file.txt"), { type: "text", data: "x" }),
    );

    const error = await fsError(fs.readFile(QualifiedPath.fromNative("/file.txt/child.txt")));
    expect(error.data.kind).toBe("fs:not-a-directory");
  });

  it("reads through a symlink", async () => {
    const fs = build((builder) => {
      builder.file(QualifiedPath.fromNative("/target/data.txt"), { type: "text", data: "hello" });
      seedLink(
        builder,
        QualifiedPath.fromNative("/link"),
        QualifiedPath.fromNative("/target/data.txt"),
      );
    });

    expect(decode(await fs.readFile(QualifiedPath.fromNative("/link")))).toBe("hello");
  });
});

describe("InMemoryFS.writeFile", () => {
  it("creates a file under an existing parent", async () => {
    const fs = build((builder) => builder.dir(QualifiedPath.fromNative("/dir")));

    await fs.writeFile(QualifiedPath.fromNative("/dir/new.txt"), encode("data"));

    expect(decode(await fs.readFile(QualifiedPath.fromNative("/dir/new.txt")))).toBe("data");
  });

  it("overwrites an existing file in place, preserving identity", async () => {
    const builder = new Builder();
    builder.file(QualifiedPath.fromNative("/f.txt"), { type: "text", data: "one" });
    const before = builder.store.lookup(QualifiedPath.fromNative("/f.txt"));
    assert(before.ok);
    const beforeNode = before.node;
    const fs = builder.build();

    await fs.writeFile(QualifiedPath.fromNative("/f.txt"), encode("two"));

    const after = builder.store.lookup(QualifiedPath.fromNative("/f.txt"));
    assert(after.ok);
    expect(after.node).toBe(beforeNode);
    const node = after.node;
    assert(node.type === "file");
    expect(decode(node.contents)).toBe("two");
  });

  it("rejects with fs:not-found when the parent is missing", async () => {
    const fs = build(() => undefined);

    const error = await fsError(
      fs.writeFile(QualifiedPath.fromNative("/missing/new.txt"), encode("x")),
    );
    expect(error.data.kind).toBe("fs:not-found");
  });

  it("rejects with fs:not-a-directory when the parent is a file", async () => {
    const fs = build((builder) =>
      builder.file(QualifiedPath.fromNative("/file.txt"), { type: "text", data: "x" }),
    );

    const error = await fsError(
      fs.writeFile(QualifiedPath.fromNative("/file.txt/child.txt"), encode("x")),
    );
    expect(error.data.kind).toBe("fs:not-a-directory");
  });

  it("rejects with fs:not-a-file when the target is a directory", async () => {
    const fs = build((builder) => builder.dir(QualifiedPath.fromNative("/dir")));

    const error = await fsError(fs.writeFile(QualifiedPath.fromNative("/dir"), encode("x")));
    expect(error.data.kind).toBe("fs:not-a-file");
  });

  it("writes through a symlink to its target", async () => {
    const fs = build((builder) => {
      builder.file(QualifiedPath.fromNative("/target/data.txt"), { type: "text", data: "one" });
      seedLink(
        builder,
        QualifiedPath.fromNative("/link"),
        QualifiedPath.fromNative("/target/data.txt"),
      );
    });

    await fs.writeFile(QualifiedPath.fromNative("/link"), encode("two"));

    expect(decode(await fs.readFile(QualifiedPath.fromNative("/target/data.txt")))).toBe("two");
    expect(decode(await fs.readFile(QualifiedPath.fromNative("/link")))).toBe("two");
  });

  it("creates the target of a dangling symlink", async () => {
    const builder = new Builder();
    builder.dir(QualifiedPath.fromNative("/target"));
    seedLink(
      builder,
      QualifiedPath.fromNative("/link"),
      QualifiedPath.fromNative("/target/missing.txt"),
    );
    const fs = builder.build();

    await fs.writeFile(QualifiedPath.fromNative("/link"), encode("created"));

    const link = builder.store.lookup(QualifiedPath.fromNative("/link"), { parseSymLink: true });
    assert(link.ok);
    expect(link.node.type).toBe("symlink");
    expect(decode(await fs.readFile(QualifiedPath.fromNative("/target/missing.txt")))).toBe(
      "created",
    );
    expect(decode(await fs.readFile(QualifiedPath.fromNative("/link")))).toBe("created");
  });
});

describe("InMemoryFS.stat", () => {
  it("stats files with their size and directories without", async () => {
    const fs = build((builder) => {
      builder.dir(QualifiedPath.fromNative("/"));
      builder.file(QualifiedPath.fromNative("/file.txt"), { type: "text", data: "hello" });
      builder.dir(QualifiedPath.fromNative("/sub"));
    });

    const fileStat = await fs.stat(QualifiedPath.fromNative("/file.txt"));
    assert(fileStat.exists);
    assert(fileStat.isFile);
    expect(fileStat.size).toBe(5);
    expect(fileStat.isSymLink).toBe(false);

    const dirStat = await fs.stat(QualifiedPath.fromNative("/sub"));
    assert(dirStat.exists);
    assert(!dirStat.isFile);

    const rootStat = await fs.stat(QualifiedPath.fromNative("/"));
    assert(rootStat.exists);
    assert(!rootStat.isFile);
  });

  it("reports exists:false for a missing path", async () => {
    const fs = build(() => undefined);

    expect(await fs.stat(QualifiedPath.fromNative("/missing.txt"))).toEqual({ exists: false });
  });

  it("stats through a symlink, following it by default", async () => {
    const fs = build((builder) => {
      builder.file(QualifiedPath.fromNative("/target/data.txt"), { type: "text", data: "hello" });
      seedLink(
        builder,
        QualifiedPath.fromNative("/link"),
        QualifiedPath.fromNative("/target/data.txt"),
      );
    });

    const stat = await fs.stat(QualifiedPath.fromNative("/link"));
    assert(stat.exists);
    assert(stat.isFile);
    expect(stat.size).toBe(5);
    expect(stat.isSymLink).toBe(false);
  });

  it("reports the link itself with parseSymLink", async () => {
    const fs = build((builder) => {
      builder.file(QualifiedPath.fromNative("/target/data.txt"), { type: "text", data: "hello" });
      seedLink(
        builder,
        QualifiedPath.fromNative("/link"),
        QualifiedPath.fromNative("/target/data.txt"),
      );
    });

    const stat = await fs.stat(QualifiedPath.fromNative("/link"), { parseSymLink: true });
    assert(stat.exists);
    assert(stat.isSymLink);
    assert(stat.isFile);
    expect(stat.symLinkData.accessTime).toBe(TimeSeed);
    expect(stat.size).toBe(5);
  });

  it("reports exists:false for a dangling symlink with parseSymLink", async () => {
    const fs = build((builder) => {
      builder.dir(QualifiedPath.fromNative("/target"));
      seedLink(
        builder,
        QualifiedPath.fromNative("/link"),
        QualifiedPath.fromNative("/target/missing.txt"),
      );
    });

    expect(await fs.stat(QualifiedPath.fromNative("/link"), { parseSymLink: true })).toEqual({
      exists: false,
    });
  });
});

describe("InMemoryFS.createDirectory", () => {
  it("creates all missing parents in one call", async () => {
    const fs = build(() => undefined);

    await fs.createDirectory(QualifiedPath.fromNative("/a/b/c"));

    const stat = await fs.stat(QualifiedPath.fromNative("/a/b/c"));
    assert(stat.exists);
    assert(!stat.isFile);
  });

  it("reuses an existing directory", async () => {
    const builder = new Builder();
    builder.dir(QualifiedPath.fromNative("/dir"));
    builder.file(QualifiedPath.fromNative("/dir/child.txt"), { type: "text", data: "x" });
    const before = builder.store.lookup(QualifiedPath.fromNative("/dir"));
    assert(before.ok);
    const fs = builder.build();

    await fs.createDirectory(QualifiedPath.fromNative("/dir"));

    const after = builder.store.lookup(QualifiedPath.fromNative("/dir"));
    assert(after.ok);
    expect(after.node).toBe(before.node);
    const child = builder.store.lookup(QualifiedPath.fromNative("/dir/child.txt"));
    assert(child.ok);
    expect(child.node.type).toBe("file");
  });

  it("rejects with fs:not-a-directory when a file blocks the walk", async () => {
    const fs = build((builder) =>
      builder.file(QualifiedPath.fromNative("/file.txt"), { type: "text", data: "x" }),
    );

    const error = await fsError(fs.createDirectory(QualifiedPath.fromNative("/file.txt/sub")));
    assert(error.data.kind === "fs:not-a-directory");
    expect(error.data.path).toBe("native:///file.txt/sub");
  });

  it("rejects with fs:not-a-directory when the target is a file", async () => {
    const fs = build((builder) => {
      builder.dir(QualifiedPath.fromNative("/dir"));
      builder.file(QualifiedPath.fromNative("/dir/data.txt"), { type: "text", data: "x" });
    });

    const error = await fsError(fs.createDirectory(QualifiedPath.fromNative("/dir/data.txt")));
    expect(error.data.kind).toBe("fs:not-a-directory");
  });

  it("creates unknown store roots on demand", async () => {
    const fs = build(() => undefined);

    await fs.createDirectory(QualifiedPath.fromNative("C:/data/sub"));

    const stat = await fs.stat(QualifiedPath.fromNative("C:/data/sub"));
    assert(stat.exists);
    assert(!stat.isFile);
  });

  it("follows symlink components and creates inside the target", async () => {
    const builder = new Builder();
    builder.dir(QualifiedPath.fromNative("/target"));
    seedLink(builder, QualifiedPath.fromNative("/a/link"), QualifiedPath.fromNative("/target"));
    const fs = builder.build();

    await fs.createDirectory(QualifiedPath.fromNative("/a/link/sub"));

    const stat = await fs.stat(QualifiedPath.fromNative("/target/sub"));
    assert(stat.exists);
    assert(!stat.isFile);
  });
});

describe("InMemoryFS.delete", () => {
  it("removes a file", async () => {
    const fs = build((builder) =>
      builder.file(QualifiedPath.fromNative("/file.txt"), { type: "text", data: "x" }),
    );

    await fs.delete(QualifiedPath.fromNative("/file.txt"));

    expect(await fs.stat(QualifiedPath.fromNative("/file.txt"))).toEqual({ exists: false });
  });

  it("rejects with fs:directory-not-empty for a non-empty directory", async () => {
    const fs = build((builder) => {
      builder.dir(QualifiedPath.fromNative("/dir"));
      builder.file(QualifiedPath.fromNative("/dir/child.txt"), { type: "text", data: "x" });
    });

    const error = await fsError(fs.delete(QualifiedPath.fromNative("/dir")));
    assert(error.data.kind === "fs:directory-not-empty");
    expect(error.data.path).toBe("native:///dir");
  });

  it("removes an empty directory", async () => {
    const fs = build((builder) => builder.dir(QualifiedPath.fromNative("/dir")));

    await fs.delete(QualifiedPath.fromNative("/dir"));

    expect(await fs.stat(QualifiedPath.fromNative("/dir"))).toEqual({ exists: false });
  });

  it("rejects with fs:not-found for a missing path", async () => {
    const fs = build(() => undefined);

    const error = await fsError(fs.delete(QualifiedPath.fromNative("/missing.txt")));
    expect(error.data.kind).toBe("fs:not-found");
  });

  it("removes a symlink itself, not its target", async () => {
    const fs = build((builder) => {
      builder.file(QualifiedPath.fromNative("/target/data.txt"), { type: "text", data: "hello" });
      seedLink(
        builder,
        QualifiedPath.fromNative("/link"),
        QualifiedPath.fromNative("/target/data.txt"),
      );
    });

    await fs.delete(QualifiedPath.fromNative("/link"));

    expect(await fs.stat(QualifiedPath.fromNative("/link"))).toEqual({ exists: false });
    expect(decode(await fs.readFile(QualifiedPath.fromNative("/target/data.txt")))).toBe("hello");
  });
});

describe("InMemoryFS.deleteRecursive", () => {
  it("removes a whole subtree", async () => {
    const fs = build((builder) => {
      builder.dir(QualifiedPath.fromNative("/dir"));
      builder.file(QualifiedPath.fromNative("/dir/data.txt"), { type: "text", data: "x" });
      builder.dir(QualifiedPath.fromNative("/dir/nested"));
      builder.file(QualifiedPath.fromNative("/dir/nested/deep.txt"), { type: "text", data: "x" });
      builder.file(QualifiedPath.fromNative("/other.txt"), { type: "text", data: "x" });
    });

    await fs.deleteRecursive(QualifiedPath.fromNative("/dir"));

    expect(await fs.stat(QualifiedPath.fromNative("/dir"))).toEqual({ exists: false });
    expect(await fs.stat(QualifiedPath.fromNative("/dir/data.txt"))).toEqual({ exists: false });
    expect(await fs.stat(QualifiedPath.fromNative("/dir/nested/deep.txt"))).toEqual({
      exists: false,
    });
    expect(decode(await fs.readFile(QualifiedPath.fromNative("/other.txt")))).toBe("x");
  });

  it("removes a single file", async () => {
    const fs = build((builder) =>
      builder.file(QualifiedPath.fromNative("/file.txt"), { type: "text", data: "x" }),
    );

    await fs.deleteRecursive(QualifiedPath.fromNative("/file.txt"));

    expect(await fs.stat(QualifiedPath.fromNative("/file.txt"))).toEqual({ exists: false });
  });

  it("rejects with fs:not-found for a missing path", async () => {
    const fs = build(() => undefined);

    const error = await fsError(fs.deleteRecursive(QualifiedPath.fromNative("/missing")));
    expect(error.data.kind).toBe("fs:not-found");
  });

  it("rejects with fs:invalid-path for a store root", async () => {
    const fs = build((builder) => builder.dir(QualifiedPath.fromNative("/")));

    const error = await fsError(fs.deleteRecursive(QualifiedPath.fromNative("/")));
    expect(error.data.kind).toBe("fs:invalid-path");
  });

  it("removes a symlink itself, not its target", async () => {
    const fs = build((builder) => {
      builder.file(QualifiedPath.fromNative("/target/data.txt"), { type: "text", data: "hello" });
      seedLink(
        builder,
        QualifiedPath.fromNative("/link"),
        QualifiedPath.fromNative("/target/data.txt"),
      );
    });

    await fs.deleteRecursive(QualifiedPath.fromNative("/link"));

    expect(await fs.stat(QualifiedPath.fromNative("/link"))).toEqual({ exists: false });
    expect(decode(await fs.readFile(QualifiedPath.fromNative("/target/data.txt")))).toBe("hello");
  });
});

/** The modified and access time of every path, as ISO strings, keyed by path. */
async function timesByPath(
  fs: InMemoryFS,
  paths: string[],
): Promise<Record<string, { modified: string; accessed: string }>> {
  const statuses = await Promise.all(paths.map((path) => fs.stat(QualifiedPath.fromNative(path))));

  return Object.fromEntries(
    paths.map((path, index) => {
      const status = statuses[index];
      assert(status?.exists === true, `${path} should exist`);
      return [
        path,
        { modified: status.modifiedTime.toString(), accessed: status.accessTime.toString() },
      ];
    }),
  );
}

describe("InMemoryFS.copy", () => {
  it("copies a file", async () => {
    const fs = build((builder) =>
      builder.file(QualifiedPath.fromNative("/source.txt"), { type: "text", data: "hello" }),
    );

    await fs.copy(QualifiedPath.fromNative("/source.txt"), QualifiedPath.fromNative("/dest.txt"));

    expect(decode(await fs.readFile(QualifiedPath.fromNative("/source.txt")))).toBe("hello");
    expect(decode(await fs.readFile(QualifiedPath.fromNative("/dest.txt")))).toBe("hello");
  });

  it("deep-clones directories with fresh nodes and copied contents", async () => {
    const builder = new Builder();
    builder.file(QualifiedPath.fromNative("/src/Dir/File.TXT"), { type: "text", data: "one" });
    const fs = builder.build();

    await fs.copy(QualifiedPath.fromNative("/src"), QualifiedPath.fromNative("/dst"));

    expect(decode(await fs.readFile(QualifiedPath.fromNative("/dst/Dir/File.TXT")))).toBe("one");

    await fs.writeFile(QualifiedPath.fromNative("/src/Dir/File.TXT"), encode("changed"));
    expect(decode(await fs.readFile(QualifiedPath.fromNative("/dst/Dir/File.TXT")))).toBe("one");

    const sourceLookup = builder.store.lookup(QualifiedPath.fromNative("/src/Dir/File.TXT"));
    assert(sourceLookup.ok);
    const targetLookup = builder.store.lookup(QualifiedPath.fromNative("/dst/Dir/File.TXT"));
    assert(targetLookup.ok);
    const sourceNode = sourceLookup.node;
    const targetNode = targetLookup.node;
    assert(sourceNode.type === "file");
    assert(targetNode.type === "file");
    expect(targetNode).not.toBe(sourceNode);
    expect(targetNode.id).not.toBe(sourceNode.id);
  });

  it("rejects with fs:not-found for a missing source", async () => {
    const fs = build(() => undefined);

    const error = await fsError(
      fs.copy(QualifiedPath.fromNative("/missing.txt"), QualifiedPath.fromNative("/dest.txt")),
    );
    expect(error.data.kind).toBe("fs:not-found");
  });

  it("rejects with fs:already-exists for an occupied target", async () => {
    const fs = build((builder) => {
      builder.file(QualifiedPath.fromNative("/source.txt"), { type: "text", data: "one" });
      builder.file(QualifiedPath.fromNative("/dest.txt"), { type: "text", data: "two" });
    });

    const error = await fsError(
      fs.copy(QualifiedPath.fromNative("/source.txt"), QualifiedPath.fromNative("/dest.txt")),
    );
    expect(error.data.kind).toBe("fs:already-exists");
    expect(decode(await fs.readFile(QualifiedPath.fromNative("/dest.txt")))).toBe("two");
  });

  it("replaces an occupied target with overwrite", async () => {
    const fs = build((builder) => {
      builder.file(QualifiedPath.fromNative("/source.txt"), { type: "text", data: "one" });
      builder.file(QualifiedPath.fromNative("/dest.txt"), { type: "text", data: "two" });
    });

    await fs.copy(QualifiedPath.fromNative("/source.txt"), QualifiedPath.fromNative("/dest.txt"), {
      overwrite: true,
    });

    expect(decode(await fs.readFile(QualifiedPath.fromNative("/dest.txt")))).toBe("one");
  });

  it("replaces an occupied directory wholesale with overwrite", async () => {
    const fs = build((builder) => {
      builder.dir(QualifiedPath.fromNative("/src"));
      builder.file(QualifiedPath.fromNative("/src/data.txt"), { type: "text", data: "one" });
      builder.dir(QualifiedPath.fromNative("/dst"));
      builder.file(QualifiedPath.fromNative("/dst/old.txt"), { type: "text", data: "two" });
    });

    await fs.copy(QualifiedPath.fromNative("/src"), QualifiedPath.fromNative("/dst"), {
      overwrite: true,
    });

    expect(decode(await fs.readFile(QualifiedPath.fromNative("/dst/data.txt")))).toBe("one");
    expect(await fs.stat(QualifiedPath.fromNative("/dst/old.txt"))).toEqual({ exists: false });
  });

  it("copies the target of a symlink source", async () => {
    const fs = build((builder) => {
      builder.file(QualifiedPath.fromNative("/target/data.txt"), { type: "text", data: "hello" });
      seedLink(
        builder,
        QualifiedPath.fromNative("/link"),
        QualifiedPath.fromNative("/target/data.txt"),
      );
    });

    await fs.copy(QualifiedPath.fromNative("/link"), QualifiedPath.fromNative("/copy.txt"));

    expect(decode(await fs.readFile(QualifiedPath.fromNative("/copy.txt")))).toBe("hello");
  });

  describe("timestamps", () => {
    const sourceTime = Temporal.Instant.from("2020-05-05T05:05:05.123Z");

    // Seeds /src/sub/data.txt with a distinctive modification time, and gives
    // the directories the same one so both entry types can be told apart from "fresh".
    function seed(): { builder: Builder; fs: InMemoryFS } {
      const times = { modifiedTime: sourceTime, accessTime: sourceTime };
      const builder = new Builder();
      builder
        .dir(QualifiedPath.fromNative("/src"), times)
        .dir(QualifiedPath.fromNative("/src/sub"), times)
        .file(QualifiedPath.fromNative("/src/sub/data.txt"), { type: "text", data: "x" }, times);

      return { builder, fs: builder.build() };
    }

    const copied = ["/dst", "/dst/sub", "/dst/sub/data.txt"];

    it("gives the copy fresh times when preserveModifiedTime is omitted", async () => {
      const { fs } = seed();

      await fs.copy(QualifiedPath.fromNative("/src"), QualifiedPath.fromNative("/dst"), {
        overwrite: false,
      });

      const fresh = { modified: TimeSeed.toString(), accessed: TimeSeed.toString() };
      expect(await timesByPath(fs, copied)).toEqual({
        "/dst": fresh,
        "/dst/sub": fresh,
        "/dst/sub/data.txt": fresh,
      });
    });

    it("keeps only the modification time of files and directories with preserveModifiedTime", async () => {
      const { fs } = seed();

      await fs.copy(QualifiedPath.fromNative("/src"), QualifiedPath.fromNative("/dst"), {
        overwrite: false,
        preserveModifiedTime: true,
      });

      const keptOnlyMtime = { modified: sourceTime.toString(), accessed: TimeSeed.toString() };
      expect(await timesByPath(fs, copied)).toEqual({
        "/dst": keptOnlyMtime,
        "/dst/sub": keptOnlyMtime,
        "/dst/sub/data.txt": keptOnlyMtime,
      });
    });

    it("leaves the source untouched", async () => {
      const { fs } = seed();

      await fs.copy(QualifiedPath.fromNative("/src"), QualifiedPath.fromNative("/dst"), {
        overwrite: false,
        preserveModifiedTime: true,
      });

      expect(await timesByPath(fs, ["/src/sub/data.txt"])).toEqual({
        "/src/sub/data.txt": { modified: sourceTime.toString(), accessed: sourceTime.toString() },
      });
    });
  });
});

describe("InMemoryFS.setModifiedTime", () => {
  const newTime = Temporal.Instant.from("2010-10-10T10:10:10.789Z");

  function seeded(): InMemoryFS {
    return build((builder) =>
      builder.file(QualifiedPath.fromNative("/dir/a.txt"), { type: "text", data: "x" }),
    );
  }

  it("sets the modification time of a file and leaves its access time alone", async () => {
    const fs = seeded();

    await fs.setModifiedTime(QualifiedPath.fromNative("/dir/a.txt"), newTime);

    expect(await timesByPath(fs, ["/dir/a.txt"])).toEqual({
      "/dir/a.txt": { modified: newTime.toString(), accessed: TimeSeed.toString() },
    });
  });

  it("sets the modification time of a directory", async () => {
    const fs = seeded();

    await fs.setModifiedTime(QualifiedPath.fromNative("/dir"), newTime);

    expect(await timesByPath(fs, ["/dir"])).toEqual({
      "/dir": { modified: newTime.toString(), accessed: TimeSeed.toString() },
    });
  });

  it("drops anything finer than a millisecond", async () => {
    const fs = seeded();

    await fs.setModifiedTime(
      QualifiedPath.fromNative("/dir/a.txt"),
      Temporal.Instant.from("2010-10-10T10:10:10.789654321Z"),
    );

    expect((await timesByPath(fs, ["/dir/a.txt"]))["/dir/a.txt"]?.modified).toBe(
      newTime.toString(),
    );
  });

  it("rejects with fs:not-found for a missing path", async () => {
    const fs = seeded();

    const error = await fsError(
      fs.setModifiedTime(QualifiedPath.fromNative("/dir/missing.txt"), newTime),
    );

    expect(error.data.kind).toBe("fs:not-found");
  });
});

/** All four times of the entry at `path`. */
async function allTimes(fs: InMemoryFS, path: string): Promise<StatusTime> {
  const status = await fs.stat(QualifiedPath.fromNative(path));
  assert(status.exists, `${path} should exist`);
  const { accessTime, modifiedTime, changeTime, creationTime } = status;
  return { accessTime, modifiedTime, changeTime, creationTime };
}

describe("InMemoryFS.changeClock", () => {
  const later = Temporal.Instant.from("2030-01-01T00:00:00Z");

  it("starts at the time seed", () => {
    const fs = build(() => undefined);

    expect(fs.now).toBe(TimeSeed);
  });

  it("moves relative to the current time with by", () => {
    const fs = build(() => undefined);

    fs.changeClock({ by: { seconds: 5 } });
    fs.changeClock({ by: { seconds: 5 } });

    expect(fs.now).toEqual(TimeSeed.add({ seconds: 10 }));
  });

  it("sets the clock to an instant with to", () => {
    const fs = build(() => undefined);
    fs.changeClock({ by: { seconds: 5 } });

    fs.changeClock({ to: later });

    expect(fs.now).toBe(later);
  });

  it("can move backwards", () => {
    const fs = build(() => undefined);
    fs.changeClock({ to: later });

    fs.changeClock({ by: { hours: -1 } });
    expect(fs.now).toEqual(later.subtract({ hours: 1 }));

    fs.changeClock({ to: TimeSeed });
    expect(fs.now).toBe(TimeSeed);
  });

  it("doesn't allow both to and by", () => {
    expectTypeOf<{ to: Temporal.Instant; by: Temporal.DurationLike }>().not.toExtend<ClockChange>();
  });

  it("stamps a new file with the clock", async () => {
    const fs = build((builder) => builder.dir(QualifiedPath.fromNative("/dir")));
    fs.changeClock({ to: later });

    await fs.writeFile(QualifiedPath.fromNative("/dir/a.txt"), new Uint8Array([1]));

    expect(await allTimes(fs, "/dir/a.txt")).toEqual({
      accessTime: later,
      modifiedTime: later,
      changeTime: later,
      creationTime: later,
    });
  });

  it("stamps a created directory, and its missing parents, with the clock", async () => {
    const fs = build((builder) => builder.dir(QualifiedPath.fromNative("/existing")));
    fs.changeClock({ to: later });

    await fs.createDirectory(QualifiedPath.fromNative("/a/b"));

    expect((await allTimes(fs, "/a")).creationTime).toBe(later);
    expect((await allTimes(fs, "/a/b")).creationTime).toBe(later);
    expect((await allTimes(fs, "/existing")).creationTime).toBe(TimeSeed);
  });

  it("moves only the modification and change time when a file is overwritten", async () => {
    const fs = build((builder) =>
      builder.file(QualifiedPath.fromNative("/a.txt"), { type: "text", data: "x" }),
    );
    fs.changeClock({ to: later });

    await fs.writeFile(QualifiedPath.fromNative("/a.txt"), new Uint8Array([2]));

    expect(await allTimes(fs, "/a.txt")).toEqual({
      accessTime: TimeSeed,
      modifiedTime: later,
      changeTime: later,
      creationTime: TimeSeed,
    });
  });

  it("moves only the modification and change time when a write stream truncates a file", async () => {
    const fs = build((builder) =>
      builder.file(QualifiedPath.fromNative("/a.txt"), { type: "text", data: "x" }),
    );
    fs.changeClock({ to: later });

    await fs.createStream(QualifiedPath.fromNative("/a.txt"), "w");

    expect(await allTimes(fs, "/a.txt")).toEqual({
      accessTime: TimeSeed,
      modifiedTime: later,
      changeTime: later,
      creationTime: TimeSeed,
    });
  });

  it("stamps a copy with the clock, keeping only the mtime with preserveModifiedTime", async () => {
    const fs = build((builder) =>
      builder.file(QualifiedPath.fromNative("/a.txt"), { type: "text", data: "x" }),
    );
    fs.changeClock({ to: later });

    await fs.copy(QualifiedPath.fromNative("/a.txt"), QualifiedPath.fromNative("/plain.txt"));
    await fs.copy(QualifiedPath.fromNative("/a.txt"), QualifiedPath.fromNative("/kept.txt"), {
      overwrite: false,
      preserveModifiedTime: true,
    });

    const fresh = { accessTime: later, changeTime: later, creationTime: later };
    expect(await allTimes(fs, "/plain.txt")).toEqual({ ...fresh, modifiedTime: later });
    expect(await allTimes(fs, "/kept.txt")).toEqual({ ...fresh, modifiedTime: TimeSeed });
  });

  it("stamps a created symlink with the clock", async () => {
    const fs = build((builder) => builder.dir(QualifiedPath.fromNative("/existing")));
    fs.changeClock({ to: later });

    await fs.createLink(
      QualifiedPath.fromNative("/existing"),
      QualifiedPath.fromNative("/link"),
      "symlink",
    );

    const status = await fs.stat(QualifiedPath.fromNative("/link"), { parseSymLink: true });
    assert(status.exists && status.isSymLink);
    expect(status.symLinkData).toEqual({
      accessTime: later,
      modifiedTime: later,
      changeTime: later,
      creationTime: later,
    });
  });

  it("moves the change time when the modification time is set", async () => {
    const fs = build((builder) =>
      builder.file(QualifiedPath.fromNative("/a.txt"), { type: "text", data: "x" }),
    );
    fs.changeClock({ to: later });
    const modified = Temporal.Instant.from("2010-10-10T10:10:10.789Z");

    await fs.setModifiedTime(QualifiedPath.fromNative("/a.txt"), modified);

    expect(await allTimes(fs, "/a.txt")).toEqual({
      accessTime: TimeSeed,
      modifiedTime: modified,
      changeTime: later,
      creationTime: TimeSeed,
    });
  });
});

describe("InMemoryFS parent directory times", () => {
  const later = Temporal.Instant.from("2030-01-01T00:00:00Z");
  const seedTimes = {
    accessTime: TimeSeed,
    modifiedTime: TimeSeed,
    changeTime: TimeSeed,
    creationTime: TimeSeed,
  };
  // A directory whose entries changed: only the modification and change time move.
  const touched = { ...seedTimes, modifiedTime: later, changeTime: later };

  /** /a/f.txt, /a/sub and the empty /b, with the clock moved to `later` afterwards. */
  function seeded(): InMemoryFS {
    const fs = build((builder) =>
      builder
        .file(QualifiedPath.fromNative("/a/f.txt"), { type: "text", data: "x" })
        .dir(QualifiedPath.fromNative("/a/sub"))
        .dir(QualifiedPath.fromNative("/b")),
    );
    fs.changeClock({ to: later });
    return fs;
  }

  it("isn't changed by seeding through the builder", async () => {
    const fs = build((builder) =>
      builder
        .dir(QualifiedPath.fromNative("/a"), { modifiedTime: later })
        .file(QualifiedPath.fromNative("/a/f.txt"), { type: "text", data: "x" })
        .dir(QualifiedPath.fromNative("/a/sub")),
    );

    expect((await allTimes(fs, "/a")).modifiedTime).toBe(later);
  });

  it("changes when a file is created by writeFile, but not when it is overwritten", async () => {
    const fs = seeded();

    await fs.writeFile(QualifiedPath.fromNative("/a/f.txt"), new Uint8Array([1]));
    expect(await allTimes(fs, "/a")).toEqual(seedTimes);

    await fs.writeFile(QualifiedPath.fromNative("/a/new.txt"), new Uint8Array([1]));
    expect(await allTimes(fs, "/a")).toEqual(touched);
  });

  it("changes when a file is created by a write stream, but not when it is truncated", async () => {
    const fs = seeded();

    await fs.createStream(QualifiedPath.fromNative("/a/f.txt"), "w");
    expect(await allTimes(fs, "/a")).toEqual(seedTimes);

    await fs.createStream(QualifiedPath.fromNative("/a/new.txt"), "w");
    expect(await allTimes(fs, "/a")).toEqual(touched);
  });

  it("changes only the directory that gained the first new directory on createDirectory", async () => {
    const fs = seeded();

    await fs.createDirectory(QualifiedPath.fromNative("/a/sub"));
    expect(await allTimes(fs, "/a")).toEqual(seedTimes);

    await fs.createDirectory(QualifiedPath.fromNative("/b/x/y"));
    expect(await allTimes(fs, "/b")).toEqual(touched);
    // The new directories are created already holding their contents.
    expect((await allTimes(fs, "/b/x")).modifiedTime).toBe(later);
  });

  it("changes when an entry is deleted", async () => {
    const fs = seeded();

    await fs.delete(QualifiedPath.fromNative("/a/f.txt"));

    expect(await allTimes(fs, "/a")).toEqual(touched);
  });

  it("changes when a directory is deleted recursively", async () => {
    const fs = seeded();

    await fs.deleteRecursive(QualifiedPath.fromNative("/a/sub"));

    expect(await allTimes(fs, "/a")).toEqual(touched);
  });

  it("changes when an entry is renamed within its directory", async () => {
    const fs = seeded();

    await fs.move(QualifiedPath.fromNative("/a/f.txt"), QualifiedPath.fromNative("/a/g.txt"));

    expect(await allTimes(fs, "/a")).toEqual(touched);
    expect(await allTimes(fs, "/b")).toEqual(seedTimes);
  });

  it("changes both directories when an entry is moved to another one", async () => {
    const fs = seeded();

    await fs.move(QualifiedPath.fromNative("/a/f.txt"), QualifiedPath.fromNative("/b/f.txt"));

    expect(await allTimes(fs, "/a")).toEqual(touched);
    expect(await allTimes(fs, "/b")).toEqual(touched);
  });

  it("doesn't change anything when a move fails", async () => {
    const fs = seeded();
    await fs.writeFile(QualifiedPath.fromNative("/b/f.txt"), new Uint8Array([1]));
    fs.changeClock({ by: { hours: 1 } });

    await fsError(
      fs.move(QualifiedPath.fromNative("/a/f.txt"), QualifiedPath.fromNative("/b/f.txt"), {
        overwrite: false,
      }),
    );

    expect((await allTimes(fs, "/a")).modifiedTime).toBe(TimeSeed);
    expect((await allTimes(fs, "/b")).modifiedTime).toBe(later);
  });

  it("changes the target's directory on copy, but not the source's", async () => {
    const fs = seeded();

    await fs.copy(QualifiedPath.fromNative("/a/f.txt"), QualifiedPath.fromNative("/b/copy.txt"));

    expect(await allTimes(fs, "/b")).toEqual(touched);
    expect(await allTimes(fs, "/a")).toEqual(seedTimes);
  });

  it("changes the directory when copy replaces an existing file", async () => {
    const fs = seeded();
    await fs.copy(QualifiedPath.fromNative("/a/f.txt"), QualifiedPath.fromNative("/b/copy.txt"));
    fs.changeClock({ by: { hours: 1 } });

    await fs.copy(QualifiedPath.fromNative("/a/f.txt"), QualifiedPath.fromNative("/b/copy.txt"), {
      overwrite: true,
    });

    expect((await allTimes(fs, "/b")).modifiedTime).toEqual(later.add({ hours: 1 }));
  });

  it("doesn't change the parent when copy goes into an existing directory", async () => {
    const fs = seeded();

    await fs.copy(QualifiedPath.fromNative("/a/sub"), QualifiedPath.fromNative("/b"), {
      overwrite: true,
    });

    expect(await allTimes(fs, "/")).toEqual(seedTimes);
  });

  it("changes the directory a symlink or hardlink is created in, not the source's", async () => {
    const fs = seeded();

    await fs.createLink(
      QualifiedPath.fromNative("/a/f.txt"),
      QualifiedPath.fromNative("/b/hard"),
      "hardlink",
    );
    fs.changeClock({ by: { hours: 1 } });
    await fs.createLink(
      QualifiedPath.fromNative("/a/f.txt"),
      QualifiedPath.fromNative("/b/soft"),
      "symlink",
    );

    expect((await allTimes(fs, "/b")).modifiedTime).toEqual(later.add({ hours: 1 }));
    expect(await allTimes(fs, "/a")).toEqual(seedTimes);
  });

  it("isn't changed by setModifiedTime on an entry inside it", async () => {
    const fs = seeded();

    await fs.setModifiedTime(
      QualifiedPath.fromNative("/a/f.txt"),
      Temporal.Instant.from("2010-10-10T10:10:10Z"),
    );

    expect(await allTimes(fs, "/a")).toEqual(seedTimes);
  });
});

describe("InMemoryFS hardlink and write stream times", () => {
  const later = Temporal.Instant.from("2030-01-01T00:00:00Z");
  const seedTimes = {
    accessTime: TimeSeed,
    modifiedTime: TimeSeed,
    changeTime: TimeSeed,
    creationTime: TimeSeed,
  };

  it("changes the change time of the source when a hardlink is created", async () => {
    const fs = build((builder) =>
      builder.file(QualifiedPath.fromNative("/f.txt"), { type: "text", data: "x" }),
    );
    fs.changeClock({ to: later });

    await fs.createLink(
      QualifiedPath.fromNative("/f.txt"),
      QualifiedPath.fromNative("/hard"),
      "hardlink",
    );

    const expected = { ...seedTimes, changeTime: later };
    expect(await allTimes(fs, "/f.txt")).toEqual(expected);
    // both names are the same entry
    expect(await allTimes(fs, "/hard")).toEqual(expected);
  });

  it("doesn't change the times of the source when a symlink is created", async () => {
    const fs = build((builder) =>
      builder.file(QualifiedPath.fromNative("/f.txt"), { type: "text", data: "x" }),
    );
    fs.changeClock({ to: later });

    await fs.createLink(
      QualifiedPath.fromNative("/f.txt"),
      QualifiedPath.fromNative("/soft"),
      "symlink",
    );

    expect(await allTimes(fs, "/f.txt")).toEqual(seedTimes);
  });

  it("doesn't change the change time when a hardlink can't be created", async () => {
    const fs = build((builder) =>
      builder
        .file(QualifiedPath.fromNative("/f.txt"), { type: "text", data: "x" })
        .file(QualifiedPath.fromNative("/taken"), { type: "text", data: "y" }),
    );
    fs.changeClock({ to: later });

    await fsError(
      fs.createLink(
        QualifiedPath.fromNative("/f.txt"),
        QualifiedPath.fromNative("/taken"),
        "hardlink",
      ),
    );

    expect(await allTimes(fs, "/f.txt")).toEqual(seedTimes);
  });

  it("stamps the file with the clock at every write, not only when the stream is opened", async () => {
    const fs = build((builder) =>
      builder.file(QualifiedPath.fromNative("/f.txt"), { type: "text", data: "x" }),
    );
    const stream = await fs.createStream(QualifiedPath.fromNative("/f.txt"), "w");
    const writer = stream.getWriter();
    expect((await allTimes(fs, "/f.txt")).modifiedTime).toBe(TimeSeed);

    fs.changeClock({ to: later });
    await writer.write(new Uint8Array([1]));
    expect(await allTimes(fs, "/f.txt")).toEqual({
      ...seedTimes,
      modifiedTime: later,
      changeTime: later,
    });

    fs.changeClock({ by: { hours: 1 } });
    await writer.write(new Uint8Array([2]));
    expect((await allTimes(fs, "/f.txt")).modifiedTime).toEqual(later.add({ hours: 1 }));
    await writer.close();
  });

  it("doesn't change the times of a file while no write happens on its stream", async () => {
    const fs = build((builder) =>
      builder.file(QualifiedPath.fromNative("/f.txt"), { type: "text", data: "x" }),
    );
    const stream = await fs.createStream(QualifiedPath.fromNative("/f.txt"), "w");

    fs.changeClock({ to: later });
    await stream.getWriter().close();

    expect((await allTimes(fs, "/f.txt")).modifiedTime).toBe(TimeSeed);
  });
});

describe("InMemoryFS.move times", () => {
  const later = Temporal.Instant.from("2030-01-01T00:00:00Z");
  const seedTimes = {
    accessTime: TimeSeed,
    modifiedTime: TimeSeed,
    changeTime: TimeSeed,
    creationTime: TimeSeed,
  };
  // A moved entry only gets a new change time.
  const moved = { ...seedTimes, changeTime: later };

  /** /a/f.txt, /a/sub/inner.txt and the empty /b, with the clock moved to `later` afterwards. */
  function seeded(): InMemoryFS {
    const fs = build((builder) =>
      builder
        .file(QualifiedPath.fromNative("/a/f.txt"), { type: "text", data: "x" })
        .file(QualifiedPath.fromNative("/a/sub/inner.txt"), { type: "text", data: "y" })
        .dir(QualifiedPath.fromNative("/b")),
    );
    fs.changeClock({ to: later });
    return fs;
  }

  it("only changes the change time of a file renamed within its directory", async () => {
    const fs = seeded();

    await fs.move(QualifiedPath.fromNative("/a/f.txt"), QualifiedPath.fromNative("/a/g.txt"));

    expect(await allTimes(fs, "/a/g.txt")).toEqual(moved);
  });

  it("only changes the change time of a file moved to another directory", async () => {
    const fs = seeded();

    await fs.move(QualifiedPath.fromNative("/a/f.txt"), QualifiedPath.fromNative("/b/f.txt"));

    expect(await allTimes(fs, "/b/f.txt")).toEqual(moved);
  });

  it("changes the change time of a moved directory, but nothing inside it", async () => {
    const fs = seeded();

    await fs.move(QualifiedPath.fromNative("/a/sub"), QualifiedPath.fromNative("/b/sub"));

    expect(await allTimes(fs, "/b/sub")).toEqual(moved);
    expect(await allTimes(fs, "/b/sub/inner.txt")).toEqual(seedTimes);
  });

  it("changes the change time of a moved symlink", async () => {
    const fs = seeded();
    await fs.createLink(
      QualifiedPath.fromNative("/a/f.txt"),
      QualifiedPath.fromNative("/a/link"),
      "symlink",
    );
    fs.changeClock({ by: { hours: 1 } });

    await fs.move(QualifiedPath.fromNative("/a/link"), QualifiedPath.fromNative("/b/link"));

    const status = await fs.stat(QualifiedPath.fromNative("/b/link"), { parseSymLink: true });
    assert(status.exists && status.isSymLink);
    expect(status.symLinkData.changeTime).toEqual(later.add({ hours: 1 }));
    expect(status.symLinkData.modifiedTime).toBe(later);
  });

  it("changes the change time of the replaced target's new entry when overwriting", async () => {
    const fs = seeded();
    await fs.writeFile(QualifiedPath.fromNative("/b/f.txt"), new Uint8Array([1]));
    fs.changeClock({ by: { hours: 1 } });

    await fs.move(QualifiedPath.fromNative("/a/f.txt"), QualifiedPath.fromNative("/b/f.txt"), {
      overwrite: true,
    });

    expect(await allTimes(fs, "/b/f.txt")).toEqual({
      ...seedTimes,
      changeTime: later.add({ hours: 1 }),
    });
  });

  it("doesn't change the change time when the move fails", async () => {
    const fs = seeded();
    await fs.writeFile(QualifiedPath.fromNative("/b/f.txt"), new Uint8Array([1]));

    await fsError(
      fs.move(QualifiedPath.fromNative("/a/f.txt"), QualifiedPath.fromNative("/b/f.txt"), {
        overwrite: false,
      }),
    );

    expect(await allTimes(fs, "/a/f.txt")).toEqual(seedTimes);
  });
});

describe("InMemoryFS.move", () => {
  it("moves a file and renames it", async () => {
    const builder = new Builder();
    builder.file(QualifiedPath.fromNative("/one/data.txt"), { type: "text", data: "hello" });
    builder.dir(QualifiedPath.fromNative("/two"));
    const fs = builder.build();

    await fs.move(
      QualifiedPath.fromNative("/one/data.txt"),
      QualifiedPath.fromNative("/two/renamed.txt"),
    );

    expect(await fs.stat(QualifiedPath.fromNative("/one/data.txt"))).toEqual({ exists: false });
    expect(decode(await fs.readFile(QualifiedPath.fromNative("/two/renamed.txt")))).toBe("hello");
    const lookup = builder.store.lookup(QualifiedPath.fromNative("/two/renamed.txt"));
    assert(lookup.ok);
    expect(lookup.node.name).toBe("renamed.txt");
  });

  it("moves a directory with its children", async () => {
    const fs = build((builder) => {
      builder.dir(QualifiedPath.fromNative("/one/sub"));
      builder.file(QualifiedPath.fromNative("/one/sub/data.txt"), { type: "text", data: "x" });
      builder.dir(QualifiedPath.fromNative("/two"));
    });

    await fs.move(QualifiedPath.fromNative("/one/sub"), QualifiedPath.fromNative("/two/sub"));

    expect(await fs.stat(QualifiedPath.fromNative("/one/sub"))).toEqual({ exists: false });
    expect(decode(await fs.readFile(QualifiedPath.fromNative("/two/sub/data.txt")))).toBe("x");
  });

  it("rejects with fs:not-found for a missing source", async () => {
    const fs = build(() => undefined);

    const error = await fsError(
      fs.move(QualifiedPath.fromNative("/missing.txt"), QualifiedPath.fromNative("/dest.txt")),
    );
    expect(error.data.kind).toBe("fs:not-found");
  });

  it("rejects with fs:not-found for a missing target parent", async () => {
    const fs = build((builder) =>
      builder.file(QualifiedPath.fromNative("/source.txt"), { type: "text", data: "one" }),
    );

    const error = await fsError(
      fs.move(
        QualifiedPath.fromNative("/source.txt"),
        QualifiedPath.fromNative("/missing/dest.txt"),
      ),
    );
    expect(error.data.kind).toBe("fs:not-found");
  });

  it("rejects with fs:already-exists for an occupied target", async () => {
    const fs = build((builder) => {
      builder.file(QualifiedPath.fromNative("/one.txt"), { type: "text", data: "one" });
      builder.file(QualifiedPath.fromNative("/two.txt"), { type: "text", data: "two" });
    });

    const error = await fsError(
      fs.move(QualifiedPath.fromNative("/one.txt"), QualifiedPath.fromNative("/two.txt")),
    );
    expect(error.data.kind).toBe("fs:already-exists");
    expect(decode(await fs.readFile(QualifiedPath.fromNative("/one.txt")))).toBe("one");
    expect(decode(await fs.readFile(QualifiedPath.fromNative("/two.txt")))).toBe("two");
  });

  it("replaces an occupied target with overwrite", async () => {
    const fs = build((builder) => {
      builder.file(QualifiedPath.fromNative("/one.txt"), { type: "text", data: "one" });
      builder.file(QualifiedPath.fromNative("/two.txt"), { type: "text", data: "two" });
    });

    await fs.move(QualifiedPath.fromNative("/one.txt"), QualifiedPath.fromNative("/two.txt"), {
      overwrite: true,
    });

    expect(await fs.stat(QualifiedPath.fromNative("/one.txt"))).toEqual({ exists: false });
    expect(decode(await fs.readFile(QualifiedPath.fromNative("/two.txt")))).toBe("one");
  });

  it("moves a symlink itself, not its target", async () => {
    const fs = build((builder) => {
      builder.file(QualifiedPath.fromNative("/target/data.txt"), { type: "text", data: "hello" });
      seedLink(
        builder,
        QualifiedPath.fromNative("/link"),
        QualifiedPath.fromNative("/target/data.txt"),
      );
    });

    await fs.move(QualifiedPath.fromNative("/link"), QualifiedPath.fromNative("/moved.txt"));

    expect(await fs.stat(QualifiedPath.fromNative("/link"))).toEqual({ exists: false });
    const linkStat = await fs.stat(QualifiedPath.fromNative("/moved.txt"), {
      parseSymLink: true,
    });
    assert(linkStat.exists);
    assert(linkStat.isSymLink);
    expect(decode(await fs.readFile(QualifiedPath.fromNative("/moved.txt")))).toBe("hello");
  });

  it("rejects with fs:invalid-path for a store root", async () => {
    const fs = build((builder) => builder.dir(QualifiedPath.fromNative("/")));

    const error = await fsError(
      fs.move(QualifiedPath.fromNative("/"), QualifiedPath.fromNative("/x")),
    );
    expect(error.data.kind).toBe("fs:invalid-path");
  });
});

describe("InMemoryFS.createLink", () => {
  it("hardlinks share identity and content", async () => {
    const builder = new Builder();
    builder.file(QualifiedPath.fromNative("/original/data.txt"), { type: "text", data: "one" });
    builder.dir(QualifiedPath.fromNative("/other"));
    const fs = builder.build();

    await fs.createLink(
      QualifiedPath.fromNative("/original/data.txt"),
      QualifiedPath.fromNative("/other/data.txt"),
      "hardlink",
    );

    const from = builder.store.lookup(QualifiedPath.fromNative("/original/data.txt"));
    assert(from.ok);
    const to = builder.store.lookup(QualifiedPath.fromNative("/other/data.txt"));
    assert(to.ok);
    expect(to.node).toBe(from.node);

    await fs.writeFile(QualifiedPath.fromNative("/other/data.txt"), encode("changed"));
    expect(decode(await fs.readFile(QualifiedPath.fromNative("/original/data.txt")))).toBe(
      "changed",
    );
  });

  it("rejects with fs:not-found for a missing hardlink source", async () => {
    const fs = build(() => undefined);

    const error = await fsError(
      fs.createLink(
        QualifiedPath.fromNative("/missing.txt"),
        QualifiedPath.fromNative("/link.txt"),
        "hardlink",
      ),
    );
    expect(error.data.kind).toBe("fs:not-found");
  });

  it("rejects with fs:already-exists for an occupied target", async () => {
    const fs = build((builder) => {
      builder.file(QualifiedPath.fromNative("/one.txt"), { type: "text", data: "one" });
      builder.file(QualifiedPath.fromNative("/two.txt"), { type: "text", data: "two" });
    });

    const error = await fsError(
      fs.createLink(
        QualifiedPath.fromNative("/one.txt"),
        QualifiedPath.fromNative("/two.txt"),
        "hardlink",
      ),
    );
    expect(error.data.kind).toBe("fs:already-exists");
    expect(decode(await fs.readFile(QualifiedPath.fromNative("/two.txt")))).toBe("two");
  });

  it("rejects with fs:not-found for a missing target parent", async () => {
    const fs = build((builder) =>
      builder.file(QualifiedPath.fromNative("/one.txt"), { type: "text", data: "one" }),
    );

    const error = await fsError(
      fs.createLink(
        QualifiedPath.fromNative("/one.txt"),
        QualifiedPath.fromNative("/missing/link.txt"),
        "hardlink",
      ),
    );
    expect(error.data.kind).toBe("fs:not-found");
  });

  it("creates dangling symlinks", async () => {
    const builder = new Builder();
    builder.dir(QualifiedPath.fromNative("/dir"));
    const fs = builder.build();

    await fs.createLink(
      QualifiedPath.fromNative("/target/missing.txt"),
      QualifiedPath.fromNative("/dir/link"),
      "symlink",
    );

    const link = builder.store.lookup(QualifiedPath.fromNative("/dir/link"), {
      parseSymLink: true,
    });
    assert(link.ok);
    const node = link.node;
    assert(node.type === "symlink");
    expect(node.target.value).toBe("native:///target/missing.txt");

    expect(await fs.stat(QualifiedPath.fromNative("/dir/link"), { parseSymLink: true })).toEqual({
      exists: false,
    });

    const error = await fsError(fs.readFile(QualifiedPath.fromNative("/dir/link")));
    expect(error.data.kind).toBe("fs:not-found");
  });

  it("symlinks resolve their target for reads", async () => {
    const fs = build((builder) => {
      builder.file(QualifiedPath.fromNative("/target/data.txt"), { type: "text", data: "hello" });
      builder.dir(QualifiedPath.fromNative("/dir"));
    });

    await fs.createLink(
      QualifiedPath.fromNative("/target/data.txt"),
      QualifiedPath.fromNative("/dir/link"),
      "symlink",
    );

    expect(decode(await fs.readFile(QualifiedPath.fromNative("/dir/link")))).toBe("hello");
    const stat = await fs.stat(QualifiedPath.fromNative("/dir/link"));
    assert(stat.exists);
    assert(stat.isFile);
    expect(stat.isSymLink).toBe(false);
  });

  it("rejects with fs:already-exists for an occupied symlink target", async () => {
    const fs = build((builder) => {
      builder.file(QualifiedPath.fromNative("/one.txt"), { type: "text", data: "one" });
      builder.file(QualifiedPath.fromNative("/two.txt"), { type: "text", data: "two" });
    });

    const error = await fsError(
      fs.createLink(
        QualifiedPath.fromNative("/one.txt"),
        QualifiedPath.fromNative("/two.txt"),
        "symlink",
      ),
    );
    expect(error.data.kind).toBe("fs:already-exists");
    expect(decode(await fs.readFile(QualifiedPath.fromNative("/two.txt")))).toBe("two");
  });
});

describe("InMemoryFS.enumerateDirectory", () => {
  it("yields every direct child", async () => {
    const fs = build((builder) => {
      builder.file(QualifiedPath.fromNative("/dir/data.txt"), { type: "text", data: "x" });
      builder.file(QualifiedPath.fromNative("/dir/other.bin"), { type: "text", data: "x" });
      builder.dir(QualifiedPath.fromNative("/dir/sub"));
    });

    const iterator = await fs.enumerateDirectory(QualifiedPath.fromNative("/dir"));
    const paths = await collect(iterator);

    expect(paths.map((path) => path.value).toSorted()).toEqual([
      "native:///dir/data.txt",
      "native:///dir/other.bin",
      "native:///dir/sub",
    ]);
  });

  it("filters by types", async () => {
    const fs = build((builder) => {
      builder.file(QualifiedPath.fromNative("/dir/data.txt"), { type: "text", data: "x" });
      builder.dir(QualifiedPath.fromNative("/dir/sub"));
    });

    const files = await collect(
      await fs.enumerateDirectory(QualifiedPath.fromNative("/dir"), { types: "files" }),
    );
    expect(files.map((path) => path.value)).toEqual(["native:///dir/data.txt"]);

    const directories = await collect(
      await fs.enumerateDirectory(QualifiedPath.fromNative("/dir"), { types: "directories" }),
    );
    expect(directories.map((path) => path.value)).toEqual(["native:///dir/sub"]);
  });

  it("excludes symlinks from both types filters", async () => {
    const fs = build((builder) => {
      builder.file(QualifiedPath.fromNative("/dir/data.txt"), { type: "text", data: "x" });
      builder.dir(QualifiedPath.fromNative("/dir/sub"));
      seedLink(
        builder,
        QualifiedPath.fromNative("/dir/link"),
        QualifiedPath.fromNative("/dir/data.txt"),
      );
    });

    const files = await collect(
      await fs.enumerateDirectory(QualifiedPath.fromNative("/dir"), { types: "files" }),
    );
    expect(files.map((path) => path.value)).toEqual(["native:///dir/data.txt"]);

    const directories = await collect(
      await fs.enumerateDirectory(QualifiedPath.fromNative("/dir"), { types: "directories" }),
    );
    expect(directories.map((path) => path.value)).toEqual(["native:///dir/sub"]);
  });

  it("matches include against the full path value", async () => {
    const fs = build((builder) => {
      builder.file(QualifiedPath.fromNative("/dir/data.txt"), { type: "text", data: "x" });
      builder.file(QualifiedPath.fromNative("/dir/other.bin"), { type: "text", data: "x" });
      builder.dir(QualifiedPath.fromNative("/dir/sub"));
    });

    const iterator = await fs.enumerateDirectory(QualifiedPath.fromNative("/dir"), {
      include: "*data.txt",
    });
    const paths = await collect(iterator);

    expect(paths.map((path) => path.value)).toEqual(["native:///dir/data.txt"]);
  });

  it("matches exclude against the full path value", async () => {
    const fs = build((builder) => {
      builder.file(QualifiedPath.fromNative("/dir/data.txt"), { type: "text", data: "x" });
      builder.file(QualifiedPath.fromNative("/dir/other.bin"), { type: "text", data: "x" });
      builder.dir(QualifiedPath.fromNative("/dir/sub"));
    });

    const iterator = await fs.enumerateDirectory(QualifiedPath.fromNative("/dir"), {
      exclude: "*.txt",
    });
    const paths = await collect(iterator);

    expect(paths.map((path) => path.value).toSorted()).toEqual([
      "native:///dir/other.bin",
      "native:///dir/sub",
    ]);
  });

  it("yields descendants after their directory in pre-order", async () => {
    const fs = build((builder) => {
      builder.file(QualifiedPath.fromNative("/root/a.txt"), { type: "text", data: "x" });
      builder.dir(QualifiedPath.fromNative("/root/sub"));
      builder.file(QualifiedPath.fromNative("/root/sub/b.txt"), { type: "text", data: "x" });
      builder.file(QualifiedPath.fromNative("/root/c.txt"), { type: "text", data: "x" });
    });

    const iterator = await fs.enumerateDirectory(QualifiedPath.fromNative("/root"), {
      recursive: true,
    });
    const paths = await collect(iterator);

    expect(paths.map((path) => path.value).toSorted()).toEqual([
      "native:///root/a.txt",
      "native:///root/c.txt",
      "native:///root/sub",
      "native:///root/sub/b.txt",
    ]);

    const positions = new Map(paths.map((path, index) => [path.value, index]));
    const subIndex = positions.get("native:///root/sub");
    const childIndex = positions.get("native:///root/sub/b.txt");
    assert(subIndex !== undefined);
    assert(childIndex !== undefined);
    expect(childIndex).toBeGreaterThan(subIndex);
  });

  it("descends include-mismatched directories when recursive", async () => {
    const fs = build((builder) => {
      builder.file(QualifiedPath.fromNative("/root/data.txt"), { type: "text", data: "x" });
      builder.dir(QualifiedPath.fromNative("/root/sub"));
      builder.file(QualifiedPath.fromNative("/root/sub/more.txt"), { type: "text", data: "x" });
      builder.dir(QualifiedPath.fromNative("/root/sub/inner"));
      builder.file(QualifiedPath.fromNative("/root/sub/inner/deep.txt"), {
        type: "text",
        data: "x",
      });
    });

    const iterator = await fs.enumerateDirectory(QualifiedPath.fromNative("/root"), {
      recursive: true,
      include: "*.txt",
    });
    const paths = await collect(iterator);

    expect(paths.map((path) => path.value).toSorted()).toEqual([
      "native:///root/data.txt",
      "native:///root/sub/inner/deep.txt",
      "native:///root/sub/more.txt",
    ]);
  });

  it("yields [path, status] with includeStatus true, following links", async () => {
    const fs = build((builder) => {
      builder.file(QualifiedPath.fromNative("/dir/data.txt"), { type: "text", data: "hello" });
      builder.dir(QualifiedPath.fromNative("/dir/sub"));
      seedLink(
        builder,
        QualifiedPath.fromNative("/dir/link"),
        QualifiedPath.fromNative("/dir/data.txt"),
      );
    });

    const iterator = await fs.enumerateDirectory(QualifiedPath.fromNative("/dir"), {
      includeStatus: true,
    });
    const entries = await collect(iterator);
    const statuses = new Map(entries.map(([path, status]) => [path.value, status]));
    expect(statuses.size).toBe(3);

    const fileStatus = statuses.get("native:///dir/data.txt");
    assert(fileStatus !== undefined);
    assert(fileStatus.isFile);
    expect(fileStatus.size).toBe(5);
    expect(fileStatus.isSymLink).toBe(false);

    const dirStatus = statuses.get("native:///dir/sub");
    assert(dirStatus !== undefined);
    assert(!dirStatus.isFile);

    const linkStatus = statuses.get("native:///dir/link");
    assert(linkStatus !== undefined);
    assert(linkStatus.isFile);
    expect(linkStatus.size).toBe(5);
    expect(linkStatus.isSymLink).toBe(false);
  });

  it("reports links as symlinks with includeStatus symlink", async () => {
    const fs = build((builder) => {
      builder.file(QualifiedPath.fromNative("/dir/data.txt"), { type: "text", data: "hello" });
      seedLink(
        builder,
        QualifiedPath.fromNative("/dir/link"),
        QualifiedPath.fromNative("/dir/data.txt"),
      );
    });

    const iterator = await fs.enumerateDirectory(QualifiedPath.fromNative("/dir"), {
      includeStatus: "symlink",
    });
    const entries = await collect(iterator);
    const statuses = new Map(entries.map(([path, status]) => [path.value, status]));
    expect(statuses.size).toBe(2);

    const linkStatus = statuses.get("native:///dir/link");
    assert(linkStatus !== undefined);
    assert(linkStatus.isFile);
    assert(linkStatus.isSymLink);
    expect(linkStatus.symLinkData.accessTime).toBe(TimeSeed);
    expect(linkStatus.size).toBe(5);

    const fileStatus = statuses.get("native:///dir/data.txt");
    assert(fileStatus !== undefined);
    expect(fileStatus.isSymLink).toBe(false);
  });

  it("skips dangling symlinks when includeStatus is set", async () => {
    const fs = build((builder) => {
      builder.file(QualifiedPath.fromNative("/dir/data.txt"), { type: "text", data: "x" });
      seedLink(
        builder,
        QualifiedPath.fromNative("/dir/dangling"),
        QualifiedPath.fromNative("/missing"),
      );
    });

    for (const includeStatus of [true, "symlink"] as const) {
      const iterator = await fs.enumerateDirectory(QualifiedPath.fromNative("/dir"), {
        includeStatus,
      });
      const entries = await collect(iterator);
      expect(entries.map(([path]) => path.value)).toEqual(["native:///dir/data.txt"]);
    }
  });

  it("preserves entry casing", async () => {
    const fs = build((builder) => {
      builder.dir(QualifiedPath.fromNative("/Dir"));
      builder.file(QualifiedPath.fromNative("/Dir/File.TXT"), { type: "text", data: "x" });
    });

    const iterator = await fs.enumerateDirectory(QualifiedPath.fromNative("/Dir"));
    const paths = await collect(iterator);

    expect(paths.map((path) => path.value)).toEqual(["native:///Dir/File.TXT"]);
  });

  it("rejects with fs:not-found for a missing directory", async () => {
    const fs = build(() => undefined);

    const error = await fsError(fs.enumerateDirectory(QualifiedPath.fromNative("/missing")));
    expect(error.data.kind).toBe("fs:not-found");
  });

  it("rejects with fs:not-a-directory when the path is a file", async () => {
    const fs = build((builder) =>
      builder.file(QualifiedPath.fromNative("/file.txt"), { type: "text", data: "x" }),
    );

    const error = await fsError(fs.enumerateDirectory(QualifiedPath.fromNative("/file.txt")));
    expect(error.data.kind).toBe("fs:not-a-directory");
  });
});

describe("InMemoryFS.createStream", () => {
  it("reads a file through a read stream", async () => {
    const fs = build((builder) =>
      builder.file(QualifiedPath.fromNative("/file.txt"), { type: "text", data: "hello" }),
    );

    const stream = await fs.createStream(QualifiedPath.fromNative("/file.txt"), "r");
    expect(decode(await readAll(stream))).toBe("hello");
  });

  it("slices reads with inclusive start and end", async () => {
    const fs = build((builder) =>
      builder.file(QualifiedPath.fromNative("/file.txt"), {
        type: "text",
        data: "hello world",
      }),
    );

    const head = await fs.createStream(QualifiedPath.fromNative("/file.txt"), "r", {
      start: 0,
      end: 4,
    });
    expect(decode(await readAll(head))).toBe("hello");

    const tail = await fs.createStream(QualifiedPath.fromNative("/file.txt"), "r", {
      start: 6,
      end: 10,
    });
    expect(decode(await readAll(tail))).toBe("world");
  });

  it("rejects with fs:not-found for a missing file", async () => {
    const fs = build(() => undefined);

    const error = await fsError(fs.createStream(QualifiedPath.fromNative("/missing.txt"), "r"));
    expect(error.data.kind).toBe("fs:not-found");
  });

  it("rejects with fs:not-a-file when the path is a directory", async () => {
    const fs = build((builder) => builder.dir(QualifiedPath.fromNative("/dir")));

    const error = await fsError(fs.createStream(QualifiedPath.fromNative("/dir"), "r"));
    expect(error.data.kind).toBe("fs:not-a-file");
  });

  it("reads through a symlink", async () => {
    const fs = build((builder) => {
      builder.file(QualifiedPath.fromNative("/target/data.txt"), { type: "text", data: "hello" });
      seedLink(
        builder,
        QualifiedPath.fromNative("/link"),
        QualifiedPath.fromNative("/target/data.txt"),
      );
    });

    const stream = await fs.createStream(QualifiedPath.fromNative("/link"), "r");
    expect(decode(await readAll(stream))).toBe("hello");
  });

  it("creates a file with a write stream", async () => {
    const fs = build((builder) => builder.dir(QualifiedPath.fromNative("/dir")));

    const stream = await fs.createStream(QualifiedPath.fromNative("/dir/new.txt"), "w");
    const writer = stream.getWriter();
    await writer.write(encode("created"));
    await writer.close();

    expect(decode(await fs.readFile(QualifiedPath.fromNative("/dir/new.txt")))).toBe("created");
  });

  it("truncates an existing file at open", async () => {
    const fs = build((builder) =>
      builder.file(QualifiedPath.fromNative("/file.txt"), { type: "text", data: "old" }),
    );

    const stream = await fs.createStream(QualifiedPath.fromNative("/file.txt"), "w");
    expect(decode(await fs.readFile(QualifiedPath.fromNative("/file.txt")))).toBe("");

    const writer = stream.getWriter();
    await writer.write(encode("new"));
    await writer.close();
    expect(decode(await fs.readFile(QualifiedPath.fromNative("/file.txt")))).toBe("new");
  });

  it("commits chunks incrementally", async () => {
    const fs = build((builder) => builder.dir(QualifiedPath.fromNative("/dir")));

    const stream = await fs.createStream(QualifiedPath.fromNative("/dir/data.txt"), "w");
    const writer = stream.getWriter();

    await writer.write(encode("one"));
    expect(decode(await fs.readFile(QualifiedPath.fromNative("/dir/data.txt")))).toBe("one");

    await writer.write(encode("two"));
    await writer.close();
    expect(decode(await fs.readFile(QualifiedPath.fromNative("/dir/data.txt")))).toBe("onetwo");
  });

  it("zero-fills the start offset", async () => {
    const fs = build((builder) => builder.dir(QualifiedPath.fromNative("/")));

    const stream = await fs.createStream(QualifiedPath.fromNative("/file.txt"), "w", { start: 2 });
    const writer = stream.getWriter();
    await writer.write(encode("ab"));
    await writer.close();

    const contents = await fs.readFile(QualifiedPath.fromNative("/file.txt"));
    expect(contents).toEqual(new Uint8Array([0, 0, 97, 98]));
  });

  it("writes through a symlink to its target", async () => {
    const fs = build((builder) => {
      builder.file(QualifiedPath.fromNative("/target/data.txt"), { type: "text", data: "old" });
      seedLink(
        builder,
        QualifiedPath.fromNative("/link"),
        QualifiedPath.fromNative("/target/data.txt"),
      );
    });

    const stream = await fs.createStream(QualifiedPath.fromNative("/link"), "w");
    expect(decode(await fs.readFile(QualifiedPath.fromNative("/target/data.txt")))).toBe("");

    const writer = stream.getWriter();
    await writer.write(encode("new"));
    await writer.close();

    expect(decode(await fs.readFile(QualifiedPath.fromNative("/target/data.txt")))).toBe("new");
    expect(decode(await fs.readFile(QualifiedPath.fromNative("/link")))).toBe("new");
  });

  it("leaves partial data after an abort", async () => {
    const fs = build((builder) => builder.dir(QualifiedPath.fromNative("/dir")));

    const stream = await fs.createStream(QualifiedPath.fromNative("/dir/data.txt"), "w");
    const writer = stream.getWriter();
    await writer.write(encode("partial"));
    await writer.abort();

    expect(decode(await fs.readFile(QualifiedPath.fromNative("/dir/data.txt")))).toBe("partial");
  });

  it("rejects with fs:not-found for a missing parent", async () => {
    const fs = build(() => undefined);

    const error = await fsError(
      fs.createStream(QualifiedPath.fromNative("/missing/data.txt"), "w"),
    );
    expect(error.data.kind).toBe("fs:not-found");
  });

  it("rejects with fs:not-a-file when the target is a directory", async () => {
    const fs = build((builder) => builder.dir(QualifiedPath.fromNative("/dir")));

    const error = await fsError(fs.createStream(QualifiedPath.fromNative("/dir"), "w"));
    expect(error.data.kind).toBe("fs:not-a-file");
  });

  it("throws for an unknown mode", async () => {
    const fs = build(() => undefined);

    await expect(fs.createStream(QualifiedPath.fromNative("/file.txt"), "x")).rejects.toThrow(
      "unknown mode 'x'",
    );
  });
});

/** Reads the next batch of a watcher as `"kind path"` lines, sorted. */
async function batch(watcher: AsyncIterator<readonly WatchEvent[], undefined>): Promise<string[]> {
  const step = await watcher.next();
  assert(step.done !== true, "expected a batch, the watcher is done");
  return step.value.map((event) => `${event.kind} ${event.path.value}`).toSorted();
}

const line = (kind: WatchEvent["kind"], path: QualifiedPath): string => `${kind} ${path.value}`;

const text = (contents: string): { type: "text"; data: string } => ({
  type: "text",
  data: contents,
});

describe("InMemoryFS watching", () => {
  const dir = QualifiedPath.fromNative("/dir");
  const at = (name: string): QualifiedPath => dir.join(name);

  const watchedDir = (seed?: (builder: Builder) => void): InMemoryFS =>
    build((builder) => {
      builder.dir(dir);
      seed?.(builder);
    });

  describe("watchDirectory", () => {
    it("rejects a directory that does not exist", async () => {
      const fs = build(() => undefined);

      const error = await fsError(fs.watchDirectory(dir));
      expect(error.data.kind).toBe("fs:not-found");
    });

    it("rejects a file", async () => {
      const fs = watchedDir((builder) => builder.file(at("a.txt"), text("x")));

      const error = await fsError(fs.watchDirectory(at("a.txt")));
      expect(error.data.kind).toBe("fs:not-a-directory");
    });

    it("reports a new file as created and a rewritten one as modified", async () => {
      const fs = watchedDir();
      const watcher = await fs.watchDirectory(dir);

      await fs.writeFile(at("a.txt"), encode("1"));
      expect(await batch(watcher)).toEqual([line("created", at("a.txt"))]);

      await fs.writeFile(at("a.txt"), encode("2"));
      expect(await batch(watcher)).toEqual([line("modified", at("a.txt"))]);
    });

    it("does not report the directory's own times changing", async () => {
      const fs = watchedDir();
      const watcher = await fs.watchDirectory(dir);

      await fs.writeFile(at("a.txt"), encode("1"));

      expect(await batch(watcher)).toEqual([line("created", at("a.txt"))]);
    });

    it("reports a move within the directory as one batch", async () => {
      const fs = watchedDir((builder) => builder.file(at("old.txt"), text("x")));
      const watcher = await fs.watchDirectory(dir);

      await fs.move(at("old.txt"), at("new.txt"));

      expect(await batch(watcher)).toEqual([
        line("created", at("new.txt")),
        line("deleted", at("old.txt")),
      ]);
    });

    it("reports a move into the directory as created, and out of it as deleted", async () => {
      const elsewhere = QualifiedPath.fromNative("/elsewhere");
      const fs = watchedDir((builder) => {
        builder.dir(elsewhere);
        builder.file(elsewhere.join("in.txt"), text("x"));
        builder.file(at("out.txt"), text("x"));
      });
      const watcher = await fs.watchDirectory(dir);

      await fs.move(elsewhere.join("in.txt"), at("in.txt"));
      expect(await batch(watcher)).toEqual([line("created", at("in.txt"))]);

      await fs.move(at("out.txt"), elsewhere.join("out.txt"));
      expect(await batch(watcher)).toEqual([line("deleted", at("out.txt"))]);
    });

    it("reports a deleted file", async () => {
      const fs = watchedDir((builder) => builder.file(at("a.txt"), text("x")));
      const watcher = await fs.watchDirectory(dir);

      await fs.delete(at("a.txt"));

      expect(await batch(watcher)).toEqual([line("deleted", at("a.txt"))]);
    });

    it("reports a deleted subdirectory but nothing inside it", async () => {
      const fs = watchedDir((builder) => {
        builder.dir(at("d"));
        builder.file(at("d").join("a"), text("x"));
        builder.file(at("d").join("b"), text("x"));
      });
      const watcher = await fs.watchDirectory(dir);

      await fs.deleteRecursive(at("d"));

      expect(await batch(watcher)).toEqual([line("deleted", at("d"))]);
    });

    it("does not report changes inside a subdirectory", async () => {
      const fs = watchedDir((builder) => builder.dir(at("d")));
      const watcher = await fs.watchDirectory(dir);

      await fs.writeFile(at("d").join("a.txt"), encode("x"));
      await fs.writeFile(at("b.txt"), encode("x"));

      expect(await batch(watcher)).toEqual([line("created", at("b.txt"))]);
    });

    it("reports only the outermost directory when a deep one is created", async () => {
      const fs = watchedDir();
      const watcher = await fs.watchDirectory(dir);

      await fs.createDirectory(at("a").join("b").join("c"));

      expect(await batch(watcher)).toEqual([line("created", at("a"))]);
    });

    it("reports a copy as created, or modified when it replaced a file", async () => {
      const fs = watchedDir((builder) => {
        builder.file(at("src.txt"), text("x"));
        builder.file(at("taken.txt"), text("y"));
      });
      const watcher = await fs.watchDirectory(dir);

      await fs.copy(at("src.txt"), at("copy.txt"));
      expect(await batch(watcher)).toEqual([line("created", at("copy.txt"))]);

      await fs.copy(at("src.txt"), at("taken.txt"), { overwrite: true });
      expect(await batch(watcher)).toEqual([line("modified", at("taken.txt"))]);
    });

    it("reports hardlinks and symlinks as created", async () => {
      const fs = watchedDir((builder) => builder.file(at("a.txt"), text("x")));
      const watcher = await fs.watchDirectory(dir);

      await fs.createLink(at("a.txt"), at("hard"), "hardlink");
      expect(await batch(watcher)).toEqual([line("created", at("hard"))]);

      await fs.createLink(at("a.txt"), at("soft"), "symlink");
      expect(await batch(watcher)).toEqual([line("created", at("soft"))]);
    });

    it("reports a changed modification time of a file, but not of a directory", async () => {
      const fs = watchedDir((builder) => {
        builder.file(at("a.txt"), text("x"));
        builder.dir(at("d"));
      });
      const watcher = await fs.watchDirectory(dir);

      await fs.setModifiedTime(at("d"), TimeSeed.add({ hours: 1 }));
      await fs.setModifiedTime(at("a.txt"), TimeSeed.add({ hours: 1 }));

      expect(await batch(watcher)).toEqual([line("modified", at("a.txt"))]);
    });

    it("reports a write stream as created, then modified for every write", async () => {
      const fs = watchedDir();
      const watcher = await fs.watchDirectory(dir);

      const stream = await fs.createStream(at("a.txt"), "w");
      expect(await batch(watcher)).toEqual([line("created", at("a.txt"))]);

      const writer = stream.getWriter();
      await writer.write(encode("1"));
      expect(await batch(watcher)).toEqual([line("modified", at("a.txt"))]);
      await writer.write(encode("2"));
      expect(await batch(watcher)).toEqual([line("modified", at("a.txt"))]);
    });

    it("only reports what matches include", async () => {
      const fs = watchedDir();
      const watcher = await fs.watchDirectory(dir, { include: "**/*.txt" });

      await fs.writeFile(at("a.log"), encode("x"));
      await fs.writeFile(at("a.txt"), encode("x"));

      expect(await batch(watcher)).toEqual([line("created", at("a.txt"))]);
    });

    it("tells every watcher of the directory", async () => {
      const fs = watchedDir();
      const first = await fs.watchDirectory(dir);
      const second = await fs.watchDirectory(dir);

      await fs.writeFile(at("a.txt"), encode("x"));

      expect(await batch(first)).toEqual([line("created", at("a.txt"))]);
      expect(await batch(second)).toEqual([line("created", at("a.txt"))]);
    });

    it("reports itself as deleted and completes when the directory is deleted", async () => {
      const fs = watchedDir();
      const watcher = await fs.watchDirectory(dir);

      await fs.deleteRecursive(dir);

      expect(await batch(watcher)).toEqual([line("deleted", dir)]);
      expect(await watcher.next()).toEqual({ done: true, value: undefined });
    });

    it("reports itself as deleted and completes when a parent directory is deleted", async () => {
      const inner = at("inner");
      const fs = watchedDir((builder) => builder.dir(inner));
      const watcher = await fs.watchDirectory(inner);

      await fs.deleteRecursive(dir);

      expect(await batch(watcher)).toEqual([line("deleted", inner)]);
      expect(await watcher.next()).toEqual({ done: true, value: undefined });
    });

    it("reports itself as deleted and completes when the directory is moved", async () => {
      const fs = watchedDir();
      const watcher = await fs.watchDirectory(dir);

      await fs.move(dir, QualifiedPath.fromNative("/moved"));

      expect(await batch(watcher)).toEqual([line("deleted", dir)]);
      expect(await watcher.next()).toEqual({ done: true, value: undefined });
    });
  });

  describe("watchFile", () => {
    it("rejects a directory", async () => {
      const fs = watchedDir((builder) => builder.dir(at("d")));

      const error = await fsError(fs.watchFile(at("d")));
      expect(error.data.kind).toBe("fs:not-a-file");
    });

    it("rejects a file whose directory does not exist", async () => {
      const fs = build(() => undefined);

      const error = await fsError(fs.watchFile(at("a.txt")));
      expect(error.data.kind).toBe("fs:not-found");
    });

    it("reports a file that does not exist yet when it appears", async () => {
      const fs = watchedDir();
      const watcher = await fs.watchFile(at("a.txt"));

      await fs.writeFile(at("a.txt"), encode("x"));

      expect(await batch(watcher)).toEqual([line("created", at("a.txt"))]);
    });

    it("reports only that file, and keeps going when it is deleted and created again", async () => {
      const fs = watchedDir((builder) => builder.file(at("a.txt"), text("x")));
      const watcher = await fs.watchFile(at("a.txt"));

      await fs.writeFile(at("other.txt"), encode("x"));
      await fs.delete(at("a.txt"));
      expect(await batch(watcher)).toEqual([line("deleted", at("a.txt"))]);

      await fs.writeFile(at("a.txt"), encode("x"));
      expect(await batch(watcher)).toEqual([line("created", at("a.txt"))]);
    });

    it("reports a replaced file, like an atomic save", async () => {
      const fs = watchedDir((builder) => builder.file(at("a.txt"), text("x")));
      const watcher = await fs.watchFile(at("a.txt"));

      await fs.writeFile(at("a.tmp"), encode("new"));
      await fs.move(at("a.tmp"), at("a.txt"), { overwrite: true });

      expect(await batch(watcher)).toEqual([line("created", at("a.txt"))]);
    });

    it("reports the file as deleted and completes when its directory is deleted", async () => {
      const fs = watchedDir((builder) => builder.file(at("a.txt"), text("x")));
      const watcher = await fs.watchFile(at("a.txt"));

      await fs.deleteRecursive(dir);

      expect(await batch(watcher)).toEqual([line("deleted", at("a.txt"))]);
      expect(await watcher.next()).toEqual({ done: true, value: undefined });
    });
  });

  describe("reconciling", () => {
    const FIVE_MINUTES = { minutes: 5 };

    it("reports a rescan once the clock moved past the interval without activity", async () => {
      const fs = watchedDir();
      const watcher = await fs.watchDirectory(dir);

      fs.changeClock({ by: { minutes: 4, seconds: 59 } });
      fs.changeClock({ by: { seconds: 1 } });

      expect(await batch(watcher)).toEqual([line("rescan", dir)]);
    });

    it("counts from the last activity", async () => {
      const fs = watchedDir();
      const watcher = await fs.watchDirectory(dir);

      fs.changeClock({ by: { minutes: 4 } });
      await fs.writeFile(at("a.txt"), encode("x"));
      expect(await batch(watcher)).toEqual([line("created", at("a.txt"))]);

      fs.changeClock({ by: { minutes: 4 } });
      fs.changeClock({ by: { minutes: 1 } });
      expect(await batch(watcher)).toEqual([line("rescan", dir)]);
    });

    it("reports a rescan of the file, not of its directory, for a file watcher", async () => {
      const fs = watchedDir();
      const watcher = await fs.watchFile(at("a.txt"));

      fs.changeClock({ by: FIVE_MINUTES });

      expect(await batch(watcher)).toEqual([line("rescan", at("a.txt"))]);
    });

    it("uses the interval it is given", async () => {
      const fs = watchedDir();
      const watcher = await fs.watchDirectory(dir, {
        reconcileInterval: Temporal.Duration.from({ seconds: 30 }),
      });

      fs.changeClock({ by: { seconds: 30 } });

      expect(await batch(watcher)).toEqual([line("rescan", dir)]);
    });

    it("can be turned off", async () => {
      const fs = watchedDir();
      const watcher = await fs.watchDirectory(dir, { reconcileInterval: false });

      fs.changeClock({ by: { hours: 24 * 365 } });
      await fs.writeFile(at("a.txt"), encode("x"));

      expect(await batch(watcher)).toEqual([line("created", at("a.txt"))]);
    });
  });

  describe("stopping", () => {
    it("close resolves a pending read as done and delivers nothing afterwards", async () => {
      const fs = watchedDir();
      const watcher = await fs.watchDirectory(dir);

      const pending = watcher.next();
      await watcher.close();
      await fs.writeFile(at("a.txt"), encode("x"));

      expect(await pending).toEqual({ done: true, value: undefined });
      expect(await watcher.next()).toEqual({ done: true, value: undefined });
    });

    it("close drops what was not read yet and can be repeated", async () => {
      const fs = watchedDir();
      const watcher = await fs.watchDirectory(dir);
      await fs.writeFile(at("a.txt"), encode("x"));

      await watcher.close();
      await watcher.close();

      expect(await watcher.next()).toEqual({ done: true, value: undefined });
    });

    it("breaking out of a for await closes it", async () => {
      const fs = watchedDir();
      const watcher = await fs.watchDirectory(dir);
      await fs.writeFile(at("a.txt"), encode("x"));

      for await (const first of watcher) {
        expect(first).toHaveLength(1);
        break;
      }
      await fs.writeFile(at("b.txt"), encode("x"));

      expect(await watcher.next()).toEqual({ done: true, value: undefined });
    });

    it("await using closes it", async () => {
      const fs = watchedDir();
      const watcher = await fs.watchDirectory(dir);

      await watcher[Symbol.asyncDispose]();
      await fs.writeFile(at("a.txt"), encode("x"));

      expect(await watcher.next()).toEqual({ done: true, value: undefined });
    });

    it("stops when the signal is aborted, without an error", async () => {
      const fs = watchedDir();
      const controller = new AbortController();
      const watcher = await fs.watchDirectory(dir, { signal: controller.signal });

      const pending = watcher.next();
      controller.abort();

      expect(await pending).toEqual({ done: true, value: undefined });
    });

    it("is stopped from the start when the signal is already aborted", async () => {
      const fs = watchedDir();
      const watcher = await fs.watchDirectory(dir, { signal: AbortSignal.abort() });
      await fs.writeFile(at("a.txt"), encode("x"));

      expect(await watcher.next()).toEqual({ done: true, value: undefined });
    });
  });
});

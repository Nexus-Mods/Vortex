import * as nodeFs from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import type { FileSystem } from "@vortex/shared/filesystem";
import {
  InMemoryFS,
  InMemoryFSBuilder,
  NativePathResolver,
  QualifiedPath,
} from "@vortex/shared/filesystem";
import { afterEach, assert, beforeEach, describe, expect, it } from "vitest";

import { NodeFileSystemBackendImpl } from "./backend";
import { NodeFileSystemImpl } from "./filesystem-impl";
import { PathResolverRegistryImpl } from "./path-resolver-registry";

// The InMemoryFS stamps times the way a real filesystem does, so tests that use it can rely on
// them. This runs the same operations on both and checks that the same times change. Only the
// modification and change time are compared: access time moves on reads depending on mount
// options (the fake doesn't model that), and the creation time of an existing entry never moves.
// Linux only: the behavior on Windows and macOS has not been measured, see docs/filesystem.md.

type TimeField = "modifiedTime" | "changeTime";

const bothChanged: TimeField[] = ["modifiedTime", "changeTime"];
const onlyChangeTime: TimeField[] = ["changeTime"];
const unchanged: TimeField[] = [];

type Scenario = {
  name: string;
  /** Builds the tree under `root`, using nothing but the {@link FileSystem} API. */
  seed: (fs: FileSystem, root: QualifiedPath) => Promise<void>;
  /** The operation that is measured. */
  operate: (fs: FileSystem, root: QualifiedPath) => Promise<void>;
  /**
   * The entries to compare, as paths relative to `root`: `"a/b"`, `""` for `root` itself, or
   * `"before=>after"` for an entry the operation moves.
   */
  watch: string[];
  /** Which times change for each entry of `watch`. Pinned, so that the real side can't drift. */
  expected: Record<string, TimeField[]>;
};

const bytes = new Uint8Array([1]);

const scenarios: Scenario[] = [
  {
    name: "writeFile over an existing file",
    seed: (fs, root) => fs.writeFile(root.join("f"), bytes),
    operate: (fs, root) => fs.writeFile(root.join("f"), new Uint8Array([2])),
    watch: ["f", ""],
    expected: { f: bothChanged, "": unchanged },
  },
  {
    name: "writeFile creating a file",
    seed: (fs, root) => fs.createDirectory(root.join("p")),
    operate: (fs, root) => fs.writeFile(root.join("p/new"), bytes),
    watch: ["p"],
    expected: { p: bothChanged },
  },
  {
    name: "write stream truncating a file",
    seed: (fs, root) => fs.writeFile(root.join("f"), bytes),
    operate: async (fs, root) => {
      const stream = await fs.createStream(root.join("f"), "w");
      await stream.getWriter().close();
    },
    watch: ["f", ""],
    expected: { f: bothChanged, "": unchanged },
  },
  {
    name: "write stream writing data",
    seed: (fs, root) => fs.writeFile(root.join("f"), bytes),
    operate: async (fs, root) => {
      const stream = await fs.createStream(root.join("f"), "w");
      const writer = stream.getWriter();
      await writer.write(new Uint8Array([2]));
      await writer.close();
    },
    watch: ["f", ""],
    expected: { f: bothChanged, "": unchanged },
  },
  {
    name: "createDirectory",
    seed: (fs, root) => fs.createDirectory(root.join("p")),
    operate: (fs, root) => fs.createDirectory(root.join("p/c")),
    watch: ["p"],
    expected: { p: bothChanged },
  },
  {
    name: "delete",
    seed: async (fs, root) => {
      await fs.createDirectory(root.join("p"));
      await fs.writeFile(root.join("p/f"), bytes);
    },
    operate: (fs, root) => fs.delete(root.join("p/f")),
    watch: ["p"],
    expected: { p: bothChanged },
  },
  {
    name: "deleteRecursive",
    seed: async (fs, root) => {
      await fs.createDirectory(root.join("p/c"));
      await fs.writeFile(root.join("p/c/f"), bytes);
    },
    operate: (fs, root) => fs.deleteRecursive(root.join("p/c")),
    watch: ["p"],
    expected: { p: bothChanged },
  },
  {
    name: "move: rename within a directory",
    seed: async (fs, root) => {
      await fs.createDirectory(root.join("p"));
      await fs.writeFile(root.join("p/f"), bytes);
    },
    operate: (fs, root) => fs.move(root.join("p/f"), root.join("p/g")),
    watch: ["p", "p/f=>p/g"],
    expected: { p: bothChanged, "p/f=>p/g": onlyChangeTime },
  },
  {
    name: "move: file to another directory",
    seed: async (fs, root) => {
      await fs.createDirectory(root.join("a"));
      await fs.writeFile(root.join("a/f"), bytes);
      await fs.createDirectory(root.join("b"));
    },
    operate: (fs, root) => fs.move(root.join("a/f"), root.join("b/f")),
    watch: ["a", "b", "a/f=>b/f"],
    expected: { a: bothChanged, b: bothChanged, "a/f=>b/f": onlyChangeTime },
  },
  {
    name: "move: directory to another directory",
    seed: async (fs, root) => {
      await fs.createDirectory(root.join("a/c"));
      await fs.writeFile(root.join("a/c/x"), bytes);
      await fs.createDirectory(root.join("b"));
    },
    operate: (fs, root) => fs.move(root.join("a/c"), root.join("b/c")),
    watch: ["a", "b", "a/c=>b/c", "a/c/x=>b/c/x"],
    expected: {
      a: bothChanged,
      b: bothChanged,
      "a/c=>b/c": onlyChangeTime,
      "a/c/x=>b/c/x": unchanged,
    },
  },
  {
    name: "move: overwriting a file",
    seed: async (fs, root) => {
      await fs.createDirectory(root.join("p"));
      await fs.writeFile(root.join("p/f"), bytes);
      await fs.writeFile(root.join("p/g"), bytes);
    },
    operate: (fs, root) => fs.move(root.join("p/f"), root.join("p/g"), { overwrite: true }),
    watch: ["p", "p/f=>p/g"],
    expected: { p: bothChanged, "p/f=>p/g": onlyChangeTime },
  },
  {
    name: "createLink: hardlink",
    seed: (fs, root) => fs.writeFile(root.join("f"), bytes),
    operate: (fs, root) => fs.createLink(root.join("f"), root.join("hard"), "hardlink"),
    watch: ["f", ""],
    expected: { f: onlyChangeTime, "": bothChanged },
  },
  {
    name: "createLink: symlink",
    seed: (fs, root) => fs.writeFile(root.join("f"), bytes),
    operate: (fs, root) => fs.createLink(root.join("f"), root.join("soft"), "symlink"),
    watch: ["f", ""],
    expected: { f: unchanged, "": bothChanged },
  },
  {
    name: "copy: file to a new name",
    seed: (fs, root) => fs.writeFile(root.join("f"), bytes),
    operate: (fs, root) => fs.copy(root.join("f"), root.join("c"), { overwrite: false }),
    watch: ["f", ""],
    expected: { f: unchanged, "": bothChanged },
  },
  {
    name: "copy: file onto an existing file",
    seed: async (fs, root) => {
      await fs.writeFile(root.join("f"), bytes);
      await fs.writeFile(root.join("c"), bytes);
    },
    operate: (fs, root) => fs.copy(root.join("f"), root.join("c"), { overwrite: true }),
    watch: ["f", ""],
    expected: { f: unchanged, "": bothChanged },
  },
  {
    name: "copy: directory onto an existing directory",
    seed: async (fs, root) => {
      await fs.createDirectory(root.join("s"));
      await fs.writeFile(root.join("s/f"), bytes);
      await fs.createDirectory(root.join("t"));
    },
    operate: (fs, root) => fs.copy(root.join("s"), root.join("t"), { overwrite: true }),
    watch: ["s", "t", ""],
    // `t` gains the copy of `s/f`, and is not replaced, so its parent stays as it is.
    expected: { s: unchanged, t: bothChanged, "": unchanged },
  },
  {
    name: "copy: directory tree",
    seed: async (fs, root) => {
      await fs.createDirectory(root.join("s"));
      await fs.writeFile(root.join("s/f"), bytes);
    },
    operate: (fs, root) => fs.copy(root.join("s"), root.join("t"), { overwrite: false }),
    watch: ["s", "s/f", ""],
    expected: { s: unchanged, "s/f": unchanged, "": bothChanged },
  },
  {
    name: "setModifiedTime on a file",
    seed: (fs, root) => fs.writeFile(root.join("f"), bytes),
    operate: (fs, root) =>
      fs.setModifiedTime(root.join("f"), Temporal.Instant.from("2010-10-10T10:10:10Z")),
    watch: ["f", ""],
    expected: { f: bothChanged, "": unchanged },
  },
  {
    name: "setModifiedTime on a directory",
    seed: (fs, root) => fs.createDirectory(root.join("p")),
    operate: (fs, root) =>
      fs.setModifiedTime(root.join("p"), Temporal.Instant.from("2010-10-10T10:10:10Z")),
    watch: ["p", ""],
    expected: { p: bothChanged, "": unchanged },
  },
];

type Target = {
  fs: FileSystem;
  root: QualifiedPath;
  /** Lets the clock move on, so that what the operation stamps differs from what seeding did. */
  tick: () => Promise<void> | void;
};

async function times(
  fs: FileSystem,
  path: QualifiedPath,
): Promise<{ modifiedTime: Temporal.Instant; changeTime: Temporal.Instant }> {
  const status = await fs.stat(path);
  assert(status.exists, `${path.value} should exist`);
  return { modifiedTime: status.modifiedTime, changeTime: status.changeTime };
}

/** Which of the modification and change time changed for each watched entry. */
async function changedTimes(
  target: Target,
  scenario: Scenario,
): Promise<Record<string, TimeField[]>> {
  const { fs, root } = target;
  await scenario.seed(fs, root);

  // `"before=>after"`, or just a path for an entry that stays where it is.
  const entries = scenario.watch.map((entry) => {
    const [before = "", after = before] = entry.split("=>");
    return {
      entry,
      before: before === "" ? root : root.join(before),
      after: after === "" ? root : root.join(after),
    };
  });

  const seeded = await Promise.all(entries.map(({ before }) => times(fs, before)));
  await target.tick();
  await scenario.operate(fs, root);
  const operated = await Promise.all(entries.map(({ after }) => times(fs, after)));

  return Object.fromEntries(
    entries.map(({ entry }, index) => {
      const old = seeded[index];
      const now = operated[index];
      assert(old !== undefined && now !== undefined);
      const changed = (["modifiedTime", "changeTime"] as const).filter(
        (field) => !old[field].equals(now[field]),
      );
      return [entry, changed];
    }),
  );
}

describe.runIf(process.platform === "linux")("InMemoryFS parity with the Node filesystem", () => {
  let root: string;

  beforeEach(async () => {
    root = await nodeFs.mkdtemp(join(tmpdir(), "in-memory-parity-"));
  });

  afterEach(async () => {
    await nodeFs.rm(root, { recursive: true, force: true });
  });

  it.each(scenarios)("$name", async (scenario) => {
    const real: Target = {
      fs: new NodeFileSystemImpl(
        new NodeFileSystemBackendImpl(),
        new PathResolverRegistryImpl([new NativePathResolver()]),
      ),
      root: QualifiedPath.fromNative(root),
      // Comfortably more than the granularity of the filesystem clock.
      tick: () => sleep(50),
    };

    const fakeRoot = QualifiedPath.fromNative("/parity");
    const fake = new InMemoryFSBuilder().dir(fakeRoot).build();
    const simulated: Target = {
      fs: fake,
      root: fakeRoot,
      tick: () => {
        fake.changeClock({ by: { seconds: 1 } });
      },
    };

    const onDisk = await changedTimes(real, scenario);
    const inMemory = await changedTimes(simulated, scenario);

    // The real side is pinned, so that a changed Node or OS shows up here and not as a fake that
    // quietly disagrees with the platform. The fake then has to agree with it.
    expect(onDisk).toEqual(scenario.expected);
    expect(inMemory).toEqual(onDisk);
  });
});

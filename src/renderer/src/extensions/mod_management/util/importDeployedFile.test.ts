import * as path from "node:path";

import { ChaosFS, QualifiedPath, type ChaosRule } from "@vortex/shared/filesystem";
import { afterEach, describe, expect, test } from "vitest";

import { installInMemoryFS, type InstalledInMemoryFS } from "../../../test-utils/fsApi";
import { entryIdOf } from "./diskScan";
import { IMPORTING_FOLDER, importDeployedFile } from "./importDeployedFile";

const GAME_DIR = path.resolve("fixture-root", "game");
const STAGING_DIR = path.resolve("fixture-root", "staging");

const qualified = (...parts: string[]) => QualifiedPath.fromNative(path.join(...parts));

const STAGING = qualified(STAGING_DIR);
const STAGED = qualified(STAGING_DIR, "SkyUI", "SkyUI_SE.esp");
const DEPLOYED = qualified(GAME_DIR, "Data", "SkyUI_SE.esp");

let installed: InstalledInMemoryFS | undefined;

afterEach(() => {
  installed?.restore();
  installed = undefined;
});

/** Staged and deployed as separate files. */
const seedEditedDestination = () =>
  installInMemoryFS((builder) => {
    builder
      .file(STAGED, { type: "text", data: "SkyUI's content" })
      .file(DEPLOYED, { type: "text", data: "the user's content" });
  });

const failOn = (inMemory: InstalledInMemoryFS, ...rules: ChaosRule[]) => {
  window.api = { ...window.api, fs: new ChaosFS(inMemory.fs, rules) };
};

const idAt = async (filePath: QualifiedPath) => {
  const status = await window.api.fs.stat(filePath, { parseSymLink: true });
  return status.exists ? entryIdOf(status) : undefined;
};

const textAt = async (filePath: QualifiedPath) =>
  new TextDecoder().decode(await window.api.fs.readFile(filePath));

const namesIn = async (folder: QualifiedPath) => {
  const names: string[] = [];
  for await (const entry of await window.api.fs.enumerateDirectory(folder)) {
    names.push(entry.basename);
  }
  return names;
};

describe("importDeployedFile", () => {
  test("makes the deployed file the staged file, one file under both names", async () => {
    installed = seedEditedDestination();

    await importDeployedFile(DEPLOYED, STAGED, STAGING);

    expect(await idAt(STAGED)).toBe(await idAt(DEPLOYED));
    expect(await namesIn(STAGING.join(IMPORTING_FOLDER))).toEqual([]);
  });

  test("puts a deleted staged file back from its deployed copy", async () => {
    installed = installInMemoryFS((builder) => {
      builder.dir(STAGED.parent()).file(DEPLOYED, { type: "text", data: "SkyUI's content" });
    });

    await importDeployedFile(DEPLOYED, STAGED, STAGING);

    expect(await idAt(STAGED)).toBe(await idAt(DEPLOYED));
  });

  test("copies the deployed file into staging when it can't be linked there", async () => {
    installed = seedEditedDestination();
    failOn(installed, { op: "createLink", fault: { kind: "os:generic", originalCode: "EXDEV" } });

    await importDeployedFile(DEPLOYED, STAGED, STAGING);

    expect(await textAt(STAGED)).toBe("the user's content");
    expect(await textAt(DEPLOYED)).toBe("the user's content");
    expect(await namesIn(STAGING.join(IMPORTING_FOLDER))).toEqual([]);
  });

  test("leaves the staged and deployed files as they were when the import fails", async () => {
    installed = seedEditedDestination();
    failOn(installed, { op: "move", fault: { kind: "os:generic", originalCode: "EBUSY" } });

    await expect(importDeployedFile(DEPLOYED, STAGED, STAGING)).rejects.toThrow();

    expect(await textAt(STAGED)).toBe("SkyUI's content");
    expect(await textAt(DEPLOYED)).toBe("the user's content");
    expect(await namesIn(STAGING.join(IMPORTING_FOLDER))).toEqual([]);
  });

  test("keeps a file an interrupted import leaves behind out of the mod's folder", async () => {
    installed = seedEditedDestination();
    failOn(
      installed,
      { op: "move", fault: { kind: "os:generic", originalCode: "EBUSY" } },
      { op: "delete", fault: { kind: "os:generic", originalCode: "EBUSY" } },
    );

    await expect(importDeployedFile(DEPLOYED, STAGED, STAGING)).rejects.toThrow();

    expect(await namesIn(STAGED.parent())).toEqual(["SkyUI_SE.esp"]);
    expect(await namesIn(STAGING.join(IMPORTING_FOLDER))).toHaveLength(1);
  });

  test("fails without recreating a mod folder that is gone", async () => {
    installed = installInMemoryFS((builder) => {
      builder.dir(STAGING).file(DEPLOYED, { type: "text", data: "the user's content" });
    });

    await expect(importDeployedFile(DEPLOYED, STAGED, STAGING)).rejects.toThrow();

    expect(await idAt(STAGED.parent())).toBeUndefined();
  });
});

import { writeFile } from "node:fs/promises";
import * as path from "node:path";

import { pathKeyOf } from "@nexusmods/mod-pipeline";
import { VortexGameId, VortexProfileId } from "@vortex/shared";
import { expect, test, vi } from "vitest";

vi.mock("../../../logging", () => ({ log: vi.fn() }));

import { log } from "../../../logging";
import { makeApiHarness, makeDeclaredFile } from "../../../test-utils/builders";
import { makeGeneratedFileSource } from "../../../test-utils/lockfileBuilders";
import { makeTempDir } from "../../../test-utils/tempDir";
import { checksum } from "../../../util/checksum";
import {
  filesOnDisk,
  LockfileContributions,
  type IGeneratedFile,
  type LockfileContribution,
} from "./lockfileContributions";

const state = makeApiHarness().getState();
const always = () => true;
const SKYRIM_SE = VortexGameId("skyrimse");
const PROFILE_ID = VortexProfileId("profile-1");

/** The lockfile entry and content one declared file becomes. */
const generatedFrom = (declared: IGeneratedFile, destinationPath = declared.destinationPath) => ({
  files: [
    makeGeneratedFileSource({
      destinationPath,
      fileHash: checksum(Buffer.from(declared.content)),
    }),
  ],
  contents: new Map([[pathKeyOf(destinationPath), declared.content]]),
});

const NOTHING_GENERATED = { files: [], contents: new Map() };

test("files on disk leave out one that isn't there", async () => {
  const folder = await makeTempDir("generated-");
  const present = path.join(folder, "Skyrim.ini");
  await writeFile(present, "[General]\r\n");

  expect(await filesOnDisk([present, path.join(folder, "SkyrimCustom.ini")])).toEqual([
    { destinationPath: present, content: Buffer.from("[General]\r\n") },
  ]);
});

test("a contributed file comes back with its hash, its content and / separators", async () => {
  const declared = makeDeclaredFile({
    destinationPath: "C:\\AppData\\Skyrim Special Edition\\plugins.txt",
  });
  const contributions = new LockfileContributions();
  contributions.register("plugin-lists", always, () => Promise.resolve([declared]));

  expect(await contributions.generatedFiles(state, SKYRIM_SE, PROFILE_ID)).toEqual(
    generatedFrom(declared, "C:/AppData/Skyrim Special Edition/plugins.txt"),
  );
});

test("a contribution that fails is reported with its contributor and leaves the others' files in", async () => {
  const contributions = new LockfileContributions();
  contributions.register("broken-extension", always, () => Promise.reject(new Error("unreadable")));
  contributions.register("plugin-lists", always, () => Promise.resolve([makeDeclaredFile()]));

  expect(await contributions.generatedFiles(state, SKYRIM_SE, PROFILE_ID)).toEqual(
    generatedFrom(makeDeclaredFile()),
  );
  expect(log).toHaveBeenCalledWith("warn", "lockfile contribution failed", {
    contributor: "broken-extension",
    gameMode: SKYRIM_SE,
    error: "unreadable",
  });
});

test("a contribution is asked for the game and profile being resolved", async () => {
  const generate = vi.fn<LockfileContribution>(() => Promise.resolve<IGeneratedFile[]>([]));
  const contributions = new LockfileContributions();
  contributions.register("plugin-lists", always, generate);

  await contributions.generatedFiles(state, SKYRIM_SE, PROFILE_ID);

  expect(generate).toHaveBeenCalledWith(state, SKYRIM_SE, PROFILE_ID);
});

test("a contribution whose condition does not match the game is not asked", async () => {
  const generate = vi.fn<LockfileContribution>(() => Promise.resolve([makeDeclaredFile()]));
  const contributions = new LockfileContributions();
  contributions.register(
    "plugin-lists",
    (_state, gameMode) => gameMode === VortexGameId("fallout4"),
    generate,
  );

  expect(await contributions.generatedFiles(state, SKYRIM_SE, PROFILE_ID)).toEqual(
    NOTHING_GENERATED,
  );
  expect(generate).not.toHaveBeenCalled();
});

test("a condition that throws is reported like a failing contribution", async () => {
  const generate = vi.fn<LockfileContribution>(() => Promise.resolve([makeDeclaredFile()]));
  const contributions = new LockfileContributions();
  contributions.register(
    "broken-extension",
    () => {
      throw new Error("no game support");
    },
    generate,
  );

  expect(await contributions.generatedFiles(state, SKYRIM_SE, PROFILE_ID)).toEqual(
    NOTHING_GENERATED,
  );
  expect(log).toHaveBeenCalledWith("warn", "lockfile contribution failed", {
    contributor: "broken-extension",
    gameMode: SKYRIM_SE,
    error: "no game support",
  });
  expect(generate).not.toHaveBeenCalled();
});

test("a path two contributors declare is rejected, naming both of them", async () => {
  const contributions = new LockfileContributions();
  contributions.register("plugin-lists", always, () => Promise.resolve([makeDeclaredFile()]));
  contributions.register("game-extension", always, () => Promise.resolve([makeDeclaredFile()]));

  await expect(contributions.generatedFiles(state, SKYRIM_SE, PROFILE_ID)).rejects.toThrow(
    "declared by both plugin-lists and game-extension",
  );
});

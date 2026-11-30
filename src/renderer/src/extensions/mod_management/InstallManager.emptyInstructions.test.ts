import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { VortexGameId } from "@vortex/shared";
import { expect } from "vitest";

import { test as installManagerTest } from "../../test-utils/installManagerTest";
import InstallContext from "./InstallContext";
import type { IInstruction } from "./types/IInstallResult";

const GAME = VortexGameId("fallout4");
const metadataOnly: IInstruction[] = [
  { type: "attribute", key: "installerChoices", value: { type: "fomod", options: [] } },
];
const generatedFile: IInstruction[] = [
  { type: "generatefile", destination: "settings.ini", data: "[General]" },
];

const test = installManagerTest.extend<{
  staging: {
    run: (instructions: IInstruction[], options?: { submodule?: boolean }) => Promise<void>;
    readGeneratedFile: () => Promise<string>;
  };
}>({
  staging: async ({ makeInstallManager }, useFixture) => {
    const { api, manager } = makeInstallManager();
    const context = new InstallContext(GAME, api, true);
    const directory = await mkdtemp(join(tmpdir(), "vortex-install-instructions-"));
    const destination = join(directory, "mod");

    try {
      await useFixture({
        run: (instructions, options) =>
          manager["processInstructions"](
            api,
            context,
            "mod.zip",
            join(directory, "mod.installing"),
            destination,
            GAME,
            "mod",
            { instructions },
            undefined,
            true,
            {},
            options,
          ),
        readGeneratedFile: () => readFile(join(destination, "settings.ini"), "utf8"),
      });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  },
});

test("rejects an install that never creates its staging directory", async ({ staging }) => {
  await expect(staging.run(metadataOnly)).rejects.toThrow("Empty archive or no options selected");
});

test("installs a generated file without a copy instruction", async ({ staging }) => {
  await staging.run(generatedFile);
  await expect(staging.readGeneratedFile()).resolves.toBe("[General]");
});

test("allows a metadata-only submodule while staging the parent", async ({ staging }) => {
  await staging.run(metadataOnly, { submodule: true });
  await staging.run(generatedFile);
  await expect(staging.readGeneratedFile()).resolves.toBe("[General]");
});

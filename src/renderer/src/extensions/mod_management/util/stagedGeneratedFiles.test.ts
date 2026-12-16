import { pathKeyOf } from "@nexusmods/mod-pipeline";
import { InMemoryFSBuilder, QualifiedPath, type InMemoryFS } from "@vortex/shared/filesystem";
import { describe, expect, test } from "vitest";

import { makeGeneratedFileSource } from "@/test-utils/lockfileBuilders";

import {
  removeUnusedGeneratedFiles,
  stagedPathOfGenerated,
  writeGeneratedFilesToStaging,
} from "./stagedGeneratedFiles";

const STAGING = "/fixture-root/staging";

const qualified = (filePath: string) => QualifiedPath.fromNative(filePath);
const encode = (text: string) => new TextEncoder().encode(text);
const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

const pluginsTxt = makeGeneratedFileSource();
const loadorderTxt = makeGeneratedFileSource({
  destinationPath: "/fixture-root/appdata/Skyrim Special Edition/loadorder.txt",
  fileHash: "loadorder-txt-hash",
});
const rendered = {
  files: [pluginsTxt, loadorderTxt],
  contents: new Map([
    [pathKeyOf(pluginsTxt.destinationPath), encode("*SkyUI_SE.esp\r\n")],
    [pathKeyOf(loadorderTxt.destinationPath), encode("Skyrim.esm\r\nSkyUI_SE.esp\r\n")],
  ]),
};

const stagedText = async (fs: InMemoryFS, fileHash: string): Promise<string> =>
  decode(await fs.readFile(qualified(stagedPathOfGenerated(STAGING, fileHash))));

describe("writeGeneratedFilesToStaging", () => {
  test("a render is written into staging under its hash", async () => {
    const fs = new InMemoryFSBuilder().dir(qualified(STAGING)).build();

    await writeGeneratedFilesToStaging(fs, STAGING, rendered);

    expect(await stagedText(fs, pluginsTxt.fileHash)).toBe("*SkyUI_SE.esp\r\n");
    expect(await stagedText(fs, loadorderTxt.fileHash)).toBe("Skyrim.esm\r\nSkyUI_SE.esp\r\n");
  });

  test("a staged copy changed outside Vortex is written again", async () => {
    const fs = new InMemoryFSBuilder()
      .file(qualified(stagedPathOfGenerated(STAGING, pluginsTxt.fileHash)), {
        type: "text",
        data: "*Edited by another tool.esp\r\n",
      })
      .build();

    await writeGeneratedFilesToStaging(fs, STAGING, rendered);

    expect(await stagedText(fs, pluginsTxt.fileHash)).toBe("*SkyUI_SE.esp\r\n");
  });
});

describe("removeUnusedGeneratedFiles", () => {
  test("copies the current lockfile no longer lists are removed", async () => {
    const fs = new InMemoryFSBuilder().dir(qualified(STAGING)).build();
    await writeGeneratedFilesToStaging(fs, STAGING, rendered);

    await removeUnusedGeneratedFiles(fs, STAGING, [pluginsTxt]);

    expect(await stagedText(fs, pluginsTxt.fileHash)).toBe("*SkyUI_SE.esp\r\n");
    expect(
      (await fs.stat(qualified(stagedPathOfGenerated(STAGING, loadorderTxt.fileHash)))).exists,
    ).toBe(false);
  });
});

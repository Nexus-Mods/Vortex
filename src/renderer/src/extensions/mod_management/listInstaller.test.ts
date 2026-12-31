import * as path from "path";

import { beforeEach, describe, expect, it, vi } from "vitest";

import makeListInstaller from "./listInstaller";

const { fileMD5 } = vi.hoisted(() => ({ fileMD5: vi.fn<(filePath: string) => Promise<string>>() }));

vi.mock("../../util/checksum", () => ({ fileMD5 }));
vi.mock("xxhash-addon", () => ({ XXHash64: { hash: vi.fn<(data: Buffer) => Buffer>() } }));

const ARCHIVE_MD5 = "a98715c8ac6e2a61a07a428e84b69ab1";
const BASE = path.join("staging", "mod.installing");

// what the extraction produced, and the md5 of each file
const extracted: Record<string, string> = {
  [path.join("Data", "Plugin.esp")]: "11",
  [path.join("Data", "textures", "a.dds")]: "22",
  [path.join("Data", "unused.esp")]: "33",
};
const files = ["Data" + path.sep, ...Object.keys(extracted)];

const manifest = {
  archiveMD5: ARCHIVE_MD5,
  files: [
    { path: "Data/Plugin.esp", md5: "11" },
    { path: "Data/textures/a.dds", md5: "22" },
    { path: "Data/unused.esp", md5: "33" },
  ],
};

const extractList = [
  { path: "Plugin.esp", md5: "11" },
  { path: path.join("textures", "a.dds"), md5: "22" },
];

const expectedInstructions = [
  { type: "copy", source: path.join("Data", "Plugin.esp"), destination: "Plugin.esp" },
  {
    type: "copy",
    source: path.join("Data", "textures", "a.dds"),
    destination: path.join("textures", "a.dds"),
  },
];

async function install(listManifest?: Parameters<typeof makeListInstaller>[2]) {
  const { installer } = await makeListInstaller(extractList, BASE, listManifest);
  return installer.install(files, BASE, "skyrimse", () => undefined);
}

describe("list installer", () => {
  beforeEach(() => {
    fileMD5.mockReset();
    fileMD5.mockImplementation((filePath: string) =>
      Promise.resolve(extracted[path.relative(BASE, filePath)]),
    );
  });

  it("finds the listed files by hashing every extracted file without a manifest", async () => {
    const result = await install();
    expect(result.instructions).toEqual(expectedInstructions);
    expect(fileMD5).toHaveBeenCalledTimes(3);
  });

  it("finds the listed files through the archive's manifest without hashing", async () => {
    const result = await install({ manifest, archiveMD5: ARCHIVE_MD5 });
    expect(result.instructions).toEqual(expectedInstructions);
    expect(fileMD5).not.toHaveBeenCalled();
  });

  it("hashes the files when the manifest is of a different archive", async () => {
    const result = await install({ manifest, archiveMD5: "ffffffffffffffffffffffffffffffff" });
    expect(result.instructions).toEqual(expectedInstructions);
    expect(fileMD5).toHaveBeenCalledTimes(3);
  });

  it("hashes the files when the manifest doesn't account for a listed one", async () => {
    const partial = { ...manifest, files: manifest.files.slice(0, 1) };
    const result = await install({ manifest: partial, archiveMD5: ARCHIVE_MD5 });
    expect(result.instructions).toEqual(expectedInstructions);
    expect(fileMD5).toHaveBeenCalledTimes(3);
  });
});

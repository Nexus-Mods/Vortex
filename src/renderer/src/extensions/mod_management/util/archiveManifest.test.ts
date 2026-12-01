import * as path from "path";

import { describe, expect, it } from "vitest";

import { type IArchiveManifest, manifestFileLookup, parseArchiveManifest } from "./archiveManifest";

const ARCHIVE_MD5 = "a98715c8ac6e2a61a07a428e84b69ab1";

// a manifest's hashes of one file, or of the archive; no md5 when it's null
function hashes(md5: string | null, crc: string) {
  return md5 === null ? { CRC32: crc } : { MD5: md5, CRC32: crc };
}

// the shape mod-file-manifests.nexusmods.com serves, trimmed to the hashes that matter here
function manifestDoc(
  files: Array<{ path: string; md5: string | null }>,
  archiveMD5: string | null = ARCHIVE_MD5,
) {
  return {
    version: 1,
    archive: { size: 100, hashes: hashes(archiveMD5?.toUpperCase() ?? null, "21901415") },
    files: files.map((file) => ({
      file_path: file.path,
      file_size: 10,
      file_hashes: hashes(file.md5, "6351dcaa"),
    })),
  };
}

const sep = (...segments: string[]) => segments.join(path.sep);

describe("parseArchiveManifest", () => {
  it("reads the archive md5 and each file's path and md5, lower-cased", () => {
    const manifest = parseArchiveManifest(
      manifestDoc([{ path: "engine/config/scripts.ini", md5: "7B8E35DBADA0F834B88EE976CA789F76" }]),
    );
    expect(manifest).toEqual({
      archiveMD5: ARCHIVE_MD5,
      files: [{ path: "engine/config/scripts.ini", md5: "7b8e35dbada0f834b88ee976ca789f76" }],
    });
  });

  it("rejects a document without an archive md5", () => {
    expect(parseArchiveManifest(manifestDoc([], null))).toBeUndefined();
  });

  it("rejects a document with a file it can't identify", () => {
    expect(parseArchiveManifest(manifestDoc([{ path: "a.esp", md5: null }]))).toBeUndefined();
  });

  it("rejects what isn't a manifest", () => {
    expect(parseArchiveManifest(undefined)).toBeUndefined();
    expect(parseArchiveManifest({ files: "nope" })).toBeUndefined();
  });
});

describe("manifestFileLookup", () => {
  const manifest: IArchiveManifest = {
    archiveMD5: ARCHIVE_MD5,
    files: [
      { path: "Data/Plugin.esp", md5: "11" },
      { path: "Data/textures/a.dds", md5: "22" },
      { path: "fomod/ModuleConfig.xml", md5: "33" },
    ],
  };
  const extracted = [
    sep("Data", ""),
    sep("Data", "Plugin.esp"),
    sep("Data", "textures", ""),
    sep("Data", "textures", "a.dds"),
    sep("fomod", "ModuleConfig.xml"),
  ];

  it("maps each listed md5 to where the file was extracted", () => {
    const result = manifestFileLookup(
      manifest,
      ARCHIVE_MD5.toUpperCase(),
      [
        { path: "Plugin.esp", md5: "11" },
        { path: sep("textures", "a.dds"), md5: "22" },
      ],
      extracted,
    );
    expect(result.lookup).toEqual({
      "11": sep("Data", "Plugin.esp"),
      "22": sep("Data", "textures", "a.dds"),
      "33": sep("fomod", "ModuleConfig.xml"),
    });
  });

  it("matches archive paths regardless of case and separator", () => {
    const result = manifestFileLookup(
      { archiveMD5: ARCHIVE_MD5, files: [{ path: "data\\PLUGIN.esp", md5: "11" }] },
      ARCHIVE_MD5,
      [{ path: "Plugin.esp", md5: "11" }],
      extracted,
    );
    expect(result.lookup).toEqual({ "11": sep("Data", "Plugin.esp") });
  });

  it("won't use a manifest made from a different archive", () => {
    const result = manifestFileLookup(
      manifest,
      "ffffffffffffffffffffffffffffffff",
      [{ path: "Plugin.esp", md5: "11" }],
      extracted,
    );
    expect(result.lookup).toBeUndefined();
    expect(result.reason).toMatch(/different archive/);
  });

  it("won't use a manifest when the archive's md5 is unknown", () => {
    const result = manifestFileLookup(
      manifest,
      undefined,
      [{ path: "Plugin.esp", md5: "11" }],
      extracted,
    );
    expect(result.lookup).toBeUndefined();
  });

  it("gives up when a listed file isn't accounted for", () => {
    const result = manifestFileLookup(
      manifest,
      ARCHIVE_MD5,
      [
        { path: "Plugin.esp", md5: "11" },
        { path: "Other.esp", md5: "44" },
      ],
      extracted,
    );
    expect(result.lookup).toBeUndefined();
    expect(result.reason).toMatch(/1 listed file/);
  });

  it("gives up when a manifest file wasn't extracted", () => {
    const result = manifestFileLookup(
      manifest,
      ARCHIVE_MD5,
      [{ path: "Plugin.esp", md5: "11" }],
      [sep("Data", "textures", "a.dds")],
    );
    expect(result.lookup).toBeUndefined();
  });
});

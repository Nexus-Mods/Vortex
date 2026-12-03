import { expect, test } from "vitest";

import { makeGeneratedFileSource, makeLockfile } from "../../../test-utils/lockfileBuilders";
import { replaceGeneratedFiles, sameGeneratedFiles } from "./generatedFiles";

test("a generated file joins the lockfile in destination order", () => {
  const lockfile = makeLockfile();
  const pluginsTxt = makeGeneratedFileSource();

  expect(replaceGeneratedFiles(lockfile, [pluginsTxt]).files).toEqual([
    pluginsTxt,
    ...lockfile.files,
  ]);
});

test("the generated files given take the place of the ones the lockfile had", () => {
  const pluginsTxt = makeGeneratedFileSource();
  const lockfile = replaceGeneratedFiles(makeLockfile(), [pluginsTxt]);
  const newerPluginsTxt = makeGeneratedFileSource({ fileHash: "newer-plugins-txt-hash" });

  expect(replaceGeneratedFiles(lockfile, [newerPluginsTxt]).files).toEqual([
    newerPluginsTxt,
    ...makeLockfile().files,
  ]);
  expect(replaceGeneratedFiles(lockfile, []).files).toEqual(makeLockfile().files);
});

test("generated files at the same destinations with the same content are the same, in any order or case", () => {
  const pluginsTxt = makeGeneratedFileSource();
  const loadOrderTxt = makeGeneratedFileSource({
    destinationPath: "/fixture-root/appdata/Skyrim Special Edition/loadorder.txt",
    fileHash: "loadorder-txt-hash",
  });
  const pluginsTxtInUpperCase = {
    ...pluginsTxt,
    destinationPath: pluginsTxt.destinationPath.toUpperCase(),
  };

  expect(
    sameGeneratedFiles([pluginsTxt, loadOrderTxt], [loadOrderTxt, pluginsTxtInUpperCase]),
  ).toBe(true);
});

test("generated files differ when one's content changed or one is missing", () => {
  const pluginsTxt = makeGeneratedFileSource();
  const newerPluginsTxt = makeGeneratedFileSource({ fileHash: "newer-plugins-txt-hash" });

  expect(sameGeneratedFiles([pluginsTxt], [newerPluginsTxt])).toBe(false);
  expect(sameGeneratedFiles([pluginsTxt], [])).toBe(false);
});

test("a generated file replaces a mod file at the same destination", () => {
  const lockfile = makeLockfile();
  const [modFile, otherModFile] = lockfile.files;
  const generated = makeGeneratedFileSource({ destinationPath: modFile.destinationPath });

  expect(replaceGeneratedFiles(lockfile, [generated]).files).toEqual([generated, otherModFile]);
});

test("a generated file replaces a mod file spelt in another case, under its own name in the mod file's folder", () => {
  const lockfile = makeLockfile();
  const [modFile, otherModFile] = lockfile.files;
  const generated = makeGeneratedFileSource({
    destinationPath: modFile.destinationPath.toUpperCase(),
  });

  expect(replaceGeneratedFiles(lockfile, [generated]).files).toEqual([
    { ...generated, destinationPath: "/fixture-root/game/Data/SKYUI_SE.ESP" },
    otherModFile,
  ]);
});

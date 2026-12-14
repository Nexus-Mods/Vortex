import * as path from "node:path";

import { pathKeyOf, type GeneratedFileSource } from "@nexusmods/mod-pipeline";
import { QualifiedPath, type FileSystem } from "@vortex/shared/filesystem";

import type { GeneratedFiles } from "./lockfileContributions";

/** The folder in a game's staging folder holding its generated files, each named by its hash. */
const GENERATED_FILES_FOLDER = "__vortex_generated";

const folderIn = (stagingPath: string) =>
  QualifiedPath.fromNative(path.join(stagingPath, GENERATED_FILES_FOLDER));

/** Where the generated file with this hash is staged, "/" separated. */
export const stagedPathOfGenerated = (stagingPath: string, fileHash: string): string =>
  folderIn(stagingPath).join(fileHash).path;

/** Whether the file at `filePath` holds exactly `content`. */
async function holds(fs: FileSystem, filePath: QualifiedPath, content: Uint8Array) {
  const status = await fs.stat(filePath);
  return (
    status.exists &&
    status.isFile &&
    status.size === content.byteLength &&
    Buffer.from(await fs.readFile(filePath)).equals(content)
  );
}

/**
 * Stages each generated file's content under its hash. A staged copy holding other bytes is
 * written again, as a tool editing a hardlinked destination in place changes it; one holding them
 * is kept, so a destination linked to it is still recognised as the staged file.
 */
export async function writeGeneratedFilesToStaging(
  fs: FileSystem,
  stagingPath: string,
  { files, contents }: GeneratedFiles,
): Promise<void> {
  const folder = folderIn(stagingPath);
  await fs.createDirectory(folder);
  for (const { destinationPath, fileHash } of files) {
    const content = contents.get(pathKeyOf(destinationPath));
    if (content === undefined) {
      throw new Error(`no content for the generated file at ${destinationPath}`);
    }
    const staged = folder.join(fileHash);
    if (await holds(fs, staged, content)) {
      continue;
    }
    const written = folder.join(`${fileHash}.tmp`);
    await fs.writeFile(written, content);
    await fs.move(written, staged, { overwrite: true });
  }
}

/** Removes the staged generated files other than `keep`'s. */
export async function removeUnusedGeneratedFiles(
  fs: FileSystem,
  stagingPath: string,
  keep: readonly GeneratedFileSource[],
): Promise<void> {
  const folder = folderIn(stagingPath);
  if (!(await fs.stat(folder)).exists) {
    return;
  }
  const kept = new Set(keep.map(({ fileHash }) => fileHash));
  const unused = (
    await Array.fromAsync(await fs.enumerateDirectory(folder, { types: "files" }))
  ).filter((staged) => !kept.has(staged.basename));
  for (const staged of unused) {
    await fs.delete(staged);
  }
}

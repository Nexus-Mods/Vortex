// TODO(MOD-432): stands in for a persisted lockfile's generated part
import * as path from "node:path";

import { GeneratedFileSourceSchema, type GeneratedFileSource } from "@nexusmods/mod-pipeline";
import { getErrorMessageOrDefault, parseError } from "@vortex/shared";
import { QualifiedPath, type FileSystem } from "@vortex/shared/filesystem";
import { z } from "zod";

import { log } from "../../../logging";

/** The file in a game's staging folder listing the generated files last deployed for the game. */
export const DEPLOYED_GENERATED_FILES_RECORD_NAME = "vortex.deployed-generated-files.json";

const RECORD_VERSION = 1;

const recordSchema = z.object({
  version: z.literal(RECORD_VERSION),
  files: z.array(GeneratedFileSourceSchema),
});

const recordFilePathOf = (gameStagingPath: string) =>
  path.join(gameStagingPath, DEPLOYED_GENERATED_FILES_RECORD_NAME);

/**
 * The generated files last deployed for the game; none when none were saved, or when the record
 * can't be read, which is logged.
 */
export async function readDeployedGeneratedFiles(
  fs: FileSystem,
  gameStagingPath: string,
): Promise<GeneratedFileSource[]> {
  const recordFile = QualifiedPath.fromNative(recordFilePathOf(gameStagingPath));
  try {
    const text = new TextDecoder().decode(await fs.readFile(recordFile));
    return recordSchema.parse(JSON.parse(text)).files;
  } catch (err) {
    if (parseError(err).data.kind === "fs:not-found") {
      return [];
    }
    log("warn", "couldn't read the deployed generated files record", {
      path: recordFile.path,
      error: getErrorMessageOrDefault(err),
    });
    return [];
  }
}

/** Saves the generated files deployed for the game, replacing the record atomically. */
export async function saveDeployedGeneratedFiles(
  fs: FileSystem,
  gameStagingPath: string,
  files: readonly GeneratedFileSource[],
): Promise<void> {
  const recordFilePath = recordFilePathOf(gameStagingPath);
  const tempFile = QualifiedPath.fromNative(`${recordFilePath}.tmp`);
  const record = { version: RECORD_VERSION, files };
  await fs.writeFile(tempFile, new TextEncoder().encode(JSON.stringify(record, undefined, 2)));
  await fs.move(tempFile, QualifiedPath.fromNative(recordFilePath), { overwrite: true });
}

import { tmpdir } from "node:os";
import * as path from "node:path";

import { InMemoryFSBuilder, QualifiedPath } from "@vortex/shared/filesystem";
import { expect, test } from "vitest";

import { makeGeneratedFileSource } from "../../../test-utils/lockfileBuilders";
import {
  DEPLOYED_GENERATED_FILES_RECORD_NAME,
  readDeployedGeneratedFiles,
  saveDeployedGeneratedFiles,
} from "./deployedGeneratedFilesRecord";

const GAME_STAGING_PATH = path.join(tmpdir(), "staging");

/** A disk holding the game's staging folder, and with `recordText`, its deployed generated files record. */
function makeDisk(recordText?: string) {
  const builder = new InMemoryFSBuilder();
  builder.dir(QualifiedPath.fromNative(GAME_STAGING_PATH));
  if (recordText !== undefined) {
    builder.file(
      QualifiedPath.fromNative(path.join(GAME_STAGING_PATH, DEPLOYED_GENERATED_FILES_RECORD_NAME)),
      { type: "text", data: recordText },
    );
  }
  return builder.build();
}

test("the deployed generated files read back as they were saved", async () => {
  const fs = makeDisk();
  const files = [makeGeneratedFileSource()];

  await saveDeployedGeneratedFiles(fs, GAME_STAGING_PATH, files);

  expect(await readDeployedGeneratedFiles(fs, GAME_STAGING_PATH)).toEqual(files);
});

test("a game with no deployed generated files saved reads none", async () => {
  expect(await readDeployedGeneratedFiles(makeDisk(), GAME_STAGING_PATH)).toEqual([]);
});

test("a damaged deployed generated files record reads none", async () => {
  expect(await readDeployedGeneratedFiles(makeDisk('{"damaged'), GAME_STAGING_PATH)).toEqual([]);
});

import { parseError } from "@vortex/shared";
import type { QualifiedPath } from "@vortex/shared/filesystem";

import { log } from "../../../logging";

/** Where an imported file waits before it replaces the staged file. */
export const IMPORTING_FOLDER = "__vortex_importing";

/** Replaces the staged file with the deployed one, linked or else copied, in one rename. */
export async function importDeployedFile(
  destination: QualifiedPath,
  stagedPath: QualifiedPath,
  stagingFolder: QualifiedPath,
): Promise<void> {
  const importingFolder = stagingFolder.join(IMPORTING_FOLDER);
  const importingPath = importingFolder.join(crypto.randomUUID());
  await window.api.fs.createDirectory(importingFolder);
  try {
    await window.api.fs.createLink(destination, importingPath, "hardlink");
  } catch (err) {
    if (parseError(err).data.kind === "fs:not-found") {
      throw err;
    }
    await window.api.fs.copy(destination, importingPath);
  }
  try {
    await window.api.fs.move(importingPath, stagedPath, { overwrite: true });
  } catch (err) {
    await window.api.fs.delete(importingPath);
    throw err;
  }
  log("info", "imported deployed file into staging", {
    destination: destination.path,
    stagedPath: stagedPath.path,
  });
}

/**
 * IPC for uploading a support bundle. The renderer builds the archive and collects the user's
 * description; main decides whether this build may upload, and does the upload.
 */
import path from "node:path";

import { SUPPORT_BUNDLE_MESSAGE_MAX_LENGTH, VortexError } from "@vortex/shared";

import { getVortexPath } from "../getVortexPath";
import { betterIpcMain } from "../ipc";
import { isSupportBundleUploadEnabled } from "./gate";
import { sendSupportBundle } from "./send";

/** Only an archive the bundle builder wrote may be uploaded, never an arbitrary file. */
function isBundleArchive(archivePath: string): boolean {
  const bundlesDir = path.join(getVortexPath("userData"), "temp", "support_bundles");
  const relative = path.relative(bundlesDir, path.resolve(archivePath));
  return (
    relative !== "" &&
    !relative.startsWith("..") &&
    !path.isAbsolute(relative) &&
    relative.toLowerCase().endsWith(".zip")
  );
}

export function initSupportBundleUploadIpc(): void {
  betterIpcMain.handle("support-bundle:upload-available", () =>
    Promise.resolve(isSupportBundleUploadEnabled()),
  );

  betterIpcMain.handle("support-bundle:send", async (_event, input) => {
    if (!isSupportBundleUploadEnabled()) {
      throw new VortexError("Support bundle upload is not available in this build", {
        kind: "not-supported",
        feature: "support-bundle-upload",
      });
    }
    if (input.message.trim() === "") {
      throw new VortexError("A description is needed to send a support bundle", {
        kind: "data-invalid",
        field: "message",
      });
    }
    // The dialog already stops typing at the limit; this catches anything that bypasses it.
    if (input.message.length > SUPPORT_BUNDLE_MESSAGE_MAX_LENGTH) {
      throw new VortexError(
        `A support bundle description can be at most ${SUPPORT_BUNDLE_MESSAGE_MAX_LENGTH} characters`,
        { kind: "data-invalid", field: "message" },
      );
    }
    if (
      input.nexusUsername === "" ||
      !Number.isInteger(input.nexusUserId) ||
      input.nexusUserId <= 0
    ) {
      throw new VortexError("A logged-in Nexus Mods user is needed to send a support bundle", {
        kind: "data-invalid",
        field: "nexusUserId",
      });
    }
    if (!isBundleArchive(input.archivePath)) {
      throw new VortexError("Not a support bundle archive", {
        kind: "data-invalid",
        field: "archivePath",
      });
    }

    return sendSupportBundle({ ...input, archivePath: path.resolve(input.archivePath) });
  });
}

/**
 * The names Vortex gives the files it keeps beside a deployment, as the app defines them; the tool
 * can't import the app's TypeScript, so each names where the app has it.
 */

/** Ends a game file set aside where a deployment replaced it: BACKUP_TAG in LinkingDeployment.ts. */
export const BACKUP_TAG = ".vortex_backup";

/** The tag in a folder a deployment made: LinkingActivator.NEW_TAG_NAME, which differs by platform. */
export const isFolderTag = (name) =>
  name === "__folder_managed_by_vortex" || name === ".__folder_managed_by_vortex";

/** Ends a copy waiting to move into place during an Apply run: copyPathOf in apply/apply.ts. */
export const COPY_SUFFIX = ".vortex_copy";

/**
 * The staging folder's record of the generated files deployed: DEPLOYED_GENERATED_FILES_RECORD_NAME
 * in deployedGeneratedFilesRecord.ts.
 */
export const GENERATED_FILES_RECORD = "vortex.deployed-generated-files.json";

/** A deployment manifest, or its copy in the staging folder, which carries a save time. */
export const isManifestFile = (name) => name.startsWith("vortex.deployment.");

import {
  isGeneratedFile,
  lockfileFiles,
  pathKeyOf,
  sameFile,
  type GeneratedFileSource,
  type Lockfile,
} from "@nexusmods/mod-pipeline";

/** Whether both list the same generated files: at the same destinations, with the same content. */
export function sameGeneratedFiles(
  lhs: readonly GeneratedFileSource[],
  rhs: readonly GeneratedFileSource[],
): boolean {
  const lhsByKey = new Map(lhs.map((file) => [pathKeyOf(file.destinationPath), file]));
  return (
    lhs.length === rhs.length &&
    rhs.every((file) => {
      const lhsFile = lhsByKey.get(pathKeyOf(file.destinationPath));
      return lhsFile !== undefined && sameFile(lhsFile, file);
    })
  );
}

/**
 * The lockfile with these generated files in place of the ones it had, each replacing any mod file
 * at its destination.
 */
export function replaceGeneratedFiles(
  lockfile: Lockfile,
  generatedFiles: readonly GeneratedFileSource[],
): Lockfile {
  const modFiles = lockfile.files.filter((file) => !isGeneratedFile(file));
  return { ...lockfile, files: lockfileFiles([...modFiles, ...generatedFiles]) };
}

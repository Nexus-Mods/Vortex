/** Why `plan` refused its inputs. */
export const PlanErrorCode = {
  /** a lockfile lists one destination twice */
  DuplicateDestination: "duplicate-destination",
  /** a destination is not a valid path under a scanned folder */
  InvalidScannedPath: "invalid-scanned-path",
  /** the disk scan is not sorted by path */
  UnsortedScan: "unsorted-scan",
  /** a destination is inside another destination */
  DestinationInsideDestination: "destination-inside-destination",
  /** a file or link on disk is where a destination needs a folder */
  FileWhereFolderNeeded: "file-where-folder-needed",
  /** a folder on disk is where a destination needs a file */
  FolderWhereFileNeeded: "folder-where-file-needed",
  /** a LINK has no current file */
  NoCurrentFile: "no-current-file",
  /** an UNLINK has no previous file */
  NoPreviousFile: "no-previous-file",
  /** the lockfiles are for different games */
  GameMismatch: "game-mismatch",
} as const;
export type PlanErrorCode = (typeof PlanErrorCode)[keyof typeof PlanErrorCode];

/** The error `plan` throws for inputs it can't plan, with a code a caller can report. */
export class PlanError extends Error {
  public readonly code: PlanErrorCode;

  public constructor(code: PlanErrorCode, message: string) {
    super(message);
    this.name = "PlanError";
    this.code = code;
  }
}

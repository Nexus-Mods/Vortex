/** How a write of a game's generated files through Apply ended. */
export const GeneratedFilesWriteStatus = {
  /** the files are on disk as declared, written now or already there */
  Written: "written",
  /** another program holds a file the write changes */
  HeldFile: "held-file",
  Failed: "failed",
} as const;
export type GeneratedFilesWriteStatus =
  (typeof GeneratedFilesWriteStatus)[keyof typeof GeneratedFilesWriteStatus];

/** A write of a game's generated files, as its caller reports it. */
export type GeneratedFilesWriteOutcome =
  | { status: typeof GeneratedFilesWriteStatus.Written }
  | { status: typeof GeneratedFilesWriteStatus.HeldFile; error: Error }
  | { status: typeof GeneratedFilesWriteStatus.Failed; error: Error; allowReport: boolean };

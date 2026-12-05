/// <reference lib="webworker" />

import type { Pattern } from "@nexusmods/paths";
import type { QualifiedPath, ResolvedPath } from "@nexusmods/paths";

/**
 * Filesystem operations.
 *
 * @public */
export interface FileSystem {
  /**
   * Copies a file or a directory.
   *
   * @param source - Source path to copy.
   * @param target - Target path to copy to.
   * @param options - Configures the copy.
   * `overwrite`: whether to overwrite the target path if it already exists. Otherwise throws.
   * `preserveModifiedTime`: if `true`, every copied entry, files and directories, has the
   * modification time of its source, to millisecond precision. No other timestamp is promised.
   * If omitted, the timestamps of the copy are unspecified: they differ between platforms.
   * See `docs/filesystem.md`.
   *
   * @throws {@link VortexError}
   * */
  copy(
    source: QualifiedPath,
    target: QualifiedPath,
    options?: { overwrite: boolean; preserveModifiedTime?: boolean },
  ): Promise<void>;

  /**
   * Moves a file or directory. The source path will be copied and
   * removed if the source and target are on different devices.
   *
   * @param source - Source path to move.
   * @param target - Target path to move to.
   * @param options - Whether to overwrite the target path if it already exists. Otherwise throws.
   *
   * @throws {@link VortexError}
   * */
  move(
    source: QualifiedPath,
    target: QualifiedPath,
    options?: { overwrite: boolean },
  ): Promise<void>;

  /** Reads data from a file.
   *
   * @throws {@link VortexError}
   * */
  readFile(path: QualifiedPath): Promise<Uint8Array>;

  /**
   * Writes data to a file.
   *
   * @throws {@link VortexError}
   * */
  writeFile(path: QualifiedPath, contents: Uint8Array): Promise<void>;

  /**
   * Creates a directory and all parent directories.
   *
   * @throws {@link VortexError}
   * */
  createDirectory(path: QualifiedPath): Promise<void>;

  /**
   * Deletes a file or an empty directory.
   *
   * @throws {@link VortexError}
   * */
  delete(path: QualifiedPath): Promise<void>;

  /**
   * Deletes a file or a directory recursively.
   *
   * @throws {@link VortexError}
   * */
  deleteRecursive(path: QualifiedPath): Promise<void>;

  /**
   * Returns the status of the entry.
   *
   * @param path - Path to query.
   * @param options - Whether to parse sym links explicitly or silently follow them.
   *
   * @throws {@link VortexError}
   * */
  stat(path: QualifiedPath, options?: { parseSymLink: boolean }): Promise<StatResult>;

  /**
   * Returns an async iterator to enumerate the directory.
   *
   * @param path - Directory to enumerate.
   * @param options - Configures the enumeration.
   *
   * @throws {@link VortexError}
   * */
  enumerateDirectory(
    path: QualifiedPath,
    options?: {
      includeStatus?: false;
      types?: "all" | "files" | "directories";
      recursive?: boolean;
      include?: Pattern;
      exclude?: Pattern;
    },
  ): Promise<AsyncIterableIterator<QualifiedPath, undefined>>;

  /**
   * Returns an async iterator to enumerate the directory.
   *
   * @param path - Directory to enumerate.
   * @param options - Configures the enumeration.
   *
   * @throws {@link VortexError}
   * */
  enumerateDirectory(
    path: QualifiedPath,
    options: {
      includeStatus: true | "symlink";
      types?: "all" | "files" | "directories";
      recursive?: boolean;
      include?: Pattern;
      exclude?: Pattern;
    },
  ): Promise<AsyncIterableIterator<[QualifiedPath, Status], undefined>>;

  /**
   * Returns an async iterator to enumerate the directory.
   *
   * @param path - Directory to enumerate.
   * @param options - Configures the enumeration.
   *
   * @throws {@link VortexError}
   * */
  enumerateDirectory(
    path: QualifiedPath,
    options?: {
      includeStatus?: boolean | "symlink";
      types?: "all" | "files" | "directories";
      recursive?: boolean;
      include?: Pattern;
      exclude?: Pattern;
    },
  ): Promise<AsyncIterableIterator<QualifiedPath | [QualifiedPath, Status]>>;

  /**
   * Creates a readable stream.
   *
   * @throws {@link VortexError}
   * */
  createStream(
    path: QualifiedPath,
    mode: "r",
    options?: { start?: number; end?: number },
  ): Promise<ReadableStream<Uint8Array>>;

  /**
   * Creates a writable stream.
   *
   * @throws {@link VortexError}
   * */
  createStream(
    path: QualifiedPath,
    mode: "w",
    options?: { start?: number },
  ): Promise<WritableStream<Uint8Array>>;

  /**
   * Creates a stream.
   *
   * @throws {@link VortexError}
   * */
  createStream(
    path: QualifiedPath,
    mode: string,
    options?: { start?: number; end?: number },
  ): Promise<ReadableStream<Uint8Array> | WritableStream<Uint8Array>>;

  /**
   * Creates a hardlink or symlink at `to` pointing to `from`.
   *
   * @throws {@link VortexError}
   * */
  createLink(from: QualifiedPath, to: QualifiedPath, type: "hardlink" | "symlink"): Promise<void>;

  /**
   * Sets the modification time of the file or directory at `path`.
   *
   * The time is stored to millisecond precision, finer parts of `modifiedTime` are dropped.
   * No other timestamp is changed or promised, see `docs/filesystem.md`. If `path` is a
   * symlink, the time of its target is set.
   *
   * Changing the contents of a directory changes its modification time, so set the time of a
   * directory after its contents are final.
   *
   * @throws {@link VortexError}
   * */
  setModifiedTime(path: QualifiedPath, modifiedTime: Temporal.Instant): Promise<void>;
}

/** @public */
export interface FileSystemBackend {
  copy(
    source: ResolvedPath,
    target: ResolvedPath,
    options?: { overwrite: boolean; preserveModifiedTime?: boolean },
  ): Promise<void>;

  move(source: ResolvedPath, target: ResolvedPath, options?: { overwrite: boolean }): Promise<void>;

  readFile(path: ResolvedPath): Promise<Uint8Array>;
  writeFile(path: ResolvedPath, contents: Uint8Array): Promise<void>;

  createDirectory(path: ResolvedPath): Promise<void>;

  delete(path: ResolvedPath): Promise<void>;
  deleteRecursive(path: ResolvedPath): Promise<void>;

  stat(path: ResolvedPath, options?: { parseSymLink: boolean }): Promise<StatResult>;

  enumerateDirectory(
    path: ResolvedPath,
    options?: {
      includeStatus?: false;
      types?: "all" | "files" | "directories";
      recursive?: boolean;
      include?: Pattern;
      exclude?: Pattern;
    },
  ): Promise<AsyncIterableIterator<ResolvedPath, undefined>>;

  enumerateDirectory(
    path: ResolvedPath,
    options: {
      includeStatus: true | "symlink";
      types?: "all" | "files" | "directories";
      recursive?: boolean;
      include?: Pattern;
      exclude?: Pattern;
    },
  ): Promise<AsyncIterableIterator<[ResolvedPath, Status], undefined>>;

  enumerateDirectory(
    path: ResolvedPath,
    options?: {
      includeStatus?: boolean | "symlink";
      types?: "all" | "files" | "directories";
      recursive?: boolean;
      include?: Pattern;
      exclude?: Pattern;
    },
  ): Promise<AsyncIterableIterator<ResolvedPath | [ResolvedPath, Status], undefined>>;

  createStream(
    path: ResolvedPath,
    mode: "r",
    options?: { start?: number; end?: number },
  ): Promise<ReadableStream<Uint8Array>>;
  createStream(
    path: ResolvedPath,
    mode: "w",
    options?: { start?: number },
  ): Promise<WritableStream<Uint8Array>>;

  createStream(
    path: ResolvedPath,
    mode: string,
    options?: { start?: number; end?: number },
  ): Promise<ReadableStream<Uint8Array> | WritableStream<Uint8Array>>;

  createLink(from: ResolvedPath, to: ResolvedPath, type: "hardlink" | "symlink"): Promise<void>;

  setModifiedTime(path: ResolvedPath, modifiedTime: Temporal.Instant): Promise<void>;
}

/** @public */
export type StatResult = { readonly exists: false } | ({ readonly exists: true } & Status);

/** @public */
export type Status = (FileStatus | DirectoryStatus) & SymLinkStatus;

/** @public */
export type StatusTime = {
  /** Time when entry data was last accessed. */
  readonly accessTime: Temporal.Instant;

  /** Time when entry data was last modified. */
  readonly modifiedTime: Temporal.Instant;

  /** Time when entry status was last changed. */
  readonly changeTime: Temporal.Instant;

  /** Time when entry was created. */
  readonly creationTime: Temporal.Instant;
};

/** @public */
export type SymLinkStatus =
  | { readonly isSymLink: false }
  | {
      readonly isSymLink: true;
      readonly symLinkData: SymLinkData;
    };

/** @public */
export type SymLinkData = StatusTime;

/** @public */
export type FileStatus = StatusTime & {
  readonly isFile: true;
  readonly size: number;
  readonly id: bigint;
  readonly deviceId: bigint;
  readonly hardlinkCount: number;
};

/** @public */
export type DirectoryStatus = StatusTime & {
  readonly isFile: false;
  readonly id: bigint;
  readonly deviceId: bigint;
  readonly hardlinkCount: number;
};

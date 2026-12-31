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

  /**
   * Watches the entries directly inside a directory.
   *
   * Resolves once the watch is established: every change made after that is observed.
   * Changes deeper in the tree are not reported, except that a subdirectory itself can
   * be created or deleted. When the directory itself is deleted or moved, the watcher
   * reports it as `deleted` and completes.
   *
   * Events are hints about the state of a path once it settled, see {@link WatchEvent}.
   * The operating system's own events are neither complete nor consistent, see
   * `docs/filesystem.md`.
   *
   * @param path - Directory to watch. Has to exist.
   * @param options - Configures the watch.
   *
   * @throws {@link VortexError}
   * */
  watchDirectory(path: QualifiedPath, options?: DirectoryWatchOptions): Promise<FileWatcher>;

  /**
   * Watches a single file, which does not have to exist yet.
   *
   * Replacing the file (an atomic save writes a temporary file and renames it over the
   * target) is an ordinary change. The directory the file is in has to exist. If it is
   * deleted, the watcher reports the file as `deleted` and completes.
   *
   * @param path - File to watch.
   * @param options - Configures the watch.
   *
   * @throws {@link VortexError}
   * */
  watchFile(path: QualifiedPath, options?: FileWatchOptions): Promise<FileWatcher>;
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

  watchDirectory(
    path: ResolvedPath,
    options?: DirectoryWatchOptions,
  ): Promise<FileWatcher<ResolvedPath>>;

  watchFile(path: ResolvedPath, options?: FileWatchOptions): Promise<FileWatcher<ResolvedPath>>;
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

/**
 * A change reported by a {@link FileWatcher}.
 *
 * `created`, `modified` and `deleted` describe the state of `path` after the
 * changes settled: `deleted` means it no longer exists, the other two mean it
 * exists. `created` hints that a name appeared (a new file, a rename, an atomic
 * save that swapped a temporary file in), `modified` that the contents changed.
 * A rename is a `deleted` for the old path and a `created` for the new one, with
 * no promise that they arrive together.
 *
 * `rescan` means the watcher cannot be sure it reported everything, or that
 * `reconcileInterval` elapsed without a change. Read `path`, the watched path,
 * again. A consumer that handles `rescan` is correct whatever else happens.
 *
 * @template P - The path type: {@link QualifiedPath} for a {@link FileSystem},
 * {@link ResolvedPath} for a {@link FileSystemBackend}.
 *
 * @public */
export type WatchEvent<P = QualifiedPath> = {
  readonly kind: "created" | "modified" | "deleted" | "rescan";
  readonly path: P;
};

/**
 * Yields batches of changes, each with at most one event per path and in no
 * particular order. The iterator is done once the watcher stops: it was closed,
 * its `signal` aborted, or the watched path went away.
 *
 * Breaking out of a `for await`, {@link FileWatcher.close} and `await using` all
 * stop the watcher, and stopping twice is fine. A pending `next()` resolves as
 * done. A failure while watching makes `next()` throw a {@link VortexError}, after
 * which the iterator is done.
 *
 * @public */
export interface FileWatcher<P = QualifiedPath>
  extends AsyncIterableIterator<readonly WatchEvent<P>[], undefined>, AsyncDisposable {
  /** Stops the watcher. No events are delivered afterwards. Safe to call repeatedly. */
  close(): Promise<void>;
}

/** @public */
export interface FileWatchOptions {
  /**
   * How long a path has to be quiet before its events are delivered, so that a
   * burst of notifications (a save is several) becomes one event. A path that
   * never goes quiet is still delivered after a bounded wait.
   */
  settleTime?: Temporal.Duration;

  /**
   * An upper bound on how long a change the operating system never reported can
   * stay unnoticed. Whenever the watcher has been quiet for this long it checks
   * that the watched path still exists and emits a `rescan` event. The default is
   * shorter on recognized network filesystems. `false` turns it off.
   */
  reconcileInterval?: Temporal.Duration | false;

  /** Stops the watcher when aborted. The iterator completes, it does not throw. */
  signal?: AbortSignal;
}

/** @public */
export interface DirectoryWatchOptions extends FileWatchOptions {
  /** Only report entries whose path matches. Same matching as `enumerateDirectory`. */
  include?: Pattern;
}

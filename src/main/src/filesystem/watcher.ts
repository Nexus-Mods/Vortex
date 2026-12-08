import { watch } from "node:fs";
import type { FSWatcher } from "node:fs";
import { statfs } from "node:fs/promises";
import { join } from "node:path";

import { matches } from "@vortex/shared/filesystem";
import type {
  FileWatcher,
  Pattern,
  ResolvedPath,
  StatResult,
  WatchEvent,
} from "@vortex/shared/filesystem";

/** How long a path has to be quiet before its events are delivered. */
const SETTLE_MS = 50;

/** A path that never goes quiet is delivered after this long anyway. */
const MAX_SETTLE_WAIT_MS = 1000;

/** How long a watcher may be quiet before it checks on the directory and reports `rescan`. */
export const RECONCILE_MS = 5 * 60 * 1000;

/** The same on a network filesystem, where changes made elsewhere are often never reported. */
export const RECONCILE_REMOTE_MS = 30 * 1000;

/** More distinct changed paths than this within one settle window become a `rescan`. */
const MAX_DIRTY_PATHS = 4096;

/**
 * `f_type` of network and virtual filesystems, from `linux/magic.h`: NFS, SMB, SMB2,
 * CIFS, FUSE, 9p, CephFS and AFS.
 */
const REMOTE_FILESYSTEM_TYPES = new Set([
  0x6969, 0x517b, 0xfe534d42, 0xff534d42, 0x65735546, 0x01021997, 0x00c36400, 0x5346414f,
]);

/**
 * Whether `path` is on a network or virtual filesystem we recognize. Only Linux can
 * tell, everywhere else, and for anything that fails, this is false.
 */
export async function isRemoteFilesystem(path: string): Promise<boolean> {
  if (process.platform !== "linux") return false;

  try {
    return REMOTE_FILESYSTEM_TYPES.has((await statfs(path)).type);
  } catch {
    return false;
  }
}

export type NodeWatcherOptions = {
  /** The directory that is watched. For a single file, the directory it is in. */
  directory: ResolvedPath;

  /** The name of the one file to report. Without it every entry of `directory` is. */
  file?: string;

  include?: Pattern;
  settleMs?: number;

  /** `undefined` turns the reconcile check off. */
  reconcileMs: number | undefined;

  signal?: AbortSignal;

  /** Looks at a path. A path that does not exist is `{ exists: false }`. */
  stat: (path: ResolvedPath) => Promise<StatResult>;
};

type Batch = readonly WatchEvent<ResolvedPath>[];

/**
 * Watches a directory with `fs.watch` and turns what the operating system reports into
 * what {@link FileWatcher} promises: bursts become one batch, and what happened to a path
 * is decided by looking at it afterwards instead of trusting `rename` and `change`.
 *
 * The constructor starts the watch, so it throws what `fs.watch` throws and is already
 * armed when it returns.
 */
export class NodeWatcher implements FileWatcher<ResolvedPath> {
  readonly #options: NodeWatcherOptions;
  readonly #fsWatcher: FSWatcher;

  /** What is reported for the watcher itself: the directory, or the one file. */
  readonly #rootPath: ResolvedPath;

  // Names that changed since the last flush, and whether one of the events was a `rename`.
  readonly #identity: Promise<{ id: bigint; deviceId: bigint } | undefined>;

  #dirty = new Map<string, boolean>();
  #rescan = false;
  #overflowed = false;

  #settleTimer: NodeJS.Timeout | undefined;
  #maxWaitTimer: NodeJS.Timeout | undefined;
  #reconcileTimer: NodeJS.Timeout | undefined;
  #flushing = false;
  #flushAgain = false;
  #stopped = false;

  // Delivery to whoever reads the watcher.
  readonly #batches: Batch[] = [];
  readonly #readers: {
    resolve: (result: IteratorResult<Batch, undefined>) => void;
    reject: (error: unknown) => void;
  }[] = [];
  #failure: { error: unknown } | undefined;

  constructor(options: NodeWatcherOptions) {
    this.#options = options;
    this.#rootPath =
      options.file === undefined ? options.directory : join(options.directory, options.file);

    this.#fsWatcher = watch(options.directory, { persistent: false }, (eventType, name) =>
      this.#onEvent(eventType === "rename", name),
    );
    this.#fsWatcher.on("error", (error) => void this.#onWatchError(error));

    // What the watch is on, to tell it from a directory of the same name created later.
    this.#identity = options.stat(options.directory).then(
      (status) =>
        status.exists && "id" in status ? { id: status.id, deviceId: status.deviceId } : undefined,
      () => undefined,
    );

    const { signal } = options;
    if (signal?.aborted === true) {
      void this.close();
      return;
    }
    signal?.addEventListener("abort", this.#onAbort, { once: true });

    this.#armReconcile();
  }

  next(): Promise<IteratorResult<Batch, undefined>> {
    const batch = this.#batches.shift();
    if (batch !== undefined) return Promise.resolve({ done: false, value: batch });

    if (this.#failure !== undefined) {
      const { error } = this.#failure;
      this.#failure = undefined;
      // oxlint-disable-next-line typescript/prefer-promise-reject-errors
      return Promise.reject(error); // whatever `stat` or `fs.watch` threw
    }

    if (this.#stopped) return Promise.resolve({ done: true, value: undefined });

    return new Promise((resolve, reject) => {
      this.#readers.push({ resolve, reject });
    });
  }

  async return(): Promise<IteratorResult<Batch, undefined>> {
    await this.close();
    return { done: true, value: undefined };
  }

  /** Stops watching. Nothing is delivered afterwards, and stopping again does nothing. */
  close(): Promise<void> {
    this.#batches.length = 0;
    this.#failure = undefined;
    this.#stop();
    return Promise.resolve();
  }

  [Symbol.asyncIterator](): this {
    return this;
  }

  [Symbol.asyncDispose](): Promise<void> {
    return this.close();
  }

  readonly #onAbort = (): void => {
    void this.close();
  };

  #onEvent(isRename: boolean, name: string | null): void {
    if (this.#stopped) return;
    this.#armReconcile();

    // Even an event that is not reported schedules a flush, because a flush also looks at
    // the directory itself: its removal is reported under its own name, which a filter
    // would drop.
    if (name === null) {
      this.#rescan = true;
    } else if (!this.#overflowed && this.#isReported(name)) {
      // Always the name the file was asked for, not how the system spelled it.
      const key = this.#options.file ?? name;
      const renamed = this.#dirty.get(key);

      if (renamed === undefined && this.#dirty.size >= MAX_DIRTY_PATHS) {
        // Too many to list: have the consumer read everything again.
        this.#dirty.clear();
        this.#overflowed = true;
        this.#rescan = true;
      } else {
        this.#dirty.set(key, isRename || renamed === true);
      }
    }

    clearTimeout(this.#settleTimer);
    this.#settleTimer = setTimeout(() => void this.#flush(), this.#options.settleMs ?? SETTLE_MS);
    this.#settleTimer.unref();

    // A path that keeps changing never goes quiet, so there is also an upper bound.
    // It grows with a long `settleTime`, which would otherwise never get to apply.
    const settleMs = this.#options.settleMs ?? SETTLE_MS;
    this.#maxWaitTimer ??= setTimeout(
      () => void this.#flush(),
      Math.max(MAX_SETTLE_WAIT_MS, settleMs * 2),
    );
    this.#maxWaitTimer.unref();
  }

  #isReported(name: string): boolean {
    const { file, include, directory } = this.#options;

    if (file !== undefined) {
      // Windows and macOS file systems are case insensitive by default.
      return process.platform === "linux"
        ? name === file
        : name.toLowerCase() === file.toLowerCase();
    }

    return include === undefined || matches(join(directory, name), include);
  }

  /** One at a time: a flush requested while one runs happens right after it. */
  async #flush(): Promise<void> {
    if (this.#stopped) return;
    if (this.#flushing) {
      this.#flushAgain = true;
      return;
    }

    this.#flushing = true;
    try {
      await this.#flushNow();
    } catch (error) {
      this.#fail(error);
    } finally {
      this.#flushing = false;
    }

    if (this.#flushAgain && !this.#stopped) {
      this.#flushAgain = false;
      await this.#flush();
    }
  }

  async #flushNow(): Promise<void> {
    clearTimeout(this.#settleTimer);
    clearTimeout(this.#maxWaitTimer);
    this.#settleTimer = undefined;
    this.#maxWaitTimer = undefined;

    const dirty = this.#dirty;
    let rescan = this.#rescan;
    this.#dirty = new Map();
    this.#rescan = false;
    this.#overflowed = false;

    if (!(await this.#directoryExists())) return;

    const events: WatchEvent<ResolvedPath>[] = [];
    await Promise.all(
      [...dirty].map(async ([name, renamed]) => {
        const path = join(this.#options.directory, name);

        let status: StatResult;
        try {
          status = await this.#options.stat(path);
        } catch {
          // Can't tell what happened to it, so the consumer has to look itself.
          rescan = true;
          return;
        }

        if (!status.exists) {
          events.push({ kind: "deleted", path });
        } else if (renamed) {
          events.push({ kind: "created", path });
        } else if (status.isFile) {
          events.push({ kind: "modified", path });
        }
        // A directory whose contents changed is not a change of the directory.
      }),
    );

    if (this.#stopped) return;
    if (rescan) events.push({ kind: "rescan", path: this.#rootPath });
    if (events.length > 0) this.#deliver(events);

    this.#armReconcile();
  }

  /**
   * Looks at the watched directory. If it is gone, reports the root as deleted and stops,
   * and returns false.
   */
  async #directoryExists(): Promise<boolean> {
    const status = await this.#options.stat(this.#options.directory);
    if (this.#stopped) return false;

    // A directory deleted and created again is a different one: `fs.watch` stays on the
    // old, gone, directory and would never report anything again.
    const identity = await this.#identity;
    if (
      status.exists &&
      (identity === undefined ||
        !("id" in status) ||
        (status.id === identity.id && status.deviceId === identity.deviceId))
    ) {
      return true;
    }
    if (this.#stopped) return false;

    this.#deliver([{ kind: "deleted", path: this.#rootPath }]);
    this.#stop();
    return false;
  }

  /** Called on every bit of activity: the watcher has to be quiet for the whole interval. */
  #armReconcile(): void {
    const { reconcileMs } = this.#options;
    if (reconcileMs === undefined || this.#stopped) return;

    clearTimeout(this.#reconcileTimer);
    this.#reconcileTimer = setTimeout(() => void this.#reconcile(), reconcileMs);
    this.#reconcileTimer.unref();
  }

  async #reconcile(): Promise<void> {
    if (this.#stopped) return;
    if (this.#flushing) {
      this.#armReconcile();
      return;
    }

    try {
      if (!(await this.#directoryExists())) return;
    } catch (error) {
      this.#fail(error);
      return;
    }

    this.#deliver([{ kind: "rescan", path: this.#rootPath }]);
    this.#armReconcile();
  }

  /** `fs.watch` failed. When the directory is gone that is what happened, otherwise it is an error. */
  async #onWatchError(error: unknown): Promise<void> {
    if (this.#stopped) return;

    try {
      if (!(await this.#options.stat(this.#options.directory)).exists) {
        this.#deliver([{ kind: "deleted", path: this.#rootPath }]);
        this.#stop();
        return;
      }
    } catch {
      // report the original error
    }

    this.#fail(error);
  }

  #deliver(batch: Batch): void {
    const reader = this.#readers.shift();
    if (reader === undefined) {
      this.#batches.push(batch);
    } else {
      reader.resolve({ done: false, value: batch });
    }
  }

  #fail(error: unknown): void {
    if (this.#stopped) return;

    // The first reader gets the error, so it has to be taken before stopping answers them all.
    const reader = this.#readers.shift();
    this.#stop();

    if (reader === undefined) {
      this.#failure = { error };
    } else {
      reader.reject(error);
    }
  }

  /** Stops the watch and answers every reader that is still waiting as done. */
  #stop(): void {
    if (!this.#stopped) {
      this.#stopped = true;

      clearTimeout(this.#settleTimer);
      clearTimeout(this.#maxWaitTimer);
      clearTimeout(this.#reconcileTimer);
      this.#options.signal?.removeEventListener("abort", this.#onAbort);

      try {
        this.#fsWatcher.close();
      } catch {
        // already closed
      }
    }

    for (const reader of this.#readers.splice(0)) {
      reader.resolve({ done: true, value: undefined });
    }
  }
}

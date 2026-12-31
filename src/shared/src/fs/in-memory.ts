import { matches, type Pattern } from "@nexusmods/paths";
import type { QualifiedPath } from "@nexusmods/paths";

import { VortexError } from "../errors/base";
import type {
  DirectoryStatus,
  DirectoryWatchOptions,
  FileStatus,
  FileSystem,
  FileWatcher,
  FileWatchOptions,
  StatResult,
  Status,
  StatusTime,
  WatchEvent,
} from "./filesystem";
import type { Node, DirNode, FileNode, SymlinkNode, WalkFailure } from "./in-memory-store";
import { InMemoryStore, MAX_SYMLINK_DEPTH } from "./in-memory-store";

/** How to move the fake's clock: to an instant, or relative to the current time. */
export type ClockChange =
  | { to: Temporal.Instant; by?: never }
  | { by: Temporal.DurationLike; to?: never };

/** The reconcile interval of a watcher that is not given one, like the Node backend's. */
const DEFAULT_RECONCILE_INTERVAL = Temporal.Duration.from({ minutes: 5 });

export class InMemoryFS implements FileSystem {
  readonly #store: InMemoryStore;
  readonly #watchers = new Set<InMemoryWatcher>();

  constructor(store: InMemoryStore) {
    this.#store = store;
  }

  /** The instant the next write will be stamped with. */
  get now(): Temporal.Instant {
    return this.#store.now;
  }

  /**
   * Moves the fake's clock, which never moves on its own. It starts at `TimeSeed`, and entries
   * are stamped with the clock at the time of the operation.
   *
   * `to` sets it to an instant, `by` moves it relative to the current time. Either can move it
   * backwards.
   */
  changeClock(change: ClockChange): void {
    this.#store.setNow(change.to !== undefined ? change.to : this.#store.now.add(change.by));

    // A watcher that has been quiet for its reconcile interval reports a rescan.
    for (const watcher of this.#watchers) {
      if (watcher.isDueForRescan(this.#store.now)) {
        watcher.deliver([{ kind: "rescan", path: watcher.root }], this.#store.now);
      }
    }
  }

  /**
   * Adding, removing or renaming an entry changes the modification and change time of the
   * directory it happens in, like on a real filesystem. The store never does this itself,
   * so seeding through the builder leaves the times it was given alone.
   */
  #touchDirectory(dir: DirNode): void {
    dir.times = { ...dir.times, modifiedTime: this.#store.now, changeTime: this.#store.now };
  }

  async copy(
    source: QualifiedPath,
    target: QualifiedPath,
    options?: { overwrite: boolean; preserveModifiedTime?: boolean },
  ): Promise<void> {
    const lookup = this.#store.lookup(source);
    if (!lookup.ok) return throwFsFailure(lookup.failure);

    // Copying onto an existing file replaces it (Node removes it first), so its directory
    // changes. Copying onto an existing directory goes into it, which leaves its parent alone.
    const existing = this.#store.lookup(target, { parseSymLink: true });
    const intoDirectory = existing.ok && existing.node.type === "dir";

    const clone = this.#cloneSubtree(lookup.node, options?.preserveModifiedTime === true);
    const attached = this.#store.attach(target, clone, { overwrite: options?.overwrite });
    if (!attached.ok) return throwFsFailure(attached.failure);
    if (!intoDirectory) this.#touchDirectory(attached.parent);

    this.#emit([{ kind: existing.ok ? "modified" : "created", path: target }]);
  }

  async move(
    source: QualifiedPath,
    target: QualifiedPath,
    options?: { overwrite: boolean },
  ): Promise<void> {
    const overwrite = options?.overwrite ?? false;

    // Pre-check the target before detaching the source: a failed move must
    // never lose the source.
    const existing = this.#store.lookup(target, { parseSymLink: true });
    if (existing.ok) {
      if (!overwrite || target.path === target.root) {
        return throwFsFailure({ type: "target-exists", path: target });
      }
    } else if (existing.failure.type !== "missing-entry") {
      return throwFsFailure(existing.failure);
    } else {
      const parent = this.#store.lookup(target.parent());
      if (!parent.ok) return throwFsFailure(parent.failure);
      if (parent.node.type !== "dir") {
        throw new VortexError(`Cannot move to '${target.value}': parent is not a directory`, {
          kind: "fs:not-a-directory",
          path: target.value,
        });
      }
    }

    const detached = this.#store.detach(source);
    if (!detached.ok) return throwFsFailure(detached.failure);

    detached.node.name = target.basename;
    const attached = this.#store.attach(target, detached.node, { overwrite });
    if (!attached.ok) {
      this.#store.attach(source, detached.node, { overwrite: true });
      return throwFsFailure(attached.failure);
    }

    // Both parents change, and it's the same directory for a rename within one.
    this.#touchDirectory(detached.parent);
    this.#touchDirectory(attached.parent);

    // The entry itself only gets a new change time: a rename moves it, nothing in it is written.
    detached.node.times = { ...detached.node.times, changeTime: this.#store.now };

    this.#emit([
      { kind: "deleted", path: source },
      { kind: "created", path: target },
    ]);
  }

  async createDirectory(path: QualifiedPath): Promise<void> {
    // The directories that are about to be created, outermost first.
    const missing: QualifiedPath[] = [];
    for (let current = path; current.path !== current.root; current = current.parent()) {
      if (!this.#store.lookup(current).ok) missing.unshift(current);
    }

    const ensured = this.#store.ensureDirectory(path);
    if (!ensured.ok) return throwFsFailure(ensured.failure);
    if (ensured.modified !== undefined) this.#touchDirectory(ensured.modified);

    this.#emit(missing.map((created) => ({ kind: "created", path: created })));
  }

  async delete(path: QualifiedPath): Promise<void> {
    const removed = this.#store.removeEntry(path);
    if (!removed.ok) return throwFsFailure(removed.failure);
    this.#touchDirectory(removed.parent);

    this.#emit([{ kind: "deleted", path }]);
  }

  async deleteRecursive(path: QualifiedPath): Promise<void> {
    const detached = this.#store.detach(path);
    if (!detached.ok) return throwFsFailure(detached.failure);
    this.#touchDirectory(detached.parent);

    this.#emit([{ kind: "deleted", path }]);
  }

  async createLink(
    from: QualifiedPath,
    to: QualifiedPath,
    type: "hardlink" | "symlink",
  ): Promise<void> {
    if (type === "hardlink") {
      // link() does not follow symlinks: it links the entry itself
      const lookup = this.#store.lookup(from, { parseSymLink: true });
      if (!lookup.ok) return throwFsFailure(lookup.failure);

      const attached = this.#store.attach(to, lookup.node);
      if (!attached.ok) return throwFsFailure(attached.failure);
      this.#touchDirectory(attached.parent);

      // The link count of the entry changed. Hardlinks share one node, so every path sees it.
      lookup.node.times = { ...lookup.node.times, changeTime: this.#store.now };

      this.#emit([{ kind: "created", path: to }]);
      return;
    }

    if (type === "symlink") {
      // symlink() does not require the target to exist: dangling links are fine
      const node = {
        type: "symlink",
        id: this.#store.nextId(),
        name: to.basename,
        times: this.#store.freshTimes(),
        target: from,
      } satisfies SymlinkNode;

      const attached = this.#store.attach(to, node);
      if (!attached.ok) return throwFsFailure(attached.failure);
      this.#touchDirectory(attached.parent);

      this.#emit([{ kind: "created", path: to }]);
      return;
    }

    const exhausted: never = type;
    throw new Error(
      `Cannot create link from '${from.value}' to '${to.value}': unknown type '${String(exhausted)}'`,
    );
  }

  async setModifiedTime(path: QualifiedPath, modifiedTime: Temporal.Instant): Promise<void> {
    const lookup = this.#store.lookup(path);
    if (!lookup.ok) return throwFsFailure(lookup.failure);

    // Like the real filesystem: millisecond precision, and the change time moves to "now".
    lookup.node.times = {
      ...lookup.node.times,
      modifiedTime: Temporal.Instant.fromEpochMilliseconds(modifiedTime.epochMilliseconds),
      changeTime: this.#store.now,
    };

    // A directory's own times changing is not a change of the directory.
    if (lookup.node.type !== "dir") this.#emit([{ kind: "modified", path }]);
  }

  async writeFile(path: QualifiedPath, contents: Uint8Array): Promise<void> {
    const { target, existing } = this.#writeTarget(path);

    if (existing !== undefined) {
      if (existing.type !== "file") {
        throw new VortexError(`Cannot write to '${target.value}': not a file`, {
          kind: "fs:not-a-file",
          path: target.value,
        });
      }

      existing.contents = contents;
      existing.times = {
        ...existing.times,
        modifiedTime: this.#store.now,
        changeTime: this.#store.now,
      };

      this.#emit([{ kind: "modified", path: target }]);
      return;
    }

    const node = {
      type: "file",
      id: this.#store.nextId(),
      name: target.basename,
      times: this.#store.freshTimes(),
      contents,
    } satisfies FileNode;

    const attached = this.#store.attach(target, node);
    if (!attached.ok) return throwFsFailure(attached.failure);
    this.#touchDirectory(attached.parent);

    this.#emit([{ kind: "created", path: target }]);
  }

  async readFile(path: QualifiedPath): Promise<Uint8Array> {
    const lookup = this.#store.lookup(path);
    if (!lookup.ok) return throwFsFailure(lookup.failure);

    const node = lookup.node;
    if (node.type !== "file") {
      throw new VortexError(`Cannot read '${path.value}': not a file`, {
        kind: "fs:not-a-file",
        path: path.value,
      });
    }

    return node.contents;
  }

  async stat(path: QualifiedPath, options?: { parseSymLink: boolean }): Promise<StatResult> {
    const lookup = this.#store.lookup(path, { parseSymLink: options?.parseSymLink ?? false });
    if (!lookup.ok) {
      if (lookup.failure.type === "missing-entry") return { exists: false };
      return throwFsFailure(lookup.failure);
    }

    const node = lookup.node;
    if (node.type !== "symlink") {
      return { exists: true, isSymLink: false, ...statusOf(node) };
    }

    const resolved = this.#store.lookup(node.target);
    if (!resolved.ok) {
      if (resolved.failure.type === "missing-entry") return { exists: false };
      return throwFsFailure(resolved.failure);
    }

    return {
      exists: true,
      isSymLink: true,
      symLinkData: node.times,
      ...statusOf(resolved.node),
    } satisfies StatResult;
  }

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
  enumerateDirectory(
    path: QualifiedPath,
    options?: {
      includeStatus?: boolean | "symlink";
      types?: "all" | "files" | "directories";
      recursive?: boolean;
      include?: Pattern;
      exclude?: Pattern;
    },
  ): Promise<AsyncIterableIterator<QualifiedPath | [QualifiedPath, Status], undefined>>;
  async enumerateDirectory(
    path: QualifiedPath,
    options?: {
      includeStatus?: boolean | "symlink";
      types?: "all" | "files" | "directories";
      recursive?: boolean;
      include?: Pattern;
      exclude?: Pattern;
    },
  ): Promise<AsyncIterableIterator<QualifiedPath | [QualifiedPath, Status], undefined>> {
    const resolved = this.#store.lookup(path);
    if (!resolved.ok) return throwFsFailure(resolved.failure);

    if (resolved.node.type !== "dir") {
      throw new VortexError(`Cannot enumerate '${path.value}': not a directory`, {
        kind: "fs:not-a-directory",
        path: path.value,
      });
    }

    return this.#visit(resolved.node, path, options ?? {});
  }

  async *#visit(
    node: DirNode,
    nodePath: QualifiedPath,
    options: {
      includeStatus?: boolean | "symlink";
      types?: "all" | "files" | "directories";
      recursive?: boolean;
      include?: Pattern;
      exclude?: Pattern;
    },
  ): AsyncGenerator<QualifiedPath | [QualifiedPath, Status], undefined, undefined> {
    for (const child of node.children.values()) {
      const childPath = nodePath.join(child.name);

      const filtered =
        (options.types === "files" && child.type !== "file") ||
        (options.types === "directories" && child.type !== "dir") ||
        (options.include !== undefined && !matches(childPath.value, options.include)) ||
        (options.exclude !== undefined && matches(childPath.value, options.exclude));

      if (!filtered) {
        const withStatus = options.includeStatus ?? false;
        if (!withStatus) {
          yield childPath;
        } else {
          const status = await this.stat(childPath, { parseSymLink: withStatus === "symlink" });
          if (status.exists) yield [childPath, status];
        }
      }

      if (options.recursive === true && child.type === "dir") {
        yield* this.#visit(child, childPath, options);
      }
    }
  }

  createStream(
    path: QualifiedPath,
    mode: "r",
    options?: { start?: number; end?: number },
  ): Promise<ReadableStream>;
  createStream(
    path: QualifiedPath,
    mode: "w",
    options?: { start?: number },
  ): Promise<WritableStream>;
  createStream(
    path: QualifiedPath,
    mode: string,
    options?: { start?: number; end?: number },
  ): Promise<ReadableStream | WritableStream>;
  async createStream(
    path: QualifiedPath,
    mode: string,
    options?: { start?: number; end?: number },
  ): Promise<ReadableStream | WritableStream> {
    if (mode === "r") {
      const lookup = this.#store.lookup(path);
      if (!lookup.ok) return throwFsFailure(lookup.failure);

      const node = lookup.node;
      if (node.type !== "file") {
        throw new VortexError(`Cannot create stream for '${path.value}': not a file`, {
          kind: "fs:not-a-file",
          path: path.value,
        });
      }

      const bytes = node.contents;
      const start = options?.start ?? 0;
      const end = options?.end === undefined ? bytes.length : options.end + 1;

      return new ReadableStream({
        start(controller) {
          controller.enqueue(bytes.slice(start, end));
          controller.close();
        },
      });
    }

    if (mode === "w") {
      const { target, existing } = this.#writeTarget(path);

      if (existing !== undefined && existing.type !== "file") {
        throw new VortexError(`Cannot create stream for '${target.value}': not a file`, {
          kind: "fs:not-a-file",
          path: target.value,
        });
      }

      let node: FileNode;
      if (existing !== undefined) {
        node = existing;
        node.contents = new Uint8Array(0);
        node.times = {
          ...node.times,
          modifiedTime: this.#store.now,
          changeTime: this.#store.now,
        };
      } else {
        node = {
          type: "file",
          id: this.#store.nextId(),
          name: target.basename,
          times: this.#store.freshTimes(),
          contents: new Uint8Array(0),
        } satisfies FileNode;

        const attached = this.#store.attach(target, node);
        if (!attached.ok) return throwFsFailure(attached.failure);
        this.#touchDirectory(attached.parent);
      }

      this.#emit([{ kind: existing !== undefined ? "modified" : "created", path: target }]);

      let committed = new Uint8Array(options?.start ?? 0);
      node.contents = committed;

      const store = this.#store;
      const emit = (events: WatchEvent[]) => this.#emit(events);
      return new WritableStream<Uint8Array>({
        write(chunk) {
          const merged = new Uint8Array(committed.length + chunk.length);
          merged.set(committed);
          merged.set(chunk, committed.length);
          committed = merged;
          node.contents = merged;

          // Every write changes the file, not just opening the stream.
          node.times = { ...node.times, modifiedTime: store.now, changeTime: store.now };
          emit([{ kind: "modified", path: target }]);
        },
      });
    }

    throw new Error(`Cannot create stream for '${path.value}': unknown mode '${mode}'`);
  }

  async watchDirectory(path: QualifiedPath, options?: DirectoryWatchOptions): Promise<FileWatcher> {
    const lookup = this.#store.lookup(path);
    if (!lookup.ok) return throwFsFailure(lookup.failure);
    if (lookup.node.type !== "dir") {
      throw new VortexError(`Cannot watch '${path.value}': not a directory`, {
        kind: "fs:not-a-directory",
        path: path.value,
      });
    }

    return this.#startWatcher(path, path, options, options?.include);
  }

  async watchFile(path: QualifiedPath, options?: FileWatchOptions): Promise<FileWatcher> {
    const directory = path.parent();
    const parent = this.#store.lookup(directory);
    if (!parent.ok) return throwFsFailure(parent.failure);
    if (parent.node.type !== "dir") {
      throw new VortexError(`Cannot watch '${path.value}': parent is not a directory`, {
        kind: "fs:not-a-directory",
        path: directory.value,
      });
    }

    const own = this.#store.lookup(path);
    if (own.ok && own.node.type === "dir") {
      throw new VortexError(`Cannot watch '${path.value}': not a file`, {
        kind: "fs:not-a-file",
        path: path.value,
      });
    }

    return this.#startWatcher(directory, path, options, undefined);
  }

  #startWatcher(
    directory: QualifiedPath,
    root: QualifiedPath,
    options: FileWatchOptions | undefined,
    include: Pattern | undefined,
  ): FileWatcher {
    const reconcile =
      options?.reconcileInterval === false
        ? undefined
        : (options?.reconcileInterval ?? DEFAULT_RECONCILE_INTERVAL);

    const watcher = new InMemoryWatcher({
      directory,
      root,
      isFile: root !== directory,
      include,
      reconcile,
      now: this.#store.now,
      onStop: (stopped) => this.#watchers.delete(stopped),
    });
    this.#watchers.add(watcher);

    const signal = options?.signal;
    if (signal?.aborted === true) {
      void watcher.close();
    } else {
      signal?.addEventListener("abort", () => void watcher.close(), { once: true });
    }

    return watcher;
  }

  /**
   * Tells every watcher what an operation changed, as one batch per watcher. A watcher whose
   * directory was deleted, or is inside one that was, reports itself deleted and completes.
   */
  #emit(events: WatchEvent[]): void {
    const now = this.#store.now;

    for (const watcher of this.#watchers) {
      if (events.some((event) => event.kind === "deleted" && watcher.isInside(event.path))) {
        watcher.deliver([{ kind: "deleted", path: watcher.root }], now);
        watcher.end();
        continue;
      }

      // One event per path, the last one wins.
      const reported = new Map<string, WatchEvent>();
      for (const event of events) {
        if (watcher.reports(event.path)) reported.set(event.path.value.toLowerCase(), event);
      }
      if (reported.size > 0) watcher.deliver([...reported.values()], now);
    }
  }

  /**
   * Deep-clones a node and its whole subtree with fresh ids. File contents
   * are copied by value; a hardlink inside the copied tree splits into
   * independent nodes, matching `cp` behavior.
   *
   * The times of a copy are unspecified unless `preserveModifiedTime` is set,
   * so the fake picks fresh ones: a caller that forgot the option then shows
   * up in tests. With the option only the modification time is carried over,
   * which is all `FileSystem.copy` promises.
   */
  #cloneSubtree(node: Node, preserveModifiedTime: boolean): Node {
    const times: StatusTime = preserveModifiedTime
      ? { ...this.#store.freshTimes(), modifiedTime: node.times.modifiedTime }
      : this.#store.freshTimes();

    if (node.type === "file") {
      return {
        type: "file",
        id: this.#store.nextId(),
        name: node.name,
        times,
        contents: node.contents.slice(),
      };
    }

    if (node.type === "symlink") {
      return {
        type: "symlink",
        id: this.#store.nextId(),
        name: node.name,
        times,
        target: node.target,
      };
    }

    const children = new Map<string, Node>();
    for (const [key, child] of node.children) {
      children.set(key, this.#cloneSubtree(child, preserveModifiedTime));
    }

    return {
      type: "dir",
      id: this.#store.nextId(),
      name: node.name,
      times,
      children,
    };
  }

  #writeTarget(path: QualifiedPath): { target: QualifiedPath; existing: Node | undefined } {
    let current = path;
    for (let depth = 0; ; depth++) {
      if (depth > MAX_SYMLINK_DEPTH) {
        throw new VortexError(`Symlink loop while writing '${path.value}'`, {
          kind: "os:generic",
          originalCode: "ELOOP",
        });
      }

      const entry = this.#store.lookup(current, { parseSymLink: true });
      if (!entry.ok) {
        if (entry.failure.type !== "missing-entry") return throwFsFailure(entry.failure);

        const parent = this.#store.lookup(current.parent());
        if (!parent.ok) return throwFsFailure(parent.failure);
        if (parent.node.type !== "dir") {
          throw new VortexError(`Cannot write to '${current.value}': parent is not a directory`, {
            kind: "fs:not-a-directory",
            path: current.value,
          });
        }

        return { target: current, existing: undefined };
      }

      const node = entry.node;
      if (node.type !== "symlink") return { target: current, existing: node };
      current = node.target;
    }
  }
}

/**
 * What {@link InMemoryFS.watchDirectory} and {@link InMemoryFS.watchFile} return. It gets
 * its events from the operations of the fake, one batch per operation, so there is nothing
 * to settle and no timer: the reconcile interval follows the clock of the fake instead.
 */
class InMemoryWatcher implements FileWatcher {
  /** What is reported for the watcher itself: the directory, or the one file. */
  readonly root: QualifiedPath;

  readonly #directory: QualifiedPath;
  readonly #isFile: boolean;
  readonly #include: Pattern | undefined;
  readonly #reconcile: Temporal.Duration | undefined;
  readonly #onStop: (watcher: InMemoryWatcher) => void;
  #lastActivity: Temporal.Instant;

  readonly #batches: (readonly WatchEvent[])[] = [];
  readonly #readers: ((result: IteratorResult<readonly WatchEvent[], undefined>) => void)[] = [];
  #stopped = false;

  constructor(options: {
    directory: QualifiedPath;
    root: QualifiedPath;
    isFile: boolean;
    include: Pattern | undefined;
    reconcile: Temporal.Duration | undefined;
    now: Temporal.Instant;
    onStop: (watcher: InMemoryWatcher) => void;
  }) {
    this.#directory = options.directory;
    this.root = options.root;
    this.#isFile = options.isFile;
    this.#include = options.include;
    this.#reconcile = options.reconcile;
    this.#lastActivity = options.now;
    this.#onStop = options.onStop;
  }

  /** Whether the watched directory is `path` or somewhere inside it. */
  isInside(path: QualifiedPath): boolean {
    const target = path.value.toLowerCase();
    for (let current = this.#directory; ; current = current.parent()) {
      if (current.value.toLowerCase() === target) return true;
      if (current.path === current.root) return false;
    }
  }

  /** Whether a change to `path` is something this watcher reports. */
  reports(path: QualifiedPath): boolean {
    if (path.path === path.root) return false;

    if (this.#isFile) return path.value.toLowerCase() === this.root.value.toLowerCase();

    return (
      path.parent().value.toLowerCase() === this.#directory.value.toLowerCase() &&
      (this.#include === undefined || matches(path.value, this.#include))
    );
  }

  isDueForRescan(now: Temporal.Instant): boolean {
    return (
      !this.#stopped &&
      this.#reconcile !== undefined &&
      now.epochMilliseconds - this.#lastActivity.epochMilliseconds >=
        this.#reconcile.total("milliseconds")
    );
  }

  deliver(batch: readonly WatchEvent[], now: Temporal.Instant): void {
    if (this.#stopped) return;
    this.#lastActivity = now;

    const reader = this.#readers.shift();
    if (reader === undefined) {
      this.#batches.push(batch);
    } else {
      reader({ done: false, value: batch });
    }
  }

  /** Stops watching. What was delivered but not yet read can still be read. */
  end(): void {
    if (this.#stopped) return;
    this.#stopped = true;
    this.#onStop(this);

    for (const reader of this.#readers.splice(0)) {
      reader({ done: true, value: undefined });
    }
  }

  next(): Promise<IteratorResult<readonly WatchEvent[], undefined>> {
    const batch = this.#batches.shift();
    if (batch !== undefined) return Promise.resolve({ done: false, value: batch });
    if (this.#stopped) return Promise.resolve({ done: true, value: undefined });

    return new Promise((resolve) => {
      this.#readers.push(resolve);
    });
  }

  async return(): Promise<IteratorResult<readonly WatchEvent[], undefined>> {
    await this.close();
    return { done: true, value: undefined };
  }

  /** Stops watching and drops what was not read yet. */
  close(): Promise<void> {
    this.#batches.length = 0;
    this.end();
    return Promise.resolve();
  }

  [Symbol.asyncIterator](): this {
    return this;
  }

  [Symbol.asyncDispose](): Promise<void> {
    return this.close();
  }
}

/**
 * Maps store failure data to a thrown {@link VortexError}, the behavior half
 * of the in-memory fs.
 */
function throwFsFailure(failure: WalkFailure): never {
  const path = failure.path.value;
  switch (failure.type) {
    case "missing-entry":
      throw new VortexError(`Path '${path}' does not exist`, { kind: "fs:not-found", path });
    case "not-a-directory":
      throw new VortexError(`Path '${path}' is not a directory`, {
        kind: "fs:not-a-directory",
        path,
      });
    case "not-empty":
      throw new VortexError(`Directory at '${path}' is not empty`, {
        kind: "fs:directory-not-empty",
        path,
      });
    case "no-parent":
      throw new VortexError(`Path '${path}' has no parent entry`, {
        kind: "fs:invalid-path",
        path,
      });
    case "target-exists":
      throw new VortexError(`Path '${path}' already exists`, {
        kind: "fs:already-exists",
        path,
      });
    case "symlink-loop":
      throw new VortexError(`Symlink loop at '${path}'`, {
        kind: "os:generic",
        originalCode: "ELOOP",
      });
  }
}

/** Derives the {@link StatResult} status fields for a node. */
function statusOf(node: Node): FileStatus | DirectoryStatus {
  if (node.type === "file") {
    return {
      isFile: true,
      size: node.contents.length,
      id: node.id,
      deviceId: 0n,
      hardlinkCount: 1,
      ...node.times,
    } satisfies FileStatus;
  }

  return {
    isFile: false,
    id: node.id,
    deviceId: 0n,
    hardlinkCount: 1,
    ...node.times,
  } satisfies DirectoryStatus;
}

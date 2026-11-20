import { VortexError } from "@vortex/shared";
import type {
  DirectoryWatchOptions,
  FileWatcher,
  QualifiedPath,
  QualifiedPathWire,
  StatResult,
  Status,
  StatusTime,
} from "@vortex/shared/filesystem";
import { fromWire, toWire } from "@vortex/shared/filesystem";
import type {
  AppInitMetadata,
  EnumerateEntryWire,
  Serializable,
  TemporalWire,
  WatchReply,
} from "@vortex/shared/ipc";
import type { PreloadWindow } from "@vortex/shared/preload";
import type { PersistedHive } from "@vortex/shared/state";
import { contextBridge, ipcRenderer } from "electron";
// NOTE(erri120): Welcome to the preload script. This is the correct and safe place to expose data and methods to the renderer. Here are some rules and tips to make your life easier:
// 1) Never expose anything electron related to the renderer. This is what the preload script is for.
// 2) Use betterIpcRenderer defined below instead of raw ipcRenderer.

import { rendererCallback, rendererInvoke, rendererOff, rendererOn, rendererSend } from "./ipc";

const betterIpcRenderer = {
  invoke: rendererInvoke,
  send: rendererSend,
  on: rendererOn,
  off: rendererOff,
  callback: rendererCallback,
};

try {
  expose("versions", {
    chromium: process.versions.chrome,
    electron: process.versions.electron,
    node: process.versions.node,
  });

  expose("api", {
    log: (level, message, metadata) =>
      betterIpcRenderer.send("logging:log", level, message, metadata),

    compileStylesheets: (filePaths) => betterIpcRenderer.invoke("styles:compile", filePaths),

    example: {
      ping: () => betterIpcRenderer.invoke("example:ping"),
    },

    shell: {
      openUrl: (url) => betterIpcRenderer.send("shell:openUrl", url),
      openFile: (filePath) => betterIpcRenderer.send("shell:openFile", filePath),
      showItemInFolder: (filePath) => betterIpcRenderer.send("shell:showItemInFolder", filePath),
    },

    persist: {
      sendDiff: (hive, operations) => betterIpcRenderer.send("persist:diff", hive, operations),

      // Synchronous variant used only on quit (beforeunload): blocks until main
      // has queued the ops so the final batch is persisted before teardown.
      // Raw ipcRenderer because betterIpcRenderer has no sendSync helper.
      sendDiffSync: (hive, operations) => {
        ipcRenderer.sendSync("persist:diff-sync", hive, operations);
      },

      getHydration: () => betterIpcRenderer.invoke("persist:get-hydration"),

      onHydrate: (callback: (hive: PersistedHive, data: Serializable) => void) =>
        betterIpcRenderer.on("persist:hydrate", (_, hive, data) => callback(hive, data)),

      onPush: (callback) =>
        betterIpcRenderer.on("persist:push", (_, hive, operations) => callback(hive, operations)),
    },

    extensions: {
      initializeAllMain: (installType: string) =>
        betterIpcRenderer.send("extensions:init-all-main", installType),
    },

    updater: {
      getStatus: (since?: number) => betterIpcRenderer.invoke("updater:get-status", since),
      getUpdateChangelog: (channel: string) =>
        betterIpcRenderer.invoke("updater:get-update-changelog", channel),
      setChannel: (channel: string, manual: boolean) =>
        betterIpcRenderer.send("updater:set-channel", channel, manual),
      checkForUpdates: (channel: string, manual: boolean) =>
        betterIpcRenderer.send("updater:check-for-updates", channel, manual),
      downloadUpdate: (channel: string, installAfterDownload: boolean = false) =>
        betterIpcRenderer.send("updater:download", channel, installAfterDownload),
      restartAndInstall: () => betterIpcRenderer.send("updater:restart-and-install"),
      downloadDowngrade: (installAfterDownload: boolean = false) =>
        betterIpcRenderer.send("updater:download-downgrade", installAfterDownload),
      declineDowngrade: () => betterIpcRenderer.send("updater:decline-downgrade"),
      cancelDownload: () => betterIpcRenderer.send("updater:cancel-download"),
    },

    dialog: {
      showOpen: (options) => betterIpcRenderer.invoke("dialog:showOpen", options),
      showSave: (options) => betterIpcRenderer.invoke("dialog:showSave", options),
      showMessageBox: (options) => betterIpcRenderer.invoke("dialog:showMessageBox", options),
      showErrorBox: (title, content) =>
        betterIpcRenderer.invoke("dialog:showErrorBox", title, content),
    },
    app: {
      relaunch: (args) => betterIpcRenderer.send("app:relaunch", args),
      getInitMetadata: (): Promise<AppInitMetadata> =>
        betterIpcRenderer.invoke("app:getInitMetadata"),
      setProtocolClient: (protocol: string, udPath: string) =>
        betterIpcRenderer.invoke("app:setProtocolClient", protocol, udPath),
      isProtocolClient: (protocol: string, udPath: string) =>
        betterIpcRenderer.invoke("app:isProtocolClient", protocol, udPath),
      removeProtocolClient: (protocol: string, udPath: string) =>
        betterIpcRenderer.invoke("app:removeProtocolClient", protocol, udPath),
      exit: (exitCode: number) => betterIpcRenderer.invoke("app:exit", exitCode),
      getName: () => betterIpcRenderer.invoke("app:getName"),
      getPath: (name) => betterIpcRenderer.invoke("app:getPath", name),
      extractFileIcon: (exePath: string, iconPath: string) =>
        betterIpcRenderer.invoke("app:extractFileIcon", exePath, iconPath),
      setJumpList: (categories) => betterIpcRenderer.invoke("app:setJumpList", categories),
      setLoginItemSettings: (settings) =>
        betterIpcRenderer.invoke("app:setLoginItemSettings", settings),
      getLoginItemSettings: () => betterIpcRenderer.invoke("app:getLoginItemSettings"),
      getAppPath: () => betterIpcRenderer.invoke("app:getAppPath"),
      getVersion: () => betterIpcRenderer.invoke("app:getVersion"),
      getVortexPaths: () => betterIpcRenderer.invoke("app:getVortexPaths"),
    },
    browserView: {
      create: (src: string, partition: string, isNexus: boolean) =>
        betterIpcRenderer.invoke("browserView:create", src, partition, isNexus),
      createWithEvents: (src, forwardEvents, options) =>
        betterIpcRenderer.invoke("browserView:createWithEvents", src, forwardEvents, options),
      close: (viewId: string) => betterIpcRenderer.invoke("browserView:close", viewId),
      position: (viewId: string, rect: Electron.Rectangle) =>
        betterIpcRenderer.invoke("browserView:position", viewId, rect),
      updateURL: (viewId: string, newURL: string) =>
        betterIpcRenderer.invoke("browserView:updateURL", viewId, newURL),
    },
    session: {
      getCookies: (filter) => betterIpcRenderer.invoke("session:getCookies", filter),
    },
    window: {
      getId: () => betterIpcRenderer.invoke("window:getId"),
      minimize: (windowId: number) => betterIpcRenderer.invoke("window:minimize", windowId),
      maximize: (windowId: number) => betterIpcRenderer.invoke("window:maximize", windowId),
      unmaximize: (windowId: number) => betterIpcRenderer.invoke("window:unmaximize", windowId),
      restore: (windowId: number) => betterIpcRenderer.invoke("window:restore", windowId),
      close: (windowId: number) => betterIpcRenderer.invoke("window:close", windowId),
      focus: (windowId: number) => betterIpcRenderer.invoke("window:focus", windowId),
      show: (windowId: number) => betterIpcRenderer.invoke("window:show", windowId),
      hide: (windowId: number) => betterIpcRenderer.invoke("window:hide", windowId),
      isMaximized: (windowId: number) => betterIpcRenderer.invoke("window:isMaximized", windowId),
      isMinimized: (windowId: number) => betterIpcRenderer.invoke("window:isMinimized", windowId),
      isFocused: (windowId: number) => betterIpcRenderer.invoke("window:isFocused", windowId),
      setAlwaysOnTop: (windowId: number, flag: boolean) =>
        betterIpcRenderer.invoke("window:setAlwaysOnTop", windowId, flag),
      moveTop: (windowId: number) => betterIpcRenderer.invoke("window:moveTop", windowId),
      onClose: (callback) => {
        const listener = () => callback();
        ipcRenderer.on("window:event:close", listener);
        return () => ipcRenderer.removeListener("window:event:close", listener);
      },
      onFocus: (callback) => {
        const listener = () => callback();
        ipcRenderer.on("window:event:focus", listener);
        return () => ipcRenderer.removeListener("window:event:focus", listener);
      },
      onBlur: (callback) => {
        const listener = () => callback();
        ipcRenderer.on("window:event:blur", listener);
        return () => ipcRenderer.removeListener("window:event:blur", listener);
      },
      onResized: (callback: (width: number, height: number) => void) => {
        const listener = (_: Electron.IpcRendererEvent, width: number, height: number) =>
          callback(width, height);
        ipcRenderer.on("window:resized", listener);
        return () => ipcRenderer.removeListener("window:resized", listener);
      },
      onMoved: (callback: (x: number, y: number) => void) => {
        const listener = (_: Electron.IpcRendererEvent, x: number, y: number) => callback(x, y);
        ipcRenderer.on("window:moved", listener);
        return () => ipcRenderer.removeListener("window:moved", listener);
      },
      onMaximized: (callback: (maximized: boolean) => void) => {
        const listener = (_: Electron.IpcRendererEvent, maximized: boolean) => callback(maximized);
        ipcRenderer.on("window:maximized", listener);
        return () => ipcRenderer.removeListener("window:maximized", listener);
      },
      getPosition: (windowId: number) => betterIpcRenderer.invoke("window:getPosition", windowId),
      setPosition: (windowId: number, x: number, y: number) =>
        betterIpcRenderer.invoke("window:setPosition", windowId, x, y),
      getSize: (windowId: number) => betterIpcRenderer.invoke("window:getSize", windowId),
      setSize: (windowId: number, width: number, height: number) =>
        betterIpcRenderer.invoke("window:setSize", windowId, width, height),
      isVisible: (windowId: number) => betterIpcRenderer.invoke("window:isVisible", windowId),
      toggleDevTools: (windowId: number) =>
        betterIpcRenderer.invoke("window:toggleDevTools", windowId),
    },
    menu: {
      onMenuClick: (callback: (menuItemId: string) => void) => {
        const listener = (_event: Electron.IpcRendererEvent, menuItemId: string) =>
          callback(menuItemId);
        ipcRenderer.on("menu:click", listener);
        return () => ipcRenderer.removeListener("menu:click", listener);
      },
      setApplicationMenu: (template) =>
        betterIpcRenderer.invoke("menu:setApplicationMenu", template),
    },
    contentTracing: {
      startRecording: (options) =>
        betterIpcRenderer.invoke("contentTracing:startRecording", options),
      stopRecording: (resultPath) =>
        betterIpcRenderer.invoke("contentTracing:stopRecording", resultPath),
    },
    redux: {
      getState: () => betterIpcRenderer.invoke("redux:getState"),
      getStateMsgpack: (idx?: number) => betterIpcRenderer.invoke("redux:getStateMsgpack", idx),
    },
    clipboard: {
      writeText: (text: string) => betterIpcRenderer.invoke("clipboard:writeText", text),
      readText: () => betterIpcRenderer.invoke("clipboard:readText"),
    },
    powerSaveBlocker: {
      start: (type) => betterIpcRenderer.invoke("powerSaveBlocker:start", type),
      stop: (id: number) => betterIpcRenderer.invoke("powerSaveBlocker:stop", id),
      isStarted: (id: number) => betterIpcRenderer.invoke("powerSaveBlocker:isStarted", id),
    },
    telemetry: {
      forwardSpan: (span) => betterIpcRenderer.send("telemetry:forward-span", span),
      setErrorContext: (context) => betterIpcRenderer.send("telemetry:set-error-context", context),
    },

    downloader: {
      start: (dest, collationId, downloadId) =>
        betterIpcRenderer.invoke("download:start", dest, collationId, downloadId),
      pause: (downloadId) => betterIpcRenderer.invoke("download:pause", downloadId),
      resume: (checkpoint) => betterIpcRenderer.invoke("download:resume", checkpoint),
      cancel: (downloadId) => betterIpcRenderer.invoke("download:cancel", downloadId),
      getState: (downloadId) => betterIpcRenderer.invoke("download:getState", downloadId),
      getStates: (downloadIds) => betterIpcRenderer.invoke("download:getStates", downloadIds),
      configure: (options) => betterIpcRenderer.invoke("download:configure", options),
      // A rejection here propagates back to main so download:start rejects
      // immediately with the real reason instead of waiting out the callback
      // timeout. Cancellation rejects too, but the install manager drops
      // aborted downloads, so it won't be reported as a failure.
      onResolve: (handler) => betterIpcRenderer.callback("download:resolve", handler),
    },

    uploader: {
      s3Multipart: (request) => betterIpcRenderer.invoke("upload:s3-multipart", request),
      getProgress: (uploadId) => betterIpcRenderer.invoke("upload:getProgress", uploadId),
      cancel: (uploadId) => betterIpcRenderer.invoke("upload:cancel", uploadId),
    },

    bsdiff: {
      diff: (oldPath, newPath, patchPath) =>
        betterIpcRenderer.invoke("bsdiff:create", oldPath, newPath, patchPath),
      patch: (oldPath, outputPath, patchPath) =>
        betterIpcRenderer.invoke("bsdiff:apply", oldPath, patchPath, outputPath),
    },

    hash: {
      compute: (algorithm, filePath) =>
        betterIpcRenderer.invoke("hash:compute", algorithm, filePath),
    },

    gameFolderCheck: {
      start: (input) => betterIpcRenderer.invoke("game-folder-check:start", input),
      cancel: (gameId) => betterIpcRenderer.send("game-folder-check:cancel", gameId),
      onSubmit: (handler) =>
        betterIpcRenderer.callback("game-folder-check:submit", (_collationId, result) =>
          handler(result),
        ),
      runManual: (input) => betterIpcRenderer.invoke("game-folder-check:run-manual", input),
    },

    supportBundle: {
      isUploadAvailable: () => betterIpcRenderer.invoke("support-bundle:upload-available"),
      send: (input) => betterIpcRenderer.invoke("support-bundle:send", input),
    },

    diag: {
      // Raw ipcRenderer because betterIpcRenderer has no sendSync helper.
      fatal: (message: string) => {
        try {
          ipcRenderer.sendSync("diag:fatal", message);
        } catch {
          // diagnostic must never throw
        }
      },
    },

    featureFlags: {
      onSynchronize: (callback) => {
        // Fetch current flags on register (async, but return cleanup function synchronously)
        betterIpcRenderer
          .invoke("flags:get-current")
          .then((currentFlags) => setTimeout(() => callback(currentFlags)))
          .catch(() => {
            /* ignored */
          });

        // Listen for future updates
        const listener = (_: Electron.IpcRendererEvent, flags: Parameters<typeof callback>[0]) =>
          callback(flags);
        ipcRenderer.on("flags:synchronize", listener);
        return () => ipcRenderer.removeListener("flags:synchronize", listener);
      },
      reportMetrics: (bucket) => betterIpcRenderer.send("flags:metrics", bucket),
      setContext: (context) => betterIpcRenderer.send("flags:setContext", context),
    },

    fs: {
      copy(source, target, options) {
        return betterIpcRenderer.invoke("fs:copy", toWire(source), toWire(target), options);
      },
      createDirectory(path) {
        return betterIpcRenderer.invoke("fs:createDirectory", toWire(path));
      },
      createLink(from, to, type) {
        return betterIpcRenderer.invoke("fs:createLink", toWire(from), toWire(to), type);
      },
      setModifiedTime(path, modifiedTime) {
        return betterIpcRenderer.invoke(
          "fs:setModifiedTime",
          toWire(path),
          modifiedTime.epochNanoseconds,
        );
      },
      delete(path) {
        return betterIpcRenderer.invoke("fs:delete", toWire(path));
      },
      deleteRecursive(path) {
        return betterIpcRenderer.invoke("fs:deleteRecursive", toWire(path));
      },
      writeFile(path, contents) {
        return betterIpcRenderer.invoke("fs:writeFile", toWire(path), contents);
      },
      async readFile(path) {
        return betterIpcRenderer.invoke("fs:readFile", toWire(path));
      },
      move(source, target, options) {
        return betterIpcRenderer.invoke("fs:move", toWire(source), toWire(target), options);
      },
      async stat(path, options) {
        const result = await betterIpcRenderer.invoke("fs:stat", toWire(path), options);
        return statFromWire(result);
      },

      createStream,

      enumerateDirectory,

      watchDirectory(path, options) {
        return openWatch(path, "directory", options);
      },
      watchFile(path, options) {
        return openWatch(path, "file", options);
      },
    },
  });
} catch (err) {
  console.error("failed to run preload code", err);
}

/** Fixed pull size for directory enumeration: amortizes one invoke across
 *  this many entries. */
const ENUMERATE_BATCH_SIZE = 512;

/** Fixed pull size for read streams. Chunk replies are granular to the
 *  underlying stream's chunk size, so this only bounds the reply, and a
 *  reply may exceed it by up to one underlying chunk. */
const STREAM_READ_CHUNK_SIZE = 4 * 1024 * 1024;

function createStream(
  path: QualifiedPath,
  mode: "r",
  options?: { start?: number; end?: number },
): Promise<ReadableStream<Uint8Array>>;
function createStream(
  path: QualifiedPath,
  mode: "w",
  options?: { start?: number },
): Promise<WritableStream<Uint8Array>>;
function createStream(
  path: QualifiedPath,
  mode: string,
  options?: { start?: number; end?: number },
): Promise<ReadableStream<Uint8Array> | WritableStream<Uint8Array>> {
  if (mode === "r") {
    return openReadStream(path, options);
  }

  if (mode === "w") {
    return openWriteStream(path, { start: options?.start });
  }

  throw new VortexError(`Cannot create stream for '${path.path}': unknown mode '${mode}'`, {
    kind: "argument-invalid",
    argument: "mode",
  });
}

async function openReadStream(
  path: QualifiedPath,
  options?: { start?: number; end?: number },
): Promise<ReadableStream<Uint8Array>> {
  const handle = await betterIpcRenderer.invoke("fs:stream-open", toWire(path), "r", options);

  let exhausted = false;
  let closed = false;

  const close = () => {
    if (closed) return;
    closed = true;
    // Fire-and-forget: main evicts handles on done, so an unknown handle
    // here is normal exhaustion, not an error worth surfacing.
    betterIpcRenderer.invoke("fs:stream-close", handle).catch(() => undefined);
  };

  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (closed || exhausted) {
        controller.close();
        return;
      }

      const reply = await betterIpcRenderer.invoke(
        "fs:stream-read",
        handle,
        STREAM_READ_CHUNK_SIZE,
      );

      controller.enqueue(reply.bytes);

      if (reply.done) {
        exhausted = true;
      }
    },
    cancel() {
      close();
    },
  });
}

async function openWriteStream(
  path: QualifiedPath,
  options?: { start?: number },
): Promise<WritableStream<Uint8Array>> {
  const handle = await betterIpcRenderer.invoke("fs:stream-open", toWire(path), "w", options);

  let closed = false;

  // One invoke per write chunk (no renderer-side batching): round-trip
  // overhead is noise for realistic chunk sizes, and per-write rejection
  // keeps ENOSPC-class errors surfaced at the right await point.
  return new WritableStream<Uint8Array>({
    async write(chunk) {
      await betterIpcRenderer.invoke("fs:stream-write", handle, chunk);
    },
    close() {
      if (closed) return;
      closed = true;
      betterIpcRenderer.invoke("fs:stream-close", handle).catch(() => undefined);
    },
    abort() {
      // An errored WritableStream aborts instead of closing. Main evicts on
      // write failures already, so this is a tolerated no-op there; for a
      // caller-initiated abort it releases the handle and truncates the
      // file at the last flushed offset (writer.abort on main).
      if (closed) return;
      closed = true;
      betterIpcRenderer.invoke("fs:stream-close", handle).catch(() => undefined);
    },
  });
}

async function openWatch(
  path: QualifiedPath,
  kind: "directory" | "file",
  options?: DirectoryWatchOptions,
): Promise<FileWatcher> {
  const signal = options?.signal;
  signal?.throwIfAborted();

  const reconcile = options?.reconcileInterval;
  const handle = await betterIpcRenderer.invoke("fs:watch-open", toWire(path), kind, {
    include: options?.include,
    settleMs: options?.settleTime?.total({ unit: "milliseconds" }),
    reconcileMs:
      reconcile === undefined || reconcile === false
        ? reconcile
        : reconcile.total({ unit: "milliseconds" }),
  });

  let closed = false;

  const close = async () => {
    if (closed) return;
    closed = true;
    signal?.removeEventListener("abort", onAbort);
    // Main evicts on done, so an unknown handle here is normal.
    await betterIpcRenderer.invoke("fs:watch-close", handle).catch(() => undefined);
  };
  const onAbort = () => void close();

  if (signal?.aborted === true) {
    await close();
  } else {
    signal?.addEventListener("abort", onAbort, { once: true });
  }

  const watcher: FileWatcher = {
    [Symbol.asyncIterator]() {
      return watcher;
    },
    async next() {
      if (closed) return { done: true, value: undefined };

      let reply: WatchReply;
      try {
        reply = await betterIpcRenderer.invoke("fs:watch-next", handle);
      } catch (err) {
        // Main evicted the session on failure, so the iterator is done after this.
        closed = true;
        signal?.removeEventListener("abort", onAbort);
        throw err;
      }

      if (reply.done) {
        closed = true;
        signal?.removeEventListener("abort", onAbort);
        return { done: true, value: undefined };
      }

      return {
        done: false,
        value: reply.events.map((e) => ({ kind: e.kind, path: fromWire(e.path) })),
      };
    },
    async return() {
      await close();
      return { done: true, value: undefined };
    },
    close,
    [Symbol.asyncDispose]: close,
  };
  return watcher;
}

function enumerateDirectory(
  path: QualifiedPath,
  options?: {
    includeStatus?: false;
    types?: "all" | "files" | "directories";
    recursive?: boolean;
    include?: string;
    exclude?: string;
  },
): Promise<AsyncIterableIterator<QualifiedPath, undefined>>;
function enumerateDirectory(
  path: QualifiedPath,
  options: {
    includeStatus: true | "symlink";
    types?: "all" | "files" | "directories";
    recursive?: boolean;
    include?: string;
    exclude?: string;
  },
): Promise<AsyncIterableIterator<[QualifiedPath, Status], undefined>>;
function enumerateDirectory(
  path: QualifiedPath,
  options?: {
    includeStatus?: boolean | "symlink";
    types?: "all" | "files" | "directories";
    recursive?: boolean;
    include?: string;
    exclude?: string;
  },
): Promise<AsyncIterableIterator<QualifiedPath | [QualifiedPath, Status], undefined>> {
  return openEnumeration(path, options);
}

async function openEnumeration(
  path: QualifiedPath,
  options?: {
    includeStatus?: boolean | "symlink";
    types?: "all" | "files" | "directories";
    recursive?: boolean;
    include?: string;
    exclude?: string;
  },
): Promise<AsyncIterableIterator<QualifiedPath | [QualifiedPath, Status], undefined>> {
  const handle = await betterIpcRenderer.invoke("fs:enumerate-open", toWire(path), options);
  const withStatus = Boolean(options?.includeStatus);

  let buffer: EnumerateEntryWire[] = [];
  let exhausted = false;
  let closed = false;

  const close = () => {
    if (closed) return;
    closed = true;
    // Fire-and-forget: main evicts handles on done, so an unknown handle
    // here is normal exhaustion, not an error worth surfacing.
    betterIpcRenderer.invoke("fs:enumerate-close", handle).catch(() => undefined);
  };

  const iterator: AsyncIterableIterator<QualifiedPath | [QualifiedPath, Status], undefined> = {
    [Symbol.asyncIterator]() {
      return iterator;
    },
    async next() {
      if (closed) return { done: true, value: undefined };

      while (buffer.length === 0 && !exhausted) {
        const reply = await betterIpcRenderer.invoke(
          "fs:enumerate-next",
          handle,
          ENUMERATE_BATCH_SIZE,
        );

        if (reply.entries.length > 0) {
          buffer = reply.entries;
        }

        // A done reply may still carry the tail of the listing. Only
        // `exhausted` stops further pulls; `closed` stays reserved for
        // explicit return()/throw() so the tail is always drained before
        // iteration reports done.
        if (reply.done) {
          exhausted = true;
        }
      }

      if (buffer.length === 0) return { done: true, value: undefined };

      const entry = buffer.shift();
      if (entry === undefined) return { done: true, value: undefined };

      if (!withStatus) {
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion
        return { done: false, value: fromWire(entry as unknown as QualifiedPathWire) };
      }

      // oxlint-disable-next-line typescript/no-unsafe-type-assertion
      const [wirePath, wireStatus] = entry as unknown as [QualifiedPathWire, TemporalWire<Status>];
      return { done: false, value: [fromWire(wirePath), statusFromWire(wireStatus)] };
    },
    async return() {
      close();
      return { done: true as const, value: undefined };
    },
    async throw(err) {
      close();
      throw err;
    },
  };
  return iterator;
}

function statFromWire(result: TemporalWire<StatResult>): StatResult {
  if (!result.exists) return result;
  return { exists: true, ...statusFromWire(result) };
}

function statusFromWire(status: TemporalWire<Status>): Status {
  const times = timesFromWire(status);

  if (status.isSymLink) {
    return {
      ...status,
      ...times,
      symLinkData: timesFromWire(status.symLinkData),
    };
  }

  return { ...status, ...times };
}

function timesFromWire(times: TemporalWire<StatusTime>): StatusTime {
  return {
    accessTime: Temporal.Instant.fromEpochNanoseconds(times.accessTime),
    modifiedTime: Temporal.Instant.fromEpochNanoseconds(times.modifiedTime),
    changeTime: Temporal.Instant.fromEpochNanoseconds(times.changeTime),
    creationTime: Temporal.Instant.fromEpochNanoseconds(times.creationTime),
  };
}

function expose<K extends keyof PreloadWindow>(key: K, value: PreloadWindow[K]) {
  if (process.contextIsolated) {
    contextBridge.exposeInMainWorld(key, value);
  } else {
    // NOTE(erri120): This looks bad but sadly is correct.
    // When context isolation is disabled, contextBridge becomes unusable
    // so we have to manually set values on the window directly.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion
    (window as unknown as PreloadWindow)[key] = value;
  }
}

/**
 * IPC handlers for main process.
 * These handlers respond to requests from the renderer process via preload.
 */

import { appendFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import path from "node:path";

import { VortexError } from "@vortex/shared";
import {
  fromWire,
  toWire,
  type FileSystem,
  type FileWatcher,
  type QualifiedPath,
  type StatResult,
  type Status,
  type StatusTime,
  type WatchEvent,
} from "@vortex/shared/filesystem";
import type {
  EnumerateEntryWire,
  HashAlgorithm,
  TemporalWire,
  VortexPaths,
} from "@vortex/shared/ipc";
import type { SerializableMenuItem } from "@vortex/shared/preload";
import type {
  IpcMainInvokeEvent,
  JumpListCategory,
  OpenDialogOptions,
  SaveDialogOptions,
  Settings,
  TraceConfig,
  TraceCategoriesAndOptions,
  WebContents,
} from "electron";
import {
  app,
  BrowserWindow,
  clipboard,
  contentTracing,
  dialog,
  ipcMain,
  Menu,
  powerSaveBlocker,
  WebContentsView,
} from "electron";

import { diffFiles as bsdiffDiff, patchFiles as bsdiffPatch } from "./bsdiff/host";
import { relaunch } from "./cli";
import { getVortexPath } from "./getVortexPath";
import { hashFile } from "./hash/host";
import { betterIpcMain } from "./ipc";
import { openUrlString, openFile, showItemInFolder } from "./open";
import { extraWebViews } from "./webview";

// Type-safe interface for global Redux state accessors
export interface GlobalWithRedux {
  getReduxState?: () => object;
  getReduxStateMsgpack?: (idx: number) => string;
}

export function init(fs: FileSystem) {
  // Build paths lazily so that paths overridden later (e.g. "temp" in
  // Application constructor) are resolved at call time, not at init time.
  function resolveVortexPaths(): VortexPaths {
    const paths: VortexPaths = {
      base: getVortexPath("base"),
      base_unpacked: getVortexPath("base_unpacked"),
      assets: getVortexPath("assets"),
      assets_unpacked: getVortexPath("assets_unpacked"),
      modules: getVortexPath("modules"),
      modules_unpacked: getVortexPath("modules_unpacked"),
      bundledPlugins: getVortexPath("bundledPlugins"),
      locales: getVortexPath("locales"),
      package: getVortexPath("package"),
      package_unpacked: getVortexPath("package_unpacked"),
      application: getVortexPath("application"),
      userData: getVortexPath("userData"),
      appData: getVortexPath("appData"),
      localAppData: getVortexPath("localAppData"),
      temp: getVortexPath("temp"),
      home: getVortexPath("home"),
      documents: getVortexPath("documents"),
      exe: getVortexPath("exe"),
      desktop: getVortexPath("desktop"),
    };

    // Normalize all paths to use consistent separators. This is necessary
    // because the scoped package name "@vortex/main" contains a forward slash
    // which Electron preserves in app.getPath("userData"), producing mixed
    // separators that break symlink detection (readlink returns OS-normalized paths).
    for (const [key, value] of Object.entries(paths)) {
      paths[key as keyof VortexPaths] = path.normalize(value);
    }

    return paths;
  }

  // ============================================================================
  // Example handler
  // ============================================================================

  betterIpcMain.handle("example:ping", () => "pong", { includeArgs: true });

  // ============================================================================
  // Helper functions
  // ============================================================================

  /**
   * Returns the executable path and arguments for protocol client registration.
   *
   * Matching Vortex 1.x, the handler is registered without a --user-data
   * argument, so the registry entry is identical regardless of which userdata
   * directory the running instance was launched with. When a nxm:// link fires
   * while Vortex is already running, the secondary launch forwards its argv to
   * the running instance via the single-instance lock (see Application.ts
   * "second-instance"), so the active profile handles the link rather than
   * anything baked into the registry. udPath is accepted but intentionally
   * unused; the surrounding IPC plumbing still carries it.
   */
  function selfCL(_udPath: string | undefined): [string, string[]] {
    // The "-d" flag is required so that when Windows appends the NXM URL to the command line,
    // it becomes "-d nxm://..." which commander parses as "--download nxm://..."
    if (process.env.NODE_ENV === "development" && process.argv[1]) {
      // Use absolute path for the app entry point - process.argv[1] may be relative (e.g. ".")
      // and would fail when launched from a different working directory (e.g. C:\WINDOWS\system32)
      const appPath = path.resolve(process.argv[1]);
      return [process.execPath, [appPath, "-d"]];
    } else {
      return [process.execPath, ["-d"]];
    }
  }

  // ============================================================================
  // Dialog handlers
  // ============================================================================

  betterIpcMain.handle(
    "dialog:showOpen",
    async (event: IpcMainInvokeEvent, options: OpenDialogOptions) => {
      const window = BrowserWindow.fromWebContents(event.sender);
      return await dialog.showOpenDialog(window, options);
    },
  );

  betterIpcMain.handle(
    "dialog:showSave",
    async (event: IpcMainInvokeEvent, options: SaveDialogOptions) => {
      const window = BrowserWindow.fromWebContents(event.sender);
      return await dialog.showSaveDialog(window, options);
    },
  );

  betterIpcMain.handle(
    "dialog:showMessageBox",
    async (event: IpcMainInvokeEvent, options: Electron.MessageBoxOptions) => {
      const window = BrowserWindow.fromWebContents(event.sender);
      return await dialog.showMessageBox(window, options);
    },
  );

  betterIpcMain.handle(
    "dialog:showErrorBox",
    (_event: IpcMainInvokeEvent, title: string, content: string) => {
      console.error("[Error Box]", title, content);
      dialog.showErrorBox(title, content);
    },
  );

  // ============================================================================
  // App protocol client handlers
  // ============================================================================

  betterIpcMain.handle(
    "app:setProtocolClient",
    (_event: IpcMainInvokeEvent, protocol: string, udPath: string | undefined) => {
      const [execPath, args] = selfCL(udPath);
      app.setAsDefaultProtocolClient(protocol, execPath, args);
    },
  );

  betterIpcMain.handle(
    "app:isProtocolClient",
    (_event: IpcMainInvokeEvent, protocol: string, udPath: string | undefined) => {
      const [execPath, args] = selfCL(udPath);
      return app.isDefaultProtocolClient(protocol, execPath, args);
    },
  );

  betterIpcMain.handle(
    "app:removeProtocolClient",
    (_event: IpcMainInvokeEvent, protocol: string, udPath: string | undefined) => {
      const [execPath, args] = selfCL(udPath);
      app.removeAsDefaultProtocolClient(protocol, execPath, args);
    },
  );

  betterIpcMain.handle("app:exit", (_event, exitCode) => {
    app.exit(exitCode);
  });

  // Sync write: the caller is typically about to die, so the line must be on
  // disk before we return. Raw ipcMain because betterIpcMain has no sync
  // handler.
  ipcMain.on("diag:fatal", (event, message: string) => {
    try {
      const line =
        new Date().toISOString() +
        " [ERRO] [RENDERER] [diag] " +
        message.replace(/\r?\n/g, "\\n") +
        "\n";
      appendFileSync(path.join(app.getPath("userData"), "vortex.log"), line);
    } catch {
      // diagnostics must never throw
    }
    event.returnValue = null;
  });

  // Shell
  betterIpcMain.on("shell:openUrl", (_event, url) => {
    openUrlString(url);
  });

  betterIpcMain.on("shell:openFile", (_event, filePath) => {
    openFile(filePath);
  });

  betterIpcMain.on("shell:showItemInFolder", (_event, filePath) => {
    showItemInFolder(filePath);
  });

  // ============================================================================
  // App info handlers
  // ============================================================================

  betterIpcMain.on("app:relaunch", (_event, args) => {
    relaunch(args);
  });

  betterIpcMain.handle("app:getName", () => {
    return app.getName();
  });

  betterIpcMain.handle("app:getPath", (_event: IpcMainInvokeEvent, name) => {
    return getVortexPath(name);
  });

  betterIpcMain.handle(
    "app:extractFileIcon",
    async (_event: IpcMainInvokeEvent, exePath: string, iconPath: string) => {
      const icon = await app.getFileIcon(exePath, { size: "normal" });
      await writeFile(iconPath, icon.toPNG());
    },
  );

  betterIpcMain.handle("app:getAppPath", (_event: IpcMainInvokeEvent) => {
    return app.getAppPath();
  });

  betterIpcMain.handle("app:getVersion", () => {
    return app.getVersion();
  });

  betterIpcMain.handle("app:getVortexPaths", () => {
    return resolveVortexPaths();
  });

  // ============================================================================
  // WebContentsView handlers (migrated from BrowserView, removed in Electron 39)
  // ============================================================================

  betterIpcMain.handle(
    "browserView:create",
    async (event: IpcMainInvokeEvent, src: string, partition: string, _isNexus: boolean) => {
      const window = BrowserWindow.fromWebContents(event.sender);
      const contentsId = event.sender.id;

      if (extraWebViews[contentsId] === undefined) {
        extraWebViews[contentsId] = {};
      }

      const view = new WebContentsView({
        webPreferences: {
          nodeIntegration: false,
          contextIsolation: true,
          partition: partition,
          sandbox: true,
          webSecurity: false,
        },
      });
      view.setBackgroundColor("#00000000");

      const viewId = `${contentsId}_${Object.keys(extraWebViews[contentsId]).length}`;
      extraWebViews[contentsId][viewId] = view;

      await view.webContents.loadURL(src);
      window?.contentView.addChildView(view);

      return viewId;
    },
  );

  betterIpcMain.handle(
    "browserView:createWithEvents",
    async (
      event: IpcMainInvokeEvent,
      src: string,
      forwardEvents: string[],
      options: Electron.WebContentsViewConstructorOptions | undefined,
    ) => {
      const window = BrowserWindow.fromWebContents(event.sender);
      const contentsId = event.sender.id;

      if (extraWebViews[contentsId] === undefined) {
        extraWebViews[contentsId] = {};
      }

      const typedOptions = options ?? {};
      const viewOptions: Electron.WebContentsViewConstructorOptions = {
        ...typedOptions,
        webPreferences: {
          nodeIntegration: false,
          contextIsolation: true,
          sandbox: true,
          webSecurity: false,
          ...typedOptions?.webPreferences,
        },
      };

      const view = new WebContentsView(viewOptions);
      view.setBackgroundColor("#00000000");

      const viewId = `${contentsId}_${Object.keys(extraWebViews[contentsId]).length}`;
      extraWebViews[contentsId][viewId] = view;

      // Manual auto-resize: update view bounds when window resizes
      const updateBounds = () => {
        if (window && !window.isDestroyed()) {
          const bounds = window.getContentBounds();
          view.setBounds({
            x: 0,
            y: 0,
            width: bounds.width,
            height: bounds.height,
          });
        }
      };
      window?.on("resize", updateBounds);

      window?.contentView.addChildView(view);
      await view.webContents.loadURL(src);

      // Forward events from WebContentsView to renderer
      forwardEvents.forEach((eventId) => {
        view.webContents.on(
          eventId as Parameters<typeof view.webContents.on>[0],
          (evt, ...args) => {
            event.sender.send(`view-${viewId}-${eventId}`, JSON.stringify(args));
            evt.preventDefault();
          },
        );
      });

      return viewId;
    },
  );

  betterIpcMain.handle("browserView:close", (event: IpcMainInvokeEvent, viewId: string) => {
    const contentsId = event.sender.id;
    if (extraWebViews[contentsId]?.[viewId] !== undefined) {
      const window = BrowserWindow.fromWebContents(event.sender);
      window?.contentView.removeChildView(extraWebViews[contentsId][viewId]);
      delete extraWebViews[contentsId][viewId];
    }
  });

  betterIpcMain.handle(
    "browserView:position",
    (event: IpcMainInvokeEvent, viewId: string, rect: Electron.Rectangle) => {
      const contentsId = event.sender.id;
      extraWebViews[contentsId]?.[viewId]?.setBounds?.(rect);
    },
  );

  betterIpcMain.handle(
    "browserView:updateURL",
    (event: IpcMainInvokeEvent, viewId: string, newURL: string) => {
      const contentsId = event.sender.id;
      void extraWebViews[contentsId]?.[viewId]?.webContents.loadURL(newURL);
    },
  );

  // ============================================================================
  // Jump list (Windows)
  // ============================================================================

  betterIpcMain.handle(
    "app:setJumpList",
    (_event: IpcMainInvokeEvent, categories: JumpListCategory[]) => {
      try {
        app.setJumpList(categories);
      } catch (_err) {
        // Ignore jump list errors (not available on all platforms)
      }
    },
  );

  // ============================================================================
  // Session cookies
  // ============================================================================

  betterIpcMain.handle(
    "session:getCookies",
    async (event: IpcMainInvokeEvent, filter: Electron.CookiesGetFilter) => {
      return event.sender.session.cookies.get(filter);
    },
  );

  // ============================================================================
  // Window operations
  // ============================================================================

  betterIpcMain.handle("window:getId", (event: IpcMainInvokeEvent) => {
    const window = BrowserWindow.fromWebContents(event.sender);
    return window?.id ?? -1;
  });

  betterIpcMain.handle("window:minimize", (_event: IpcMainInvokeEvent, windowId: number) => {
    const window = BrowserWindow.fromId(windowId);
    window?.minimize();
  });

  betterIpcMain.handle("window:maximize", (_event: IpcMainInvokeEvent, windowId: number) => {
    const window = BrowserWindow.fromId(windowId);
    window?.maximize();
  });

  betterIpcMain.handle("window:unmaximize", (_event: IpcMainInvokeEvent, windowId: number) => {
    const window = BrowserWindow.fromId(windowId);
    window?.unmaximize();
  });

  betterIpcMain.handle("window:restore", (_event: IpcMainInvokeEvent, windowId: number) => {
    const window = BrowserWindow.fromId(windowId);
    window?.restore();
  });

  betterIpcMain.handle("window:close", (_event: IpcMainInvokeEvent, windowId: number) => {
    const window = BrowserWindow.fromId(windowId);
    window?.close();
  });

  betterIpcMain.handle("window:focus", (_event: IpcMainInvokeEvent, windowId: number) => {
    const window = BrowserWindow.fromId(windowId);
    window?.focus();
  });

  betterIpcMain.handle("window:show", (_event: IpcMainInvokeEvent, windowId: number) => {
    if (process.env.VORTEX_E2E_HEADLESS !== "1") {
      const window = BrowserWindow.fromId(windowId);
      window?.show();
    }
  });

  betterIpcMain.handle("window:hide", (_event: IpcMainInvokeEvent, windowId: number) => {
    const window = BrowserWindow.fromId(windowId);
    window?.hide();
  });

  betterIpcMain.handle("window:isMaximized", (_event: IpcMainInvokeEvent, windowId: number) => {
    const window = BrowserWindow.fromId(windowId);
    return window?.isMaximized() ?? false;
  });

  betterIpcMain.handle("window:isMinimized", (_event: IpcMainInvokeEvent, windowId: number) => {
    const window = BrowserWindow.fromId(windowId);
    return window?.isMinimized() ?? false;
  });

  betterIpcMain.handle("window:isFocused", (_event: IpcMainInvokeEvent, windowId: number) => {
    const window = BrowserWindow.fromId(windowId);
    return window?.isFocused() ?? false;
  });

  betterIpcMain.handle(
    "window:setAlwaysOnTop",
    (_event: IpcMainInvokeEvent, windowId: number, flag: boolean) => {
      const window = BrowserWindow.fromId(windowId);
      window?.setAlwaysOnTop(flag);
    },
  );

  betterIpcMain.handle("window:moveTop", (_event: IpcMainInvokeEvent, windowId: number) => {
    const window = BrowserWindow.fromId(windowId);
    window?.moveTop();
  });

  betterIpcMain.handle("window:getPosition", (_event: IpcMainInvokeEvent, windowId: number) => {
    const win = BrowserWindow.fromId(windowId);
    return (win?.getPosition() ?? [0, 0]) as [number, number];
  });

  betterIpcMain.handle(
    "window:setPosition",
    (_event: IpcMainInvokeEvent, windowId: number, x: number, y: number) => {
      const win = BrowserWindow.fromId(windowId);
      win?.setPosition(x, y);
    },
  );

  betterIpcMain.handle("window:getSize", (_event: IpcMainInvokeEvent, windowId: number) => {
    const win = BrowserWindow.fromId(windowId);
    return (win?.getSize() ?? [0, 0]) as [number, number];
  });

  betterIpcMain.handle(
    "window:setSize",
    (_event: IpcMainInvokeEvent, windowId: number, width: number, height: number) => {
      const win = BrowserWindow.fromId(windowId);
      win?.setSize(width, height);
    },
  );

  betterIpcMain.handle("window:isVisible", (_event: IpcMainInvokeEvent, windowId: number) => {
    const win = BrowserWindow.fromId(windowId);
    return win?.isVisible() ?? false;
  });

  betterIpcMain.handle("window:toggleDevTools", (_event: IpcMainInvokeEvent, windowId: number) => {
    const win = BrowserWindow.fromId(windowId);
    win?.webContents.toggleDevTools();
  });

  // ============================================================================
  // Content tracing operations
  // ============================================================================

  betterIpcMain.handle(
    "contentTracing:startRecording",
    async (_event: IpcMainInvokeEvent, options: TraceConfig | TraceCategoriesAndOptions) => {
      return await contentTracing.startRecording(options);
    },
  );

  betterIpcMain.handle(
    "contentTracing:stopRecording",
    async (_event: IpcMainInvokeEvent, resultPath: string) => {
      return await contentTracing.stopRecording(resultPath);
    },
  );

  // ============================================================================
  // Redux state transfer
  // ============================================================================

  betterIpcMain.handle("redux:getState", () => {
    const getReduxState = (global as GlobalWithRedux).getReduxState;
    if (typeof getReduxState === "function") {
      return Promise.resolve(getReduxState());
    }
    return Promise.resolve(undefined);
  });

  betterIpcMain.handle("redux:getStateMsgpack", (_event, idx) => {
    const getReduxStateMsgpack = (global as GlobalWithRedux).getReduxStateMsgpack;
    if (typeof getReduxStateMsgpack === "function") {
      return getReduxStateMsgpack(idx ?? 0);
    }
    return undefined;
  });

  // ============================================================================
  // Login item settings
  // ============================================================================

  betterIpcMain.handle(
    "app:setLoginItemSettings",
    (_event: IpcMainInvokeEvent, settings: Settings) => {
      app.setLoginItemSettings(settings);
    },
  );

  betterIpcMain.handle("app:getLoginItemSettings", () => {
    return app.getLoginItemSettings();
  });

  // ============================================================================
  // Clipboard operations
  // ============================================================================

  betterIpcMain.handle("clipboard:writeText", async (_event: IpcMainInvokeEvent, text: string) => {
    await clipboard.writeText(text);
  });

  betterIpcMain.handle("clipboard:readText", () => {
    return clipboard.readText();
  });

  // ============================================================================
  // Menu operations
  // ============================================================================

  betterIpcMain.handle("menu:setApplicationMenu", (event, template) => {
    const processTemplate = (
      items: SerializableMenuItem[],
    ): Electron.MenuItemConstructorOptions[] => {
      return items.map((item): Electron.MenuItemConstructorOptions => {
        const processed: Electron.MenuItemConstructorOptions = {
          ...item,
        } as Electron.MenuItemConstructorOptions;

        // If item has an ID (from renderer's processMenuTemplate), add a click handler
        if (item.id) {
          processed.click = () => {
            event.sender.send("menu:click", item.id);
          };
        }

        // Process submenus recursively
        if (item.submenu && Array.isArray(item.submenu)) {
          processed.submenu = processTemplate(item.submenu);
        }

        return processed;
      });
    };

    const menu = Menu.buildFromTemplate(processTemplate(template as SerializableMenuItem[]));
    Menu.setApplicationMenu(menu);
  });

  // ============================================================================
  // Power save blocker
  // ============================================================================

  betterIpcMain.handle(
    "powerSaveBlocker:start",
    (_event: IpcMainInvokeEvent, type: "prevent-app-suspension" | "prevent-display-sleep") => {
      return powerSaveBlocker.start(type);
    },
  );

  betterIpcMain.handle("powerSaveBlocker:stop", (_event: IpcMainInvokeEvent, id: number) => {
    powerSaveBlocker.stop(id);
  });

  betterIpcMain.handle("powerSaveBlocker:isStarted", (_event: IpcMainInvokeEvent, id: number) => {
    return powerSaveBlocker.isStarted(id);
  });

  // ============================================================================
  // bsdiff binary patching (delegated to a worker_thread, off the main loop)
  // ============================================================================

  betterIpcMain.handle(
    "bsdiff:create",
    (_event: IpcMainInvokeEvent, oldPath: string, newPath: string, patchPath: string) =>
      bsdiffDiff(oldPath, newPath, patchPath),
  );

  betterIpcMain.handle(
    "bsdiff:apply",
    (_event: IpcMainInvokeEvent, oldPath: string, patchPath: string, outputPath: string) =>
      bsdiffPatch(oldPath, outputPath, patchPath),
  );

  // ============================================================================
  // file hashing (delegated to a worker_thread, off the main and renderer loops)
  // ============================================================================

  betterIpcMain.handle(
    "hash:compute",
    (_event: IpcMainInvokeEvent, algorithm: HashAlgorithm, filePath: string) =>
      hashFile(algorithm, filePath),
  );

  // FS
  betterIpcMain.handle("fs:copy", (_event, source, target, options) =>
    fs.copy(fromWire(source), fromWire(target), options),
  );

  betterIpcMain.handle("fs:createDirectory", (_event, dirPath) =>
    fs.createDirectory(fromWire(dirPath)),
  );

  betterIpcMain.handle("fs:createLink", (_event, from, to, type) =>
    fs.createLink(fromWire(from), fromWire(to), type),
  );

  betterIpcMain.handle("fs:setModifiedTime", (_event, inputPath, modifiedTime) =>
    fs.setModifiedTime(fromWire(inputPath), Temporal.Instant.fromEpochNanoseconds(modifiedTime)),
  );

  betterIpcMain.handle("fs:delete", (_event, inputPath) => fs.delete(fromWire(inputPath)));

  betterIpcMain.handle("fs:deleteRecursive", (_event, inputPath) =>
    fs.deleteRecursive(fromWire(inputPath)),
  );

  betterIpcMain.handle("fs:writeFile", (_event, inputPath, contents) =>
    fs.writeFile(fromWire(inputPath), contents),
  );

  betterIpcMain.handle("fs:readFile", (_event, inputPath) => fs.readFile(fromWire(inputPath)));

  betterIpcMain.handle("fs:move", (_event, source, target, options) =>
    fs.move(fromWire(source), fromWire(target), options),
  );

  betterIpcMain.handle("fs:stat", async (_event, inputPath, options) => {
    const result = await fs.stat(fromWire(inputPath), options);
    return statToWire(result);
  });

  // Directory enumeration: the FS API returns an async iterator, which
  // cannot cross IPC. Main holds the iterator behind a numeric handle and
  // the renderer pulls fixed-size batches through fs:enumerate-next.
  // Handles evict on exhaustion, explicit close, or renderer destruction.
  const enumerations = new Map<
    number,
    {
      iterator: AsyncIterator<QualifiedPath | [QualifiedPath, Status]>;
      sender: WebContents;
      onDestroyed: () => void;
    }
  >();
  let nextEnumerationHandle = 1;

  const evictEnumeration = (handle: number) => {
    const session = enumerations.get(handle);
    if (session === undefined) return;

    enumerations.delete(handle);
    session.sender.removeListener("destroyed", session.onDestroyed);

    // Releases the opendir handle inside the backend iterator. Detaching
    // the destroyed listener here is what keeps repeated enumerations from
    // leaking listeners onto the sender.
    void session.iterator.return?.(undefined);
  };

  betterIpcMain.handle("fs:enumerate-open", async (event, inputPath, options) => {
    const iterator = await fs.enumerateDirectory(fromWire(inputPath), options);
    const handle = nextEnumerationHandle++;
    const sender = event.sender;

    const onDestroyed = () => evictEnumeration(handle);
    sender.once("destroyed", onDestroyed);

    enumerations.set(handle, { iterator, sender, onDestroyed });
    return handle;
  });

  betterIpcMain.handle("fs:enumerate-next", async (_event, handle: number, max: number) => {
    const session = enumerations.get(handle);
    if (session === undefined) {
      throw new VortexError(`No enumeration session for handle ${handle}`, {
        kind: "argument-invalid",
        argument: "handle",
      });
    }

    const entries: EnumerateEntryWire[] = [];
    let done = false;
    try {
      for (let pulled = 0; pulled < max; pulled++) {
        const step = await session.iterator.next();
        if (step.done === true) {
          done = true;
          break;
        }

        entries.push(enumerationEntryToWire(step.value));
      }
    } catch (err) {
      // A failed listing cannot continue: evict it so the opendir handle is released.
      evictEnumeration(handle);
      throw err;
    }

    if (done) {
      // Exhausted: full eviction so the opendir handle is released and the
      // destroyed listener is detached. A close call from the renderer
      // afterwards is a tolerated no-op.
      evictEnumeration(handle);
    }

    // A done reply still carries the tail of the listing.
    return { done, entries };
  });

  betterIpcMain.handle("fs:enumerate-close", (_event, handle: number) => {
    evictEnumeration(handle);
  });

  // Watchers: the FS API returns an async iterator that outlives any single
  // call, so main holds it behind a numeric handle and the renderer
  // long-polls fs:watch-next (one call in flight). A watcher holds an OS
  // watch for as long as it lives, so besides exhaustion and explicit close
  // it is also evicted when the sender is destroyed, its render process
  // dies or it navigates (a reload drops the renderer's handles).
  const watches = new Map<
    number,
    { watcher: FileWatcher; sender: WebContents; detach: () => void }
  >();
  let nextWatchHandle = 1;

  const evictWatch = (handle: number) => {
    const session = watches.get(handle);
    if (session === undefined) return;

    watches.delete(handle);
    session.detach();

    // Also resolves a pending fs:watch-next as done.
    void session.watcher.close();
  };

  betterIpcMain.handle("fs:watch-open", async (event, inputPath, kind, options) => {
    const watchOptions = {
      settleTime:
        options?.settleMs === undefined
          ? undefined
          : Temporal.Duration.from({ milliseconds: options.settleMs }),
      reconcileInterval:
        options?.reconcileMs === undefined || options.reconcileMs === false
          ? options?.reconcileMs
          : Temporal.Duration.from({ milliseconds: options.reconcileMs }),
    };

    const path = fromWire(inputPath);
    const watcher =
      kind === "file"
        ? await fs.watchFile(path, watchOptions)
        : await fs.watchDirectory(path, { ...watchOptions, include: options?.include });

    const handle = nextWatchHandle++;
    const sender = event.sender;

    const onGone = () => evictWatch(handle);
    const onNavigation = (details: { isMainFrame: boolean; isSameDocument: boolean }) => {
      if (details.isMainFrame && !details.isSameDocument) evictWatch(handle);
    };
    sender.once("destroyed", onGone);
    sender.once("render-process-gone", onGone);
    sender.on("did-start-navigation", onNavigation);

    watches.set(handle, {
      watcher,
      sender,
      detach: () => {
        sender.removeListener("destroyed", onGone);
        sender.removeListener("render-process-gone", onGone);
        sender.removeListener("did-start-navigation", onNavigation);
      },
    });
    return handle;
  });

  betterIpcMain.handle("fs:watch-next", async (_event, handle: number) => {
    const session = watches.get(handle);
    if (session === undefined) {
      throw new VortexError(`No watch session for handle ${handle}`, {
        kind: "argument-invalid",
        argument: "handle",
      });
    }

    let step: IteratorResult<readonly WatchEvent[], undefined>;
    try {
      step = await session.watcher.next();
    } catch (err) {
      evictWatch(handle);
      throw err;
    }

    if (step.done === true) {
      evictWatch(handle);
      return { done: true, events: [] };
    }

    return {
      done: false,
      events: step.value.map((e) => ({ kind: e.kind, path: toWire(e.path) })),
    };
  });

  betterIpcMain.handle("fs:watch-close", (_event, handle: number) => {
    evictWatch(handle);
  });

  // Streams: the FS API returns web streams, which cannot cross IPC. Main
  // holds the stream behind a numeric handle; the renderer pulls batches of
  // bytes through fs:stream-read or pushes bytes through fs:stream-write.
  // Handles evict on exhaustion, explicit close, or renderer destruction.
  type StreamSession =
    | {
        kind: "read";
        reader: ReadableStreamDefaultReader<Uint8Array>;
        sender: WebContents;
        onDestroyed: () => void;
      }
    | {
        kind: "write";
        writer: WritableStreamDefaultWriter<Uint8Array>;
        sender: WebContents;
        onDestroyed: () => void;
      };

  const streams = new Map<number, StreamSession>();
  let nextStreamHandle = 1;

  const evictStream = (handle: number) => {
    const session = streams.get(handle);
    if (session === undefined) return;

    streams.delete(handle);
    session.sender.removeListener("destroyed", session.onDestroyed);
    if (session.kind === "read") {
      // Releases the fd inside the backend stream (autoClose). Ignoring the
      // rejection: eviction also happens on error/destroyed where cancel is
      // a tolerated no-op.
      void session.reader.cancel().catch(() => undefined);
    } else {
      // abort, not close: a renderer that died mid-way must not leave a
      // file that looks like it completed. Discards buffered bytes, closes
      // the fd, leaves the file truncated at the last flushed offset.
      void session.writer.abort().catch(() => undefined);
    }
  };

  betterIpcMain.handle("fs:stream-open", async (event, inputPath, mode, options) => {
    if (mode !== "r" && mode !== "w") {
      throw new VortexError(`Unknown stream mode '${String(mode)}' for '${inputPath.path}'`, {
        kind: "argument-invalid",
        argument: "mode",
      });
    }

    const sender = event.sender;
    const handle = nextStreamHandle++;
    const onDestroyed = () => evictStream(handle);

    if (mode === "r") {
      const stream = await fs.createStream(fromWire(inputPath), "r", options);
      sender.once("destroyed", onDestroyed);
      streams.set(handle, { kind: "read", reader: stream.getReader(), sender, onDestroyed });
    } else {
      const stream = await fs.createStream(fromWire(inputPath), "w", {
        start: options?.start,
      });
      sender.once("destroyed", onDestroyed);
      streams.set(handle, { kind: "write", writer: stream.getWriter(), sender, onDestroyed });
    }

    return handle;
  });

  betterIpcMain.handle("fs:stream-read", async (_event, handle: number, max: number) => {
    const session = streams.get(handle);
    if (session === undefined) {
      throw new VortexError(`No stream session for handle ${handle}`, {
        kind: "argument-invalid",
        argument: "handle",
      });
    }
    if (session.kind !== "read") {
      throw new VortexError(`Stream session ${handle} is a write stream`, {
        kind: "argument-invalid",
        argument: "handle",
      });
    }

    const chunks: Uint8Array[] = [];
    let collected = 0;
    let done = false;
    while (collected < max) {
      const step = await session.reader.read();
      if (step.done) {
        done = true;
        break;
      }

      collected += step.value.length;
      chunks.push(step.value);
    }

    if (done) {
      // Exhausted: full eviction so the fd is released and the destroyed
      // listener is detached. A close call from the renderer afterwards is
      // a tolerated no-op.
      evictStream(handle);
    }

    // A done reply still carries the tail of the file.
    return { done, bytes: Buffer.concat(chunks) };
  });

  betterIpcMain.handle("fs:stream-write", async (_event, handle: number, bytes: Uint8Array) => {
    const session = streams.get(handle);
    if (session === undefined) {
      throw new VortexError(`No stream session for handle ${handle}`, {
        kind: "argument-invalid",
        argument: "handle",
      });
    }
    if (session.kind !== "write") {
      throw new VortexError(`Stream session ${handle} is a read stream`, {
        kind: "argument-invalid",
        argument: "handle",
      });
    }

    try {
      await session.writer.write(bytes);
    } catch (err) {
      // A failed write leaves the stream unusable: evict (aborting the
      // writer) before the rejection travels back to the renderer.
      evictStream(handle);
      throw err;
    }
  });

  betterIpcMain.handle("fs:stream-close", async (_event, handle: number) => {
    const session = streams.get(handle);
    // A close call for an unknown handle is a tolerated no-op: main evicts
    // on exhaustion and on write errors already.
    if (session === undefined) return;

    if (session.kind === "write") {
      // Graceful: flush pending node-buffered bytes, then autoClose ends
      // the fd. Evicting afterwards abort()s a no-op writer at worst.
      await session.writer.close().catch(() => undefined);
      evictStream(handle);
      return;
    }

    // Read: cancel is the correct close for a stream that may not be
    // exhausted.
    evictStream(handle);
  });
}

function enumerationEntryToWire(
  value: QualifiedPath | [QualifiedPath, Status],
): EnumerateEntryWire {
  if (Array.isArray(value)) {
    const [qualifiedPath, status] = value;
    return [toWire(qualifiedPath), statusToWire(status)];
  }

  return toWire(value);
}

function statToWire(result: StatResult): TemporalWire<StatResult> {
  if (!result.exists) return result;
  return { exists: true, ...statusToWire(result) };
}

function statusToWire(status: Status): TemporalWire<Status> {
  if (status.isSymLink) {
    return {
      ...status,
      ...timesToWire(status),
      symLinkData: timesToWire(status.symLinkData),
    };
  }

  return {
    ...status,
    ...timesToWire(status),
  };
}

function timesToWire(times: StatusTime): TemporalWire<StatusTime> {
  return {
    accessTime: times.accessTime.epochNanoseconds,
    modifiedTime: times.modifiedTime.epochNanoseconds,
    changeTime: times.changeTime.epochNanoseconds,
    creationTime: times.creationTime.epochNanoseconds,
  };
}

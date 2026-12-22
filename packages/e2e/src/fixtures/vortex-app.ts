import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  test as base,
  _electron as electron,
  expect,
  type ElectronApplication,
  type Page,
  type TestInfo,
} from "@playwright/test";

import { cleanupFakeGame } from "../fixtures/game-setup/fake-game";
import { seededAuthStatePath } from "../helpers/authState";
import {
  type DiagnosticsTeardown,
  instrumentNexusPage,
  instrumentVortexInstance,
  instrumentVortexWindow,
} from "../helpers/diagnostics";
import { manageGame, type ManagedGame } from "../helpers/games";
import { stubRemoteImages } from "../helpers/imageStub";
import { loginToNexus } from "../helpers/login";
import { launchNexusBrowser } from "../helpers/nexusBrowser";
import { neutralizeOsProtocolRegistration } from "../helpers/protocolClient";
import { Timeouts } from "../helpers/timeouts";
import type { NexusUser } from "../helpers/users";
import {
  cleanupVortexInstance,
  isHeadless,
  prepareVortexInstance,
  resolveElectronBinary,
  resolveMainDir,
} from "../vortex-instance";

/** Close Electron app; kill process if normal teardown hangs too long. */
async function closeElectronApp(app: ElectronApplication, timeoutMs = 15_000): Promise<void> {
  const proc = app.process();
  let timer: ReturnType<typeof setTimeout> | undefined;

  const closePromise = app
    .close()
    .then(() => true)
    .catch(() => true);
  const timeoutPromise = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), timeoutMs);
  });

  const closed = await Promise.race([closePromise, timeoutPromise]);
  if (timer !== undefined) clearTimeout(timer);
  // Hard-kill works cross-platform via Node ChildProcess.kill().
  if (!closed) proc.kill("SIGKILL");
}

function isMainWindow(win: Page): boolean {
  try {
    return win.url().includes("index.html");
  } catch {
    return false;
  }
}

/** Wait for the main window to appear. */
async function waitForMainWindow(vortexApp: ElectronApplication): Promise<Page> {
  // Check existing windows first in case the main window is already open.
  for (const win of vortexApp.windows()) {
    if (isMainWindow(win)) {
      return win;
    }
  }

  return new Promise<Page>((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timeout);
      vortexApp.off("window", onWindow);
      vortexApp.process().off("exit", onExit);
    };

    const found = (page: Page) => {
      cleanup();
      resolve(page);
    };

    // A window is usually reported before its first navigation, while its URL
    // is still empty, so a window that isn't the main one yet may become it.
    const onWindow = (page: Page) => {
      if (isMainWindow(page)) {
        found(page);
        return;
      }
      page
        .waitForURL(/index\.html/, { timeout: Timeouts.LIFECYCLE })
        .then(() => found(page))
        .catch(() => undefined);
    };

    // If the Electron process crashes/exits before the main window appears,
    // fail fast instead of waiting for the full timeout.
    const onExit = (code: number | null) => {
      cleanup();
      reject(
        new Error(
          `Vortex process exited unexpectedly with code ${code} before the main window appeared. ` +
            `Check the app logs for 'App threw an error during load' or similar startup errors.`,
        ),
      );
    };

    const timeout = setTimeout(() => {
      cleanup();
      reject(new Error("Timed out waiting for the Vortex main window to appear."));
    }, Timeouts.LIFECYCLE);

    vortexApp.on("window", onWindow);
    vortexApp.process().on("exit", onExit);

    // Windows that were already open but not yet navigated when we checked above.
    for (const win of vortexApp.windows()) onWindow(win);
  });
}

/** Wait for the main window to be fully ready */
async function setupMainWindow(app: ElectronApplication, timeoutMs: number): Promise<Page> {
  const mainWindow = await waitForMainWindow(app);

  await mainWindow.route(/youtube(-nocookie)?\.com|youtu\.be/, (route) =>
    route.fulfill({ status: 204, body: "" }),
  );

  // Serve a single cached empty image instead of fetching mod thumbnails and
  // other remote images from the server.
  await stubRemoteImages(mainWindow);

  // The renderer first mounts the transient #loading-screen into #content, then
  // swaps it for the app layout once the extensions have loaded. Waiting for
  // #loading-screen itself raced that swap: on a quick start it was already gone
  // by the time the routes above were set up, and the wait hung for the whole
  // timeout with the app fully loaded. Wait for whatever the renderer mounted
  // first, then for the loading screen to be gone, so tests start on the app UI.
  const deadline = Date.now() + timeoutMs;
  const pastLoadingScreen = async (): Promise<void> => {
    await mainWindow.waitForSelector("#content > *", { state: "attached", timeout: timeoutMs });
    await mainWindow.waitForSelector("#loading-screen", {
      state: "detached",
      timeout: Math.max(deadline - Date.now(), 1),
    });
  };

  // Race against process exit so a crash produces a clear error rather than
  // the generic "Target page, context or browser has been closed".
  await Promise.race([
    pastLoadingScreen(),
    new Promise<never>((_, reject) => {
      app.process().once("exit", (code, signal) => {
        reject(
          new Error(
            `Vortex process exited (code=${code ?? "null"} signal=${signal ?? "null"}) ` +
              `before the app finished loading.`,
          ),
        );
      });
    }),
  ]);

  return mainWindow;
}

// ---------------------------------------------------------------------------
// Worker-scoped auth snapshot interface
// ---------------------------------------------------------------------------

interface AuthSnapshot {
  /** Path to the read-only Vortex user-data snapshot. Callers must copy before use. */
  snapshotDir: string;
  /**
   * Path to a Playwright storage-state JSON file (Nexus website cookies).
   * Pass to launchNexusBrowser({ storageStatePath }) to get a logged-in browser.
   * Undefined when the OAuth login did not produce a reusable browser context.
   */
  storageStatePath: string | undefined;
}

interface WorkerAuthSnapshots {
  /**
   * Returns the auth snapshot for the given user.
   * Authenticates once per worker per user; subsequent calls return the cached result.
   * testInfo is the triggering test, used to attach diagnostics if the build fails.
   */
  get(user: NexusUser, testInfo: TestInfo): Promise<AuthSnapshot>;
}

// ---------------------------------------------------------------------------
// Fixture types
// ---------------------------------------------------------------------------

export type VortexTestFixtures = {
  /** Path to the isolated temp user-data directory for this test. */
  vortexUserDataDir: string;
  /** Electron app instance — one per test. */
  vortexApp: ElectronApplication;
  /** Main Vortex window, past the splash screen — one per test. */
  vortexWindow: Page;
  /** Managed fake game installation — set up before the test, cleaned up after. */
  managedGame: ManagedGame;
  /**
   * Path to a Playwright storage-state JSON file with Nexus website cookies,
   * or undefined when nexusUser is null. Used internally by the nexusPage fixture.
   */
  nexusStorageState: string | undefined;
  /**
   * A logged-in Chromium page pointed at nexusmods.com. Requires nexusUser to be set —
   * the test is skipped automatically when no user is configured.
   * Tracing is started on setup and attached to the test report on teardown.
   */
  nexusPage: Page;
};

export type VortexWorkerFixtures = {
  /** Lazily builds and caches per-role auth snapshots for the lifetime of a worker. */
  workerAuthSnapshots: WorkerAuthSnapshots;
};

export type VortexOptions = {
  /**
   * The Nexus user to authenticate as. When set, vortexUserDataDir is
   * pre-seeded from a worker-scoped snapshot so the app starts logged in.
   * Defaults to null (no login, fresh empty state).
   *
   * Set via test.use({ nexusUser: freeUser }) or test.use({ nexusUser: premiumUser }).
   */
  nexusUser: NexusUser | null;
};

/** Chromium switches that stop a hidden window being throttled (as Playwright's Chromium launch uses). */
const UNTHROTTLE_SWITCHES = [
  "--disable-background-timer-throttling",
  "--disable-backgrounding-occluded-windows",
  "--disable-renderer-backgrounding",
];

/**
 * VORTEX_E2E_HEADLESS keeps Vortex's windows hidden, and Chromium produces no
 * frames for a window that was never shown, whatever its throttling settings.
 * Playwright then falls back to ~1 fps for its "stable" checks. Show each window
 * instead, but fully transparent, click-through and off the taskbar, so a
 * headless run still puts nothing in front of the person at the machine.
 *
 * Electron's setOpacity does nothing on Linux, so there the windows do show.
 * CI's Linux job runs under xvfb, where nobody sees them; on a Linux desktop,
 * expect Vortex's windows to appear during a headless run.
 */
async function revealHiddenWindows(app: ElectronApplication): Promise<void> {
  await app
    .evaluate(({ app: electronApp, BrowserWindow }) => {
      const reveal = (win: Electron.BrowserWindow): void => {
        if (win.isDestroyed() || win.isVisible()) return;
        win.setOpacity(0);
        win.setIgnoreMouseEvents(true);
        win.setSkipTaskbar(true);
        win.showInactive();
      };
      for (const win of BrowserWindow.getAllWindows()) reveal(win);
      electronApp.on("browser-window-created", (_event, win) => {
        win.once("ready-to-show", () => reveal(win));
      });
    })
    .catch((e: unknown) => console.warn("Could not reveal the hidden Vortex windows:", e));
}

/** Launch a Vortex Electron app against the given user-data dir. */
async function launchVortexApp(
  userDataDir: string,
  opts: { timeout: number; inspect?: boolean },
): Promise<ElectronApplication> {
  const { env } = prepareVortexInstance(userDataDir);
  const mainDir = resolveMainDir();
  const app = await electron.launch({
    executablePath: resolveElectronBinary(),
    args: [
      // Disable the GPU process in headless runs, E2E tests don't need GPU
      // rendering there, and the GPU subprocess can easily crash on CI.
      ...(isHeadless ? ["--disable-gpu"] : []),
      // The window is hidden in headless runs (VORTEX_E2E_HEADLESS), and Chromium
      // throttles hidden/occluded windows: timers clamp to 1s and frames stop. Every
      // Playwright action waits for the element to be stable across frames, so each
      // click or hover then costs ~2s (and more under load). Playwright's own
      // Chromium launches pass the same switches.
      ...UNTHROTTLE_SWITCHES,
      // When inspecting, open a fixed CDP endpoint so Chrome DevTools MCP can attach
      // on 127.0.0.1:9222 alongside Playwright's own connection. Only one process can
      // own the port, so inspect runs must use --workers=1.
      ...(opts.inspect ? ["--remote-debugging-port=9222"] : []),
      mainDir,
    ],
    env,
    cwd: mainDir,
    timeout: opts.timeout,
  });

  if (isHeadless) await revealHiddenWindows(app);

  const proc = app.process();
  proc.on("error", (err) => {
    console.error("Electron child process error:", err);
  });

  proc.on("exit", (code, signal) => {
    if (code === 0) return;
    console.warn(`Electron process exited - code=${code ?? "null"} signal=${signal ?? "null"}`);
  });

  return app;
}

/**
 * Playwright test with Vortex fixtures.
 *
 * Each test gets its own Electron process and isolated user-data directory.
 * This guarantees full state isolation — no login state, Redux store, or
 * on-disk data leaks between tests, regardless of worker count.
 *
 * Role-based login:
 *   import { test, expect } from '../fixtures/vortex-app';
 *   import { freeUser } from '../helpers/users';
 *   test.use({ nexusUser: freeUser });
 *   test('my test', async ({ vortexWindow }) => { ... });
 *
 * Login + managed game:
 *   test.use({ nexusUser: freeUser });
 *   test('my test', async ({ vortexWindow, managedGame }) => { ... });
 *
 * No login (default):
 *   test('my test', async ({ vortexWindow }) => { ... });
 */
export const test = base.extend<VortexTestFixtures & VortexOptions, VortexWorkerFixtures>({
  // ---------------------------------------------------------------------------
  // Worker-scoped: auth snapshot cache
  // ---------------------------------------------------------------------------

  workerAuthSnapshots: [
    // oxlint-disable-next-line no-empty-pattern
    async ({}, use) => {
      const snapshots = new Map<string, AuthSnapshot>();
      const pending = new Map<string, Promise<AuthSnapshot>>();
      const snapshotDirs: string[] = [];

      const instance: WorkerAuthSnapshots = {
        get(user: NexusUser, testInfo: TestInfo): Promise<AuthSnapshot> {
          const key = user.username;

          const cached = snapshots.get(key);
          if (cached !== undefined) return Promise.resolve(cached);

          const inflight = pending.get(key);
          if (inflight !== undefined) return inflight;

          const buildPromise = (async (): Promise<AuthSnapshot> => {
            const snapshotBase = fs.mkdtempSync(path.join(os.tmpdir(), "vortex-e2e-snap-"));
            snapshotDirs.push(snapshotBase);

            const app = await launchVortexApp(snapshotBase, { timeout: Timeouts.SNAPSHOT });
            const instanceTeardown = instrumentVortexInstance(snapshotBase, "snapshot");
            let windowTeardown: DiagnosticsTeardown | undefined;
            let storageStatePath: string | undefined;
            let failed = false;

            try {
              const window = await setupMainWindow(app, Timeouts.SNAPSHOT);
              windowTeardown = await instrumentVortexWindow(app, window, "snapshot");
              // Reuse a Nexus session saved locally by `pnpm auth:capture`, so
              // logging in skips the captcha. CI has none, so it logs in with
              // the username and password as before.
              const seededStorageState = seededAuthStatePath(user);
              const loginResult = await loginToNexus(app, window, user, {
                skipSteps: true,
                keepBrowser: true,
                storageStatePath: seededStorageState,
                nexusDiagnostics: { testInfo, prefix: "snapshot-nexus" },
              });
              if (loginResult !== null) {
                // Save the Nexus website session cookies so mods tests can reuse
                // a logged-in browser without repeating the OAuth flow.
                const stateFile = path.join(snapshotBase, "nexus-auth.json");
                await loginResult.page.context().storageState({ path: stateFile });
                await loginResult.browser.close();
                storageStatePath = stateFile;
              }
            } catch (e) {
              // At fixture-setup time testInfo.status is not yet recorded, so the
              // teardown can't infer failure on its own — signal it explicitly.
              failed = true;
              throw e;
            } finally {
              await instanceTeardown(testInfo, failed);
              if (windowTeardown !== undefined) await windowTeardown(testInfo, failed);
              // Clean close flushes DuckDB WAL so state.v2 is consistent on disk.
              await closeElectronApp(app);
            }

            const snapshot: AuthSnapshot = { snapshotDir: snapshotBase, storageStatePath };
            snapshots.set(key, snapshot);
            return snapshot;
          })();

          // Register before awaiting so concurrent callers share the same promise.
          pending.set(key, buildPromise);

          return buildPromise.finally(() => {
            pending.delete(key);
          });
        },
      };

      await use(instance);

      // Best-effort: this runs when the worker shuts down (including after a test
      // timed out and the worker is replaced), and a failure here is reported
      // against whichever test happens to be running — an unrelated one.
      for (const dir of snapshotDirs) {
        try {
          cleanupVortexInstance(dir);
        } catch (e) {
          console.warn(`Could not remove auth snapshot ${dir}:`, e);
        }
      }
    },
    { scope: "worker", timeout: Timeouts.SNAPSHOT },
  ],

  // ---------------------------------------------------------------------------
  // Test option: which user role to authenticate as (default: no login)
  // ---------------------------------------------------------------------------

  nexusUser: [null, { option: true }],

  // ---------------------------------------------------------------------------
  // Test-scoped fixtures
  // ---------------------------------------------------------------------------

  vortexUserDataDir: async ({ workerAuthSnapshots, nexusUser }, use, testInfo) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vortex-e2e-"));

    if (nexusUser !== null) {
      // Copy the snapshot (produced by a clean Electron close, so DuckDB is
      // fully flushed) into the fresh test dir. prepareVortexInstance will then
      // point ELECTRON_USERDATA/ELECTRON_APPDATA at the copied subdirs.
      const { snapshotDir } = await workerAuthSnapshots.get(nexusUser, testInfo);
      fs.cpSync(snapshotDir, dir, { recursive: true });
    }

    await use(dir);
    cleanupVortexInstance(dir);
  },

  vortexApp: async ({ vortexUserDataDir }, use) => {
    const app = await launchVortexApp(vortexUserDataDir, {
      timeout: Timeouts.LIFECYCLE,
      inspect: !!process.env.VORTEX_E2E_INSPECT,
    });
    // Test-side replacement for the removed production VORTEX_E2E gate: stop this
    // instance from seizing the OS nxm:// handler. Runs before the renderer's
    // deferred protocol registration (launchVortexApp returns at app-ready).
    await neutralizeOsProtocolRegistration(app);
    await use(app);
    await closeElectronApp(app);
  },

  vortexWindow: async ({ vortexApp, vortexUserDataDir }, use, testInfo) => {
    const instanceTeardown = instrumentVortexInstance(vortexUserDataDir, "main");
    let windowTeardown: DiagnosticsTeardown | undefined;
    try {
      const mainWindow = await setupMainWindow(vortexApp, Timeouts.LIFECYCLE);
      windowTeardown = await instrumentVortexWindow(vortexApp, mainWindow, "main");
      await use(mainWindow);
    } finally {
      await instanceTeardown(testInfo);
      if (windowTeardown !== undefined) await windowTeardown(testInfo);
    }
  },

  nexusStorageState: async ({ workerAuthSnapshots, nexusUser }, use, testInfo) => {
    if (nexusUser === null) {
      await use(undefined);
      return;
    }
    const { storageStatePath } = await workerAuthSnapshots.get(nexusUser, testInfo);
    await use(storageStatePath);
  },

  nexusPage: async ({ nexusStorageState }, use, testInfo) => {
    if (nexusStorageState === undefined) {
      testInfo.skip(true, "nexusPage requires a logged-in user — set nexusUser in test.use()");
      return;
    }
    const { page, close } = await launchNexusBrowser({ storageStatePath: nexusStorageState });
    const teardown = await instrumentNexusPage(page, "nexus");
    await use(page);
    await teardown(testInfo);
    await close().catch(() => undefined);
  },

  managedGame: async (
    { vortexWindow, vortexApp }: { vortexWindow: Page; vortexApp: ElectronApplication },
    use: (game: ManagedGame) => Promise<void>,
  ) => {
    const game = await manageGame(vortexWindow, vortexApp, "stardewvalley");
    await use(game);
    cleanupFakeGame(game.basePath);
  },
});

export { expect };
export type { ManagedGame } from "../helpers/games";
export type { NexusUser } from "../helpers/users";

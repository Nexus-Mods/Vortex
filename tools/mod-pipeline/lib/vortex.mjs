/** Starting, finding and killing the dev Vortex that manages the setup. */

import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import * as path from "node:path";

import { waitFor } from "./cdp.mjs";
import { mainPath } from "./context.mjs";

const VORTEX_WINDOW_TITLE = "Vortex (fake Skyrim SE)";

/** Whether a Vortex answers on the debug port. */
export const vortexAnswers = (port) =>
  fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(2000) }).then(
    () => true,
    () => false,
  );

/** Starts dev Vortex with the setup's own user data, its debug port open. */
export function launchVortex({ port, userDataPath, appDataPath }) {
  if (!existsSync(path.join(mainPath, "build", "index.html"))) {
    throw new Error("src/main/build is missing; run `pnpm run build` first");
  }
  const env = {
    ...process.env,
    NODE_ENV: "development",
    // no game discovery, and its own user data
    VORTEX_E2E: "1",
    ELECTRON_USERDATA: userDataPath,
    ELECTRON_APPDATA: appDataPath,
  };
  // set by editor-hosted shells
  delete env.ELECTRON_RUN_AS_NODE;
  const electron = `pnpm electron . --remote-debugging-port=${port}`;
  // on Windows Vortex gets a console window of its own, which shows its output; cmd /k keeps
  // that window open once Vortex ends, so what it printed last can still be read
  const child = spawn(
    process.platform === "win32" ? `start "${VORTEX_WINDOW_TITLE}" cmd /k ${electron}` : electron,
    { cwd: mainPath, env, shell: true, detached: process.platform !== "win32", stdio: "ignore" },
  );
  child.unref();
}

/** The id of the process listening on the debug port: Vortex's main process. */
function debugPortOwner(port) {
  const { stdout } =
    process.platform === "win32"
      ? spawnSync(
          "powershell",
          [
            "-NoProfile",
            "-Command",
            // the listener's state can read as 0 rather than Listen; closed ones belong to process 0
            `(Get-NetTCPConnection -LocalPort ${port} | Where-Object OwningProcess -ne 0).OwningProcess`,
          ],
          { encoding: "utf8" },
        )
      : spawnSync("lsof", ["-t", `-iTCP:${port}`, "-sTCP:LISTEN"], { encoding: "utf8" });
  const processId = Number.parseInt(stdout.trim().split(/\s+/)[0] ?? "", 10);
  if (Number.isNaN(processId)) {
    throw new Error(`no process listens on debug port ${port}`);
  }
  return processId;
}

/** Ends the Vortex on the debug port at once, as a crash does. */
export async function killVortex(port) {
  const processId = debugPortOwner(port);
  if (process.platform === "win32") {
    // /T ends the whole process tree: Electron's renderer and helpers
    const { status } = spawnSync("taskkill", ["/PID", String(processId), "/T", "/F"]);
    if (status !== 0) {
      throw new Error(`couldn't kill Vortex's process ${processId}`);
    }
  } else {
    process.kill(processId, "SIGKILL");
  }
  await waitFor(
    "Vortex to end",
    async () => ((await vortexAnswers(port)) ? undefined : true),
    30_000,
  );
}

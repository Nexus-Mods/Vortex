import * as fs from "node:fs";
import * as path from "node:path";

import { app, dialog } from "electron";

function configurePortable(env: NodeJS.ProcessEnv, argv: string[]) {
  const root = app.isPackaged
    ? path.dirname(app.getPath("exe"))
    : path.resolve(app.getAppPath(), "../..");
  const testing = !app.isPackaged && env.VORTEX_E2E === "1";
  if (testing && (!env.ELECTRON_USERDATA || !env.ELECTRON_APPDATA)) {
    throw new Error("Missing isolated test directories");
  }
  if (!testing && argv.some((arg) => /^--(?:shared|user-data(?:-dir)?)(?:=|$)/i.test(arg))) {
    throw new Error("AuraForge uses only its adjacent portable profile. Remove the data override.");
  }
  const base =
    testing && env.ELECTRON_APPDATA ? env.ELECTRON_APPDATA : path.join(root, "AuraForgeData");
  const profile =
    testing && env.ELECTRON_USERDATA ? env.ELECTRON_USERDATA : path.join(base, "Profile");
  const paths = {
    appData: base,
    userData: profile,
    sessionData: path.join(profile, "WebData"),
    temp: path.join(profile, "temp"),
    logs: path.join(profile, "Logs"),
    crashDumps: path.join(profile, "temp", "dumps"),
    downloads: path.join(profile, "Downloads"),
  };

  // Reject junctions and files before creating descendants outside the portable tree.
  const cache = path.join(paths.sessionData, "Cache");
  for (const dir of [...Object.values(paths), cache]) {
    if (!path.isAbsolute(dir)) throw new Error("Expected an absolute profile directory");
    const stat = fs.lstatSync(dir, { throwIfNoEntry: false });
    if (stat && (!stat.isDirectory() || stat.isSymbolicLink())) {
      throw new Error("Unsafe portable directory " + dir);
    }
    fs.mkdirSync(dir, { recursive: true });
    const probe = path.join(dir, ".write-" + process.pid);
    fs.writeFileSync(probe, "", { flag: "wx" });
    fs.unlinkSync(probe);
  }

  app.setName("AuraForge");
  if (process.platform === "win32") app.setAppUserModelId("io.auraforge.manager");
  for (const key of Object.keys(paths) as (keyof typeof paths)[]) app.setPath(key, paths[key]);
  app.setAppLogsPath(paths.logs);
  app.commandLine.appendSwitch("disk-cache-dir", cache);
  Object.assign(env, {
    ELECTRON_APPDATA: base,
    ELECTRON_USERDATA: profile,
    ELECTRON_TEMP: paths.temp,
    TMP: paths.temp,
    TEMP: paths.temp,
    TMPDIR: paths.temp,
  });
}

try {
  configurePortable(process.env, process.argv);
} catch (error) {
  dialog.showErrorBox("AuraForge could not open portable storage", String(error));
  process.exit(1);
}

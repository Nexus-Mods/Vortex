// Run only the portable entry. Application startup is replaced by assertions.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import path from "node:path";
import { runInNewContext } from "node:vm";
import { createRequire } from "node:module";
import { buildPortable } from "../src/main/build-portable.mjs";

const require = createRequire(import.meta.url);
const { output } = await buildPortable(false);
const code = output[0].code;
const scratch = path.resolve(import.meta.dirname, "../AuraForgeData/DevTools/Scratch");
fs.mkdirSync(scratch, { recursive: true });
const folder = fs.mkdtempSync(path.join(scratch, "portable-"));

function launch(root, packaged, args = []) {
  const values = {};
  const env = { ELECTRON_USERDATA: path.join(folder, "foreign") };
  let loaded = false;
  const app = {
    isPackaged: packaged,
    getAppPath: () => path.join(root, "src", "main"),
    getPath: (key) => key === "exe" ? path.join(root, "AuraForge.exe") : values[key],
    setPath: (key, dir) => { values[key] = dir; },
    setName: (name) => assert.equal(name, "AuraForge"),
    setAppUserModelId: (id) => assert.equal(id, "io.auraforge.manager"),
    setAppLogsPath: (dir) => assert.equal(dir, values.logs),
    commandLine: { appendSwitch: (name, dir) => {
      if (name === "disk-cache-dir") assert.equal(dir, path.join(values.sessionData, "Cache"));
    } },
  };
  runInNewContext(code, {
    process: { env, argv: args, platform: "win32", pid: process.pid, exit: () => assert.fail() },
    require(id) {
      if (id === "electron") return { app, dialog: { showErrorBox: (_, msg) => { throw Error(msg); } } };
      if (id === "./application.cjs") {
        assert.equal(values.userData, path.join(root, "AuraForgeData", "Profile"));
        assert.equal(env.TEMP, values.temp);
        assert.equal(env.ELECTRON_USERDATA, values.userData);
        for (const dir of Object.values(values)) {
          assert.ok(!path.relative(root, dir).startsWith(".."));
          assert.ok(fs.statSync(dir).isDirectory());
        }
        loaded = true;
        return {};
      }
      assert.ok(["node:fs", "node:path"].includes(id));
      return require(id);
    },
  });
  assert.ok(loaded);
  return values.userData;
}

try {
  const a = path.join(folder, "original");
  const b = path.join(folder, "moved folder");
  const first = launch(a, false);
  fs.writeFileSync(path.join(first, "marker"), "saved");
  assert.equal(launch(a, false), first);
  fs.renameSync(a, b);
  assert.equal(fs.readFileSync(path.join(launch(b, true), "marker"), "utf8"), "saved");
  assert.ok(!fs.existsSync(a));
  for (const arg of ["--shared", "--user-data=X", "--user-data-dir=X"]) {
    assert.throws(() => launch(b, true, [arg]), /override/);
  }
  fs.mkdirSync(a);
  fs.writeFileSync(path.join(a, "AuraForgeData"), "blocked");
  assert.throws(() => launch(a, true), /Unsafe portable directory/);
  assert.ok(!fs.existsSync(path.join(folder, "foreign")));
  console.log("Portable startup passed: initial paths, restart, move, overrides, blocked storage.");
} finally {
  fs.rmSync(folder, { recursive: true, force: true });
}
// Parse only the affected UI modules, without walking the workspace dependency graph.
const { rolldown } = await import("rolldown");
for (const file of [
  "util/startupSettings.ts",
  "extensions/nexus_integration/index.tsx",
  "extensions/settings_interface/SettingsInterface.tsx",
]) {
  const full = path.resolve(import.meta.dirname, "../src/renderer/src", file);
  const unit = await rolldown({
    input: full,
    external: (id, importer) => importer !== undefined,
  });
  try {
    await unit.generate({ format: "esm" });
  } finally {
    await unit.close();
  }
}
console.log("Startup settings, Nexus integration and Windows settings parsed.");
await buildPortable(true);


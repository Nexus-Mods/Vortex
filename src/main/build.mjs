import * as fs from "node:fs/promises";
import * as path from "node:path";

import { rolldown } from "rolldown";

import { createConfig, mainOutputDirectory } from "../../rolldown.base.mjs";

import { buildPortable } from "./build-portable.mjs";

const INPUT = path.resolve(import.meta.dirname, "src", "main.ts");
const OUTPUT = path.join(mainOutputDirectory, "application.cjs");

const config = createConfig(INPUT, OUTPUT, "cjs", [], (id) => {
  if (id.startsWith(".")) return false;
  if (path.isAbsolute(id)) return false;

  return true;
});

const bundle = await rolldown(config);
await bundle.write(config.output);
await bundle.close();
await buildPortable(true);

// Each worker_thread bundles to a standalone CJS entry next to main.cjs, spawned
// by its host. They share one external policy: bundle relative/local sources,
// leave node built-ins and dependencies external.
async function bundleWorker(inputRelPath, outputName) {
  const config = createConfig(
    path.resolve(import.meta.dirname, inputRelPath),
    path.join(mainOutputDirectory, outputName),
    "cjs",
    [],
    (id) => {
      if (id.startsWith(".")) return false;
      if (path.isAbsolute(id)) return false;

      return true;
    },
  );
  const bundle = await rolldown(config);
  await bundle.write(config.output);
  await bundle.close();
}

// bsdiff patch worker (src/main/src/bsdiff/host.ts). hdiffz.wasm is copied
// alongside below so the worker reads it by a path relative to itself.
await bundleWorker("./src/bsdiff/worker.ts", "bsdiff-worker.cjs");

// hash worker (src/main/src/hash/host.ts). Uses node's crypto, so there is
// nothing extra to copy alongside it.
await bundleWorker("./src/hash/worker.ts", "hash-worker.cjs");

// hdiffz.wasm ships with the licences of the code it is built from
await Promise.all(
  ["hdiffz.wasm", "LICENSE-HDiffPatch.txt", "LICENSE-bzip2.txt"].map((fileName) =>
    fs.copyFile(
      path.join("src", "bsdiff", "hdiffpatch", fileName),
      path.join(mainOutputDirectory, fileName),
    ),
  ),
);

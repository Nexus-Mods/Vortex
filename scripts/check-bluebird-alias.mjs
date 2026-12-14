// Fails when a source file binds Bluebird to the name `Promise`.
//
// Inside such a file `Promise` silently means Bluebird, not the native
// Promise, and deleting the import quietly switches the file to native
// promises. Import Bluebird as `Bluebird` instead. oxlint can't express this
// (`no-restricted-imports` doesn't see the local name), and extensions have no
// gating lint, so this runs from the root `lint` and `build` scripts.
//
// Usage: node scripts/check-bluebird-alias.mjs

import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOTS = ["src", "extensions"];
const SKIP_DIRS = new Set(["node_modules", "dist", "build", "out", "lib", "coverage"]);
const EXTENSIONS = /\.(?:[cm]?[jt]s|[jt]sx)$/;

const PATTERNS = [
  // import Promise from / import type Promise from / import Promise, { x } from
  /\bimport\s+(?:type\s+)?Promise\b[^;]*?\bfrom\s*["']bluebird["']/g,
  // import * as Promise from / import type * as Promise from
  /\bimport\s+(?:type\s+)?\*\s*as\s+Promise\b\s*from\s*["']bluebird["']/g,
  // import { default as Promise } from
  /\bimport\s+(?:type\s+)?\{[^}]*\bdefault\s+as\s+Promise\b[^}]*\}\s*from\s*["']bluebird["']/g,
  // const Promise = require("bluebird") / import Promise = require("bluebird")
  /\b(?:const|let|var|import)\s+Promise\s*=\s*require\(\s*["']bluebird["']\s*\)/g,
];

/**
 * Returns the 1-based line of each place `text` binds Bluebird to `Promise`.
 * @param {string} text
 * @returns {number[]}
 */
export function findBluebirdPromiseAliases(text) {
  /** @type {Set<number>} */
  const lines = new Set();
  for (const pattern of PATTERNS) {
    for (const match of text.matchAll(pattern)) {
      lines.add(text.slice(0, match.index).split("\n").length);
    }
  }
  return [...lines].toSorted((a, b) => a - b);
}

/**
 * @param {string} dir
 * @yields {string} path of each source file under dir
 * @returns {Generator<string>}
 */
function* sourceFiles(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name) && !entry.name.startsWith(".")) {
        yield* sourceFiles(join(dir, entry.name));
      }
    } else if (EXTENSIONS.test(entry.name) && !entry.name.endsWith(".d.ts")) {
      yield join(dir, entry.name);
    }
  }
}

function main() {
  const repoRoot = fileURLToPath(new URL("..", import.meta.url));
  const found = [];
  for (const root of ROOTS) {
    for (const file of sourceFiles(join(repoRoot, root))) {
      for (const line of findBluebirdPromiseAliases(readFileSync(file, "utf8"))) {
        found.push(`${relative(repoRoot, file).split(sep).join("/")}:${line}`);
      }
    }
  }
  if (found.length > 0) {
    console.error(
      `Bluebird is bound to the name 'Promise'. Import it as 'Bluebird' instead:\n${found
        .map((f) => `  ${f}`)
        .join("\n")}`,
    );
    process.exit(1);
  }
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1]) {
  main();
}

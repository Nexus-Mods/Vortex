import { existsSync } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

import { GAME_ID } from "../scenarios/skyrimse-edge-cases.mjs";

/** Marks a folder as made by this tool, so the tool may delete it. */
export const MARKER = ".vortex-fake-skyrimse";

/** Whether this tool made the setup at `root`. */
export const isSetUp = (root) => existsSync(path.join(root, MARKER));

/** `date` for the start of a file name, so the files sort by when they were made. */
export const fileNameStampOf = (date) => date.toISOString().replaceAll(":", "-");

export const repoRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
/** The Electron app dev Vortex starts from. */
export const mainPath = path.join(repoRoot, "src", "main");

/** What a command runs with: its options, and where the setup and its Vortex are. */
export function contextFrom(options) {
  const flag = (name) => options.includes(`--${name}`);
  const option = (name, fallback) => {
    const index = options.indexOf(`--${name}`);
    return index >= 0 && options[index + 1] !== undefined ? options[index + 1] : fallback;
  };
  /** An option that takes one of `choices`; the first is its default. */
  const choice = (name, choices) => {
    const value = option(name, choices[0]);
    if (!choices.includes(value)) {
      throw new Error(`--${name} is one of ${choices.join(", ")}`);
    }
    return value;
  };

  // game and staging share the root, so hardlink deployment works
  const root = path.resolve(option("root", path.join(os.tmpdir(), "vortex-fake-skyrimse")));
  const gamePath = path.join(root, "game");
  const stagingPath = path.join(root, "staging");
  const userDataPath = path.join(root, "userData");
  const workPath = path.join(root, "work");
  return {
    flag,
    option,
    choice,
    root,
    port: Number(option("port", "9222")),
    gamePath,
    dataPath: path.join(gamePath, "Data"),
    stagingPath,
    userDataPath,
    appDataPath: path.join(root, "appData"),
    /** where this tool's Apply runs keep their journal */
    journalFile: path.join(workPath, "apply-journal.ndjson"),
    /** where this tool's Apply runs set files aside */
    keptFolder: path.join(workPath, "kept"),
    /** copies of the journals of this tool's Apply runs that ended */
    journalsFolder: path.join(workPath, "journals"),
    /** where Vortex keeps the fake game's Apply journal, which it settles at startup */
    gameJournalFile: path.join(userDataPath, GAME_ID, "apply", "journal.ndjson"),
    /** where Vortex's own Apply runs set the fake game's files aside */
    gameKeptFolder: path.join(path.dirname(stagingPath), "vortex-apply-kept", GAME_ID),
  };
}

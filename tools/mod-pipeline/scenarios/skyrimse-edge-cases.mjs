/**
 * The fake Skyrim SE: the files the game ships, the staged mods, the profiles and the settings
 * folders Vortex writes to. Each mod's id is its staging folder's name.
 *
 * What the mods cover:
 *   conflict-loser, conflict-winner   one path, different bytes, ordered by a rule
 *   override-first, override-second   one path, the later mod carries a file override for it
 *   twin-a, twin-b                    one path, identical bytes
 *   over-vanilla                      a file the game ships, so deploying backs it up
 *   tamper-target                     the files `tamper` changes
 *   deep-folders                      a five-level folder that empties when the mod goes
 *   case-upper, case-lower            paths differing only by case
 *   unicode-names                     a non-ASCII file name
 *   read-only                         a read-only staged file
 *   engine-injector                   mod type "dinput", deployed to the game root
 *   plugins                           an .esm, an .esp and an .esl
 *   other-only                        the only mod of the second profile, "Other"
 *   over-leftover                     the only mod of the third profile, "Taken backup": a path
 *                                     holding a file and an older .vortex_backup, which fails to deploy
 *   shared-from-root, shared-from-data  the mods of the fourth profile, "Shared by types": a
 *                                     "dinput" mod and a default-type mod deploying one path, the
 *                                     default-type mod sorted last
 */

import * as os from "node:os";
import * as path from "node:path";

import { archiveOf, LIGHT, MASTER, pluginHeader } from "../lib/gamebryo.mjs";
import { BACKUP_TAG } from "../lib/vortexNames.mjs";

export const GAME_ID = "skyrimse";
/** Game folder and staging share the setup's root, so Vortex deploys by hardlink. */
export const ACTIVATOR_ID = "hardlink_activator";

export const PROFILE_EDGE_CASES = "fake-edge-cases";
export const PROFILE_OTHER = "fake-other";
const PROFILE_TAKEN_BACKUP = "fake-taken-backup";
const PROFILE_SHARED_BY_TYPES = "fake-shared-by-types";

/** The profiles setup registers; the first is the one it activates and mods default to. */
export const PROFILES = [
  { id: PROFILE_EDGE_CASES, name: "Edge cases" },
  { id: PROFILE_OTHER, name: "Other" },
  { id: PROFILE_TAKEN_BACKUP, name: "Taken backup" },
  { id: PROFILE_SHARED_BY_TYPES, name: "Shared by types" },
];

/** The files the game ships, relative to the game folder. */
export const gameFiles = () => [
  { relPath: "SkyrimSE.exe", content: "MZ" },
  { relPath: path.join("Data", "Skyrim.esm"), content: pluginHeader(MASTER) },
  { relPath: path.join("Data", "Update.esm"), content: pluginHeader(MASTER) },
  // Vortex reads the game's fonts from this archive on every start
  {
    relPath: path.join("Data", "Skyrim - Interface.bsa"),
    content: archiveOf("interface", "placeholder.txt", "not a font"),
  },
  { relPath: path.join("Data", "interface", "vanilla.txt"), content: "the game's own file" },
  { relPath: path.join("Data", "leftover.txt"), content: "a file nobody deployed" },
  {
    relPath: path.join("Data", `leftover.txt${BACKUP_TAG}`),
    content: "an original backed up earlier",
  },
];

/**
 * The staged mods: files are relative to the mod's folder, content defaults to the file's own path;
 * a mod is enabled in `profile`, the first profile when it names none.
 */
export const modsOf = ({ dataPath }) => [
  { id: "conflict-loser", files: { "textures/shared.dds": null } },
  { id: "conflict-winner", after: "conflict-loser", files: { "textures/shared.dds": null } },
  { id: "override-first", files: { "meshes/rock.nif": null } },
  {
    id: "override-second",
    after: "override-first",
    fileOverrides: [path.join(dataPath, "meshes", "rock.nif")],
    files: { "meshes/rock.nif": null },
  },
  { id: "twin-a", files: { "scripts/twin.pex": "the same bytes" } },
  { id: "twin-b", after: "twin-a", files: { "scripts/twin.pex": "the same bytes" } },
  { id: "over-vanilla", files: { "interface/vanilla.txt": null } },
  { id: "over-leftover", profile: PROFILE_TAKEN_BACKUP, files: { "leftover.txt": null } },
  { id: "tamper-target", files: { "tamper/edited.txt": null, "tamper/deleted.txt": null } },
  { id: "deep-folders", files: { "deep/a/b/c/d/deep.txt": null } },
  { id: "case-upper", files: { "textures/CASE.DDS": null } },
  { id: "case-lower", after: "case-upper", files: { "textures/case.dds": null } },
  { id: "unicode-names", files: { "interface/Café – 日本語.txt": null } },
  { id: "read-only", readOnly: true, files: { "readonly/locked.txt": null } },
  { id: "engine-injector", type: "dinput", files: { "d3d11.dll": null } },
  {
    id: "plugins",
    files: {
      "FakeMaster.esm": pluginHeader(MASTER),
      "FakePlugin.esp": pluginHeader(0),
      "FakeLight.esl": pluginHeader(LIGHT),
    },
  },
  { id: "other-only", profile: PROFILE_OTHER, files: { "other/only.txt": null } },
  {
    id: "shared-from-root",
    profile: PROFILE_SHARED_BY_TYPES,
    type: "dinput",
    files: { "Data/shared-by-types.txt": null },
  },
  {
    id: "shared-from-data",
    profile: PROFILE_SHARED_BY_TYPES,
    after: "shared-from-root",
    files: { "shared-by-types.txt": null },
  },
];

/**
 * The store the game is registered from. An Epic install records no ids, so no store library is
 * looked up; it also decides the settings folders below.
 */
export const STORE = "epic";
/**
 * Skyrim's ini files and plugin lists live outside the setup: for an Epic install Vortex uses this
 * folder name under Documents/My Games (ini files) and local app data (plugins.txt, loadorder.txt).
 */
const EPIC_FOLDER_NAME = "Skyrim Special Edition EPIC";
/** Where Vortex keeps an Epic Skyrim SE's ini files. */
export const iniFolder = path.join(os.homedir(), "Documents", "My Games", EPIC_FOLDER_NAME);
/** Where Vortex keeps an Epic Skyrim SE's plugin lists. */
const pluginListFolder = path.join(
  process.env.LOCALAPPDATA ?? path.join(os.homedir(), "AppData", "Local"),
  EPIC_FOLDER_NAME,
);
export const settingsFolders = [iniFolder, pluginListFolder];
/** The ini files Vortex expects in `iniFolder`. */
export const INI_FILE_NAMES = ["Skyrim.ini", "SkyrimPrefs.ini"];

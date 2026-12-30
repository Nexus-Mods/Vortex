import { constants } from "node:fs";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import * as path from "node:path";

import { getErrorCode } from "@vortex/shared";

import { log } from "../../../logging";
import getVortexPath from "../../../util/getVortexPath";
import type { IProfile } from "../../profile_management/types/IProfile";
import { profilePath } from "../../profile_management/util/manage";
import { listPaths } from "./metadataLists";

// what the owner file says while the active userlist holds the game's global rules
const GLOBAL_OWNER = "global";
const PROFILE_OWNER_PREFIX = "profile:";

/**
 * Where a game's LOOT userlist, its global backup and its per-profile copies live, and the owner
 * file that says whose rules the active userlist holds.
 */
export function userlistPaths(gameId: string) {
  const active = listPaths(getVortexPath("userData"), gameId).userlist;
  return {
    active,
    globalBackup: `${active}.global`,
    owner: `${active}.owner`,
    profileFile: (profile: Pick<IProfile, "gameId" | "id">) =>
      path.join(profilePath(profile), "userlist.yaml"),
  };
}

/** Copies a file; a missing source is nothing to copy. */
export async function copyIgnoringMissing(src: string, dest: string): Promise<void> {
  try {
    await copyFile(src, dest);
  } catch (err) {
    if (getErrorCode(err) !== "ENOENT") {
      throw err;
    }
  }
}

async function readIfExists(file: string): Promise<Buffer | undefined> {
  try {
    return await readFile(file);
  } catch (err) {
    if (getErrorCode(err) !== "ENOENT") {
      throw err;
    }
    return undefined;
  }
}

/**
 * Saves the active userlist over its global backup or a profile's copy, keeping the rules it
 * replaces next to it as ".bak" unless there is one already. For a game without an owner file: up
 * to 2.12 a game switch could leave another game's rules in the active file (LAZ-1718), and then
 * the copy replaced here is the last good one.
 */
export async function saveUserlistCopy(active: string, copy: string): Promise<void> {
  const [rules, replaced] = await Promise.all([readIfExists(active), readIfExists(copy)]);
  if (rules === undefined) {
    return;
  }
  if (replaced !== undefined && !replaced.equals(rules)) {
    try {
      await copyFile(copy, `${copy}.bak`, constants.COPYFILE_EXCL);
      log("info", "kept the LOOT userlist being replaced", { path: `${copy}.bak` });
    } catch (err) {
      if (getErrorCode(err) !== "EEXIST") {
        throw err;
      }
    }
  }
  await copyFile(active, copy);
}

/** The id of the profile the active userlist belongs to, "global", or undefined if not recorded. */
async function readOwner(file: string): Promise<string | undefined> {
  const owner = (await readIfExists(file))?.toString().trim();
  if (owner === GLOBAL_OWNER || owner?.startsWith(PROFILE_OWNER_PREFIX)) {
    return owner;
  }
  return undefined;
}

function ownerFor(profile: IProfile | undefined): string {
  return profile?.features?.local_loot_rules === true
    ? `${PROFILE_OWNER_PREFIX}${profile.id}`
    : GLOBAL_OWNER;
}

/** Saves the active userlist to whoever it belongs to. */
async function saveActive(gameId: string, leaving: IProfile | undefined): Promise<void> {
  const paths = userlistPaths(gameId);
  const recorded = await readOwner(paths.owner);
  const owner = recorded ?? ownerFor(leaving);
  // an owner file means this game was swapped by a version that doesn't mix up games
  const save = recorded === undefined ? saveUserlistCopy : copyIgnoringMissing;

  if (owner === GLOBAL_OWNER) {
    await save(paths.active, paths.globalBackup);
    return;
  }

  const ownerProfile = { gameId, id: owner.slice(PROFILE_OWNER_PREFIX.length) };
  if (ownerProfile.id === leaving?.id) {
    if (leaving.pendingRemove === true) {
      return;
    }
    await mkdir(profilePath(ownerProfile), { recursive: true });
  }
  // the owner is another profile after an interrupted switch; if it was deleted since, its folder
  // is gone and there is nothing to save to
  await save(paths.active, paths.profileFile(ownerProfile));
}

/** Makes the active userlist the entering profile's own rules, or the global ones. */
async function loadActive(gameId: string, entering: IProfile | undefined): Promise<void> {
  const paths = userlistPaths(gameId);
  if (entering === undefined || ownerFor(entering) === GLOBAL_OWNER) {
    await copyIgnoringMissing(paths.globalBackup, paths.active);
    return;
  }
  try {
    // the profile has a saved copy: restore it
    await copyFile(paths.profileFile(entering), paths.active);
  } catch (err) {
    if (getErrorCode(err) !== "ENOENT") {
      throw err;
    }
    // first time: seed the profile dir from the current file
    await mkdir(profilePath(entering), { recursive: true });
    await copyIgnoringMissing(paths.active, paths.profileFile(entering));
  }
}

/** Swaps one game's active userlist; both profiles, where given, belong to that game. */
async function swapWithinGame(
  gameId: string,
  leaving: IProfile | undefined,
  entering: IProfile | undefined,
): Promise<void> {
  const paths = userlistPaths(gameId);
  const next = ownerFor(entering);
  if (((await readOwner(paths.owner)) ?? ownerFor(leaving)) === next) {
    return;
  }
  await saveActive(gameId, leaving);
  await loadActive(gameId, entering);
  await mkdir(path.dirname(paths.owner), { recursive: true });
  await writeFile(paths.owner, next);
}

/**
 * Swaps the active userlist.yaml between profiles that keep their own LOOT rules
 * (the local_loot_rules profile feature). Called after the persistors are disabled so no stale
 * write lands on the swapped file. Leaving a local-rules profile saves its rules to its profile
 * folder; entering one restores its saved rules, or seeds them from the active file the first
 * time; the global rules are backed up on the way in and restored on the way out. What gets saved
 * where follows the owner file, not the profiles, so a switch that failed or was interrupted
 * after the swap can't save one set of rules over another. Between two games, each game only ever
 * sees its own profile leave or enter, and an error in one doesn't stop the other.
 */
export async function swapUserlistForProfile(
  oldProfile: IProfile | undefined,
  newProfile: IProfile | undefined,
): Promise<void> {
  if (
    oldProfile !== undefined &&
    newProfile !== undefined &&
    oldProfile.gameId !== newProfile.gameId
  ) {
    const results = await Promise.allSettled([
      swapWithinGame(oldProfile.gameId, oldProfile, undefined),
      swapWithinGame(newProfile.gameId, undefined, newProfile),
    ]);
    const failed = results.find((result) => result.status === "rejected");
    if (failed !== undefined) {
      throw failed.reason;
    }
    return;
  }

  const gameId = oldProfile?.gameId ?? newProfile?.gameId;
  if (gameId !== undefined) {
    await swapWithinGame(gameId, oldProfile, newProfile);
  }
}

/**
 * Gives a profile that just became active its rules back if the active userlist holds someone
 * else's, as it does when Vortex closed in the middle of a switch. Without an owner file there is
 * no telling, so the file stays as it is.
 */
export async function restoreUserlistForProfile(profile: IProfile): Promise<void> {
  if ((await readOwner(userlistPaths(profile.gameId).owner)) !== undefined) {
    await swapWithinGame(profile.gameId, undefined, profile);
  }
}

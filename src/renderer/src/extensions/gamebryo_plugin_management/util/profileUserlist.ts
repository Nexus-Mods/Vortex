import { constants } from "node:fs";
import { copyFile, mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import * as path from "node:path";

import { getErrorCode, getErrorMessageOrDefault, VortexGameId } from "@vortex/shared";

import { log } from "../../../logging";
import getVortexPath from "../../../util/getVortexPath";
import type { IProfile } from "../../profile_management/types/IProfile";
import { profilePath } from "../../profile_management/util/manage";
import { listPaths } from "./metadataLists";

// what the owner file says while the active userlist holds the game's global rules
const GLOBAL_OWNER = "global";
const PROFILE_OWNER_PREFIX = "profile:";
// what it says in the middle of a swap: the active userlist is saved and about to be replaced, so
// what it holds must not be saved to anyone. It stays if the swap fails, and the user can edit the
// userlist after that
const NO_OWNER = "none";

// the owner files a completed swap has written since Vortex started. Any other can be out of date,
// as 2.12 moves the userlists without updating it
const writtenOwnerFiles = new Set<string>();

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
 * Keeps a copy of a userlist next to it as ".bak", or ".bak.1" and so on when that already holds
 * other rules.
 */
async function keepUserlist(file: string, rules: Buffer): Promise<void> {
  for (let count = 0; ; ++count) {
    const kept = count === 0 ? `${file}.bak` : `${file}.bak.${count}`;
    const existing = await readIfExists(kept);
    if (existing?.equals(rules)) {
      return;
    }
    if (existing === undefined) {
      await copyFile(file, kept, constants.COPYFILE_EXCL);
      log("info", "kept the LOOT userlist being replaced", { path: kept });
      return;
    }
  }
}

/**
 * Saves the active userlist over its global backup or a profile's copy, and keeps the rules it
 * replaces. For when the active file may not hold the rules it should, so the copy replaced here
 * can be the last good one: up to 2.12 a game switch could leave another game's rules in it
 * (LAZ-1718), and 2.12 doesn't update an owner file.
 */
export async function saveUserlistCopy(active: string, copy: string): Promise<void> {
  const [rules, replaced] = await Promise.all([readIfExists(active), readIfExists(copy)]);
  if (rules === undefined) {
    return;
  }
  if (replaced !== undefined && !replaced.equals(rules)) {
    await keepUserlist(copy, replaced);
  }
  await copyIgnoringMissing(active, copy);
}

/** What the owner file says: "global", "profile:<id>" or "none"; undefined if not recorded. */
async function readOwner(file: string): Promise<string | undefined> {
  const owner = (await readIfExists(file))?.toString().trim();
  if (owner === GLOBAL_OWNER || owner === NO_OWNER || owner?.startsWith(PROFILE_OWNER_PREFIX)) {
    return owner;
  }
  return undefined;
}

/** Replaces the owner file in one step, so that it is never left empty. */
async function writeOwner(file: string, owner: string): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(`${file}.tmp`, owner);
  await rename(`${file}.tmp`, file);
}

function ownerFor(profile: IProfile | undefined): string {
  return profile?.features?.local_loot_rules === true
    ? `${PROFILE_OWNER_PREFIX}${profile.id}`
    : GLOBAL_OWNER;
}

/**
 * Saves the active userlist to its owner. Unless the owner is certain, the copy it replaces is
 * kept.
 */
async function saveActive(
  gameId: VortexGameId,
  owner: string,
  certain: boolean,
  leaving: IProfile | undefined,
): Promise<void> {
  const paths = userlistPaths(gameId);
  const save = certain ? copyIgnoringMissing : saveUserlistCopy;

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

/**
 * Keeps a copy of the active userlist unless the global backup or a profile's copy has the same
 * rules. The copy of a profile that is being removed doesn't count, as it goes with the profile.
 */
async function keepUnsaved(gameId: VortexGameId, leaving: IProfile | undefined): Promise<void> {
  const paths = userlistPaths(gameId);
  const rules = await readIfExists(paths.active);
  if (rules === undefined) {
    return;
  }
  const removedId = leaving?.pendingRemove === true ? leaving.id : undefined;
  // without a profiles folder there are no copies to compare with
  const profileIds = await readdir(path.join(path.dirname(paths.active), "profiles")).catch(
    (): string[] => [],
  );
  const copies = [
    paths.globalBackup,
    ...profileIds.filter((id) => id !== removedId).map((id) => paths.profileFile({ gameId, id })),
  ];
  // a copy that can't be read doesn't count either
  const saved = await Promise.all(copies.map((copy) => readFile(copy).catch(() => undefined)));
  if (!saved.some((copy) => copy?.equals(rules) === true)) {
    await keepUserlist(paths.active, rules);
  }
}

/**
 * Makes the active userlist the global rules. Without a backup of them there are none, but unless
 * the owner of the active rules is certain, those can be the only copy of the global ones and are
 * kept.
 */
async function loadGlobal(gameId: VortexGameId, certain: boolean): Promise<void> {
  const paths = userlistPaths(gameId);
  try {
    await copyFile(paths.globalBackup, paths.active);
  } catch (err) {
    if (getErrorCode(err) !== "ENOENT") {
      throw err;
    }
    const rules = certain ? undefined : await readIfExists(paths.active);
    if (rules !== undefined) {
      await keepUserlist(paths.active, rules);
    }
    await rm(paths.active, { force: true });
  }
}

/** Makes the active userlist the entering profile's own rules, or the global ones. */
async function loadActive(
  gameId: VortexGameId,
  certain: boolean,
  entering: IProfile | undefined,
): Promise<void> {
  if (entering === undefined || ownerFor(entering) === GLOBAL_OWNER) {
    await loadGlobal(gameId, certain);
    return;
  }
  const paths = userlistPaths(gameId);
  try {
    // the profile has a saved copy: restore it
    await copyFile(paths.profileFile(entering), paths.active);
  } catch (err) {
    if (getErrorCode(err) !== "ENOENT") {
      throw err;
    }
    // first time: seed the profile from the global rules
    await loadGlobal(gameId, certain);
    await mkdir(profilePath(entering), { recursive: true });
    await copyIgnoringMissing(paths.active, paths.profileFile(entering));
  }
}

/** Swaps one game's active userlist; both profiles, where given, belong to that game. */
async function swapWithinGame(
  gameId: VortexGameId,
  leaving: IProfile | undefined,
  entering: IProfile | undefined,
): Promise<void> {
  const ownerFile = userlistPaths(gameId).owner;
  const recorded = await readOwner(ownerFile);
  const owner = recorded ?? ownerFor(leaving);
  const next = ownerFor(entering);
  if (owner === next) {
    return;
  }
  if (recorded === undefined) {
    // if the save fails, this is all that tells the next swap whose rules these are
    await writeOwner(ownerFile, owner);
  }
  const certain = writtenOwnerFiles.has(ownerFile);
  if (owner !== NO_OWNER) {
    await saveActive(gameId, owner, certain, leaving);
  }
  if (owner === NO_OWNER || !certain) {
    await keepUnsaved(gameId, leaving);
  }
  if (owner !== NO_OWNER) {
    // from here until the next owner is recorded, a swap that stops half way is only loaded again
    await writeOwner(ownerFile, NO_OWNER);
  }
  await loadActive(gameId, certain, entering);
  await writeOwner(ownerFile, next);
  writtenOwnerFiles.add(ownerFile);
}

/**
 * Swaps the active userlist.yaml between profiles that keep their own LOOT rules
 * (the local_loot_rules profile feature). Called after the persistors are disabled so no stale
 * write lands on the swapped file. Leaving a local-rules profile saves its rules to its profile
 * folder; entering one restores its saved rules, or seeds them from the global ones the first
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
    // only one error can be thrown, so each is logged with its game
    const swapLogged = async (
      gameId: VortexGameId,
      leaving: IProfile | undefined,
      entering: IProfile | undefined,
    ) => {
      try {
        await swapWithinGame(gameId, leaving, entering);
      } catch (err) {
        log("error", "failed to swap a game's LOOT userlist", {
          gameId,
          error: getErrorMessageOrDefault(err),
        });
        throw err;
      }
    };
    const results = await Promise.allSettled([
      swapLogged(VortexGameId(oldProfile.gameId), oldProfile, undefined),
      swapLogged(VortexGameId(newProfile.gameId), undefined, newProfile),
    ]);
    const failed = results.find((result) => result.status === "rejected");
    if (failed !== undefined) {
      throw failed.reason;
    }
    return;
  }

  const gameId = oldProfile?.gameId ?? newProfile?.gameId;
  if (gameId !== undefined) {
    await swapWithinGame(VortexGameId(gameId), oldProfile, newProfile);
  }
}

/**
 * Gives a profile that just became active its rules back if the active userlist holds someone
 * else's, as it does when Vortex closed in the middle of a switch. Without an owner file there is
 * no telling, so the file stays as it is.
 */
export async function restoreUserlistForProfile(profile: IProfile): Promise<void> {
  if ((await readOwner(userlistPaths(profile.gameId).owner)) !== undefined) {
    await swapWithinGame(VortexGameId(profile.gameId), undefined, profile);
  }
}

import { createHash } from "crypto";

import type { IState } from "../../types/IState";
import type { IDeployedFile } from "../mod_management/types/IDeploymentMethod";
import type { IMod } from "../mod_management/types/IMod";
import type { IProfile } from "../profile_management/types/IProfile";

export type Checkpoint = {
  profileId: string;
  profileName: string;
  enabled: string[];
  fingerprint: string;
  manifest: string;
  fileCount: number;
  purged: boolean;
};

function fingerprint(enabled: string[], mods: Record<string, IMod>) {
  const hash = createHash("sha256");
  for (const id of enabled) {
    const mod = mods[id];
    if (mod?.state !== "installed") return undefined;
    hash.update(JSON.stringify([id, mod.installationPath, mod.type, mod.archiveId,
      mod.attributes?.version, mod.attributes?.installTime, mod.rules, mod.fileOverrides]));
  }
  return hash.digest("hex");
}

export function checkpoint(profile: IProfile, mods: Record<string, IMod>,
  deployment: Record<string, IDeployedFile[]>, purged = false): Checkpoint | undefined {
  const enabled = Object.keys(profile.modState ?? {}).filter(id =>
    profile.modState[id]?.enabled && mods[id]?.state === "installed").sort();
  const identity = fingerprint(enabled, mods);
  if (!identity) return undefined;
  const hash = createHash("sha256");
  let fileCount = 0;
  for (const type of Object.keys(deployment).sort()) {
    const lines = deployment[type].map(file =>
      JSON.stringify([type, file.relPath, file.source, file.target, file.merged])).sort();
    fileCount += lines.length;
    for (const line of lines) hash.update(line);
  }
  return { profileId: profile.id, profileName: profile.name, enabled, fingerprint: identity,
    manifest: hash.digest("hex"), fileCount, purged };
}

export function canRestoreDeployment(state: IState, target: Checkpoint, applied: Checkpoint) {
  if (!target || !applied || target.profileId !== applied.profileId ||
      state.settings.profiles.activeProfileId !== target.profileId) return false;
  const profile = state.persistent.profiles[target.profileId];
  if (!profile || state.persistent.deployment.needToDeploy[profile.gameId] && !applied.purged) return false;
  const mods = state.persistent.mods[profile.gameId] ?? {};
  const current = checkpoint(profile, mods, {});
  return !!current && current.fingerprint === applied.fingerprint &&
    fingerprint(target.enabled, mods) === target.fingerprint &&
    !!state.persistent.deployment.purged?.[profile.gameId] === applied.purged;
}


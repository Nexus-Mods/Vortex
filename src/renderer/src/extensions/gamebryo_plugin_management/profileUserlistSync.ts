import { getErrorMessageOrDefault } from "@vortex/shared";

import { log } from "../../logging";
import type { IExtensionApi } from "../../types/IExtensionContext";
import type { IProfile } from "../profile_management/types/IProfile";
import type { IFilePersistor } from "./pluginSync";
import { gameSupported } from "./util/gameSupport";
import { restoreUserlistForProfile, swapUserlistForProfile } from "./util/profileUserlist";

const hasLocalRules = (profile: IProfile | undefined): boolean =>
  profile?.features?.local_loot_rules === true;

type Profiles = Record<string, IProfile | undefined>;

export interface IProfileUserlistSync {
  /** Disables the userlist persistor and swaps the userlist files for a profile switch. */
  swap: (oldProfile: IProfile | undefined, newProfile: IProfile | undefined) => Promise<void>;
  /** Makes sure a profile that just became active has its own rules in place. Never rejects. */
  activated: (profile: IProfile) => Promise<void>;
  /**
   * Swaps the userlist when the active profile's local_loot_rules feature was turned on or off,
   * and loads the result. A failed swap is tried once more, then reported. Never rejects.
   */
  profilesChanged: (previous: Profiles, current: Profiles) => Promise<void>;
}

/**
 * Keeps the active userlist.yaml in step with the active profile. Everything that moves userlist
 * files runs one at a time, so toggling the feature right before a switch can't mix the two up.
 */
export function makeProfileUserlistSync(
  api: IExtensionApi,
  persistor: IFilePersistor,
): IProfileUserlistSync {
  let queue: Promise<void> = Promise.resolve();
  const enqueue = (work: () => Promise<void>): Promise<void> => {
    const result = queue.then(work);
    queue = result.catch(() => undefined);
    return result;
  };

  const swap: IProfileUserlistSync["swap"] = (oldProfile, newProfile) =>
    enqueue(async () => {
      await persistor.disable();
      await swapUserlistForProfile(oldProfile, newProfile);
    });

  const activated: IProfileUserlistSync["activated"] = (profile) =>
    enqueue(() => restoreUserlistForProfile(profile)).catch((err) => {
      log("warn", "failed to restore the profile's userlist", getErrorMessageOrDefault(err));
    });

  const profilesChanged: IProfileUserlistSync["profilesChanged"] = async (previous, current) => {
    const { activeProfileId } = api.getState().settings.profiles;
    if (activeProfileId === undefined) {
      return;
    }
    const before = previous[activeProfileId];
    const profile = current[activeProfileId];
    if (
      profile === undefined ||
      hasLocalRules(before) === hasLocalRules(profile) ||
      !gameSupported(profile.gameId)
    ) {
      return;
    }

    try {
      await enqueue(async () => {
        await persistor.disable();
        try {
          await swapUserlistForProfile(before, profile).catch((err) => {
            // no activation follows a toggle to complete the swap, so try again right here
            log("warn", "retrying to swap the userlist", getErrorMessageOrDefault(err));
            return swapUserlistForProfile(before, profile);
          });
        } finally {
          // during a switch the persistor stays disabled, and gets loaded once the switch is done
          const { profiles } = api.getState().settings;
          if (
            profiles.activeProfileId === activeProfileId &&
            profiles.nextProfileId === activeProfileId
          ) {
            await persistor.loadFiles(profile.gameId);
          }
        }
      });
    } catch (err) {
      api.showErrorNotification("Failed to change LOOT rules", err);
    }
  };

  return { swap, activated, profilesChanged };
}

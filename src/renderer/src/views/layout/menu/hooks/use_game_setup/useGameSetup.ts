import { useEffect, useState } from "react";
import { useSelector } from "react-redux";

import type { IExtensionApi } from "@/types/api";
import { activeGameId, activeProfileId } from "@/util/selectors";

/**
 * Whether the active game is still being set up. Its profile is active a moment before that's
 * done, and is dropped again if it fails, so the game shouldn't be launched yet.
 *
 * It only knows about a setup that starts while it's mounted, so mount it where a game switch
 * doesn't unmount it.
 */
export const useGameSetup = (api: IExtensionApi): boolean => {
  const activeGame = useSelector(activeGameId);
  const activeId = useSelector(activeProfileId);

  // The profile whose setup is awaited. Changing to another profile of the same game stops the
  // wait, as the setup then doesn't report that it's done.
  const [settingUpId, setSettingUpId] = useState<string | undefined>(undefined);
  const [lastActiveGame, setLastActiveGame] = useState(activeGame);
  if (activeGame !== lastActiveGame) {
    // Set while rendering, so there's no render where the game looks ready before its setup.
    setLastActiveGame(activeGame);
    setSettingUpId(activeId);
  } else if (settingUpId !== undefined && settingUpId !== activeId) {
    setSettingUpId(undefined);
  }

  useEffect(() => {
    // Only sent for the game that's active.
    const onActivated = () => setSettingUpId(undefined);

    api.events.on("gamemode-activated", onActivated);
    return () => {
      api.events.removeListener("gamemode-activated", onActivated);
    };
  }, [api]);

  return settingUpId !== undefined;
};

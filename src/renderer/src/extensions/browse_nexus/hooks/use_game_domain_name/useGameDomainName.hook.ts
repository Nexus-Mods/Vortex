import { NexusGameDomain } from "@vortex/shared";
import { useSelector } from "react-redux";

import { getGame } from "@/extensions/gamemode_management/util/getGame";
import { nexusGameId } from "@/extensions/nexus_integration/util/convertGameId";
import type { IState } from "@/types/IState";
import { activeGameId } from "@/util/selectors";

/** The active game's Nexus Mods domain, as a selector; none outside a game. */
export const activeGameDomain = (state: IState): NexusGameDomain | undefined => {
  const gameId = activeGameId(state);

  if (!gameId) {
    return undefined;
  }

  return NexusGameDomain(nexusGameId(getGame(gameId), gameId));
};

/** The active game's Nexus Mods domain, for its website pages and API calls; none outside one. */
export const useGameDomainName = (): NexusGameDomain | undefined => useSelector(activeGameDomain);

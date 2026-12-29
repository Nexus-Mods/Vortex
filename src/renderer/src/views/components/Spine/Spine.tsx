import { VortexGameId } from "@vortex/shared";
import React, { type FC, useCallback, useMemo, useState } from "react";
import { useSelector } from "react-redux";

import type { IContextMenuPosition } from "@/ui/components/context_menu/ContextMenu";
import { TooltipDelayGroup } from "@/ui/components/tooltip/TooltipDelayGroup";
import { joinClasses } from "@/ui/utils/joinClasses";
import { useScrollFade } from "@/ui/utils/scroll_fade/useScrollFade.hook";

import {
  discovered as discoveredGamesSelector,
  knownGames as knownGamesSelector,
  profiles as profilesSelector,
} from "../../../util/selectors";
import { DownloadButton } from "./download_button/DownloadButton";
import { GameContextMenu } from "./game_context_menu/GameContextMenu";
import { useSpineGameOrder } from "./game_order/useSpineGameOrder.hook";
import { Notifications } from "./notifications/Notifications";
import { usePlayGame } from "./play_game/usePlayGame.hook";
import { SpineGameList } from "./spine_game_list/SpineGameList";
import { SpineButton } from "./SpineButton";
import { useSpineContext } from "./SpineContext";

export const Spine: FC<React.PropsWithChildren<unknown>> = () => {
  const { selection, selectHome, selectGame, selectGlobalPage } = useSpineContext();
  const { playGame, isPlayDisabled, cancelPlay } = usePlayGame();

  // The game whose context menu is open, and where.
  const [contextMenu, setContextMenu] = useState<
    { gameId: VortexGameId; position: IContextMenuPosition } | undefined
  >(undefined);

  const { ref: scrollRef, isScrolledDown } = useScrollFade<HTMLDivElement>();

  const knownGames = useSelector(knownGamesSelector);
  const discoveredGames = useSelector(discoveredGamesSelector);
  const allProfiles = useSelector(profilesSelector);

  const handleGlobalPageClick = useCallback(
    (pageId: string) => {
      selectGlobalPage(pageId);
    },
    [selectGlobalPage],
  );

  const profileGameIds = useMemo(() => {
    const set = new Set<VortexGameId>();
    for (const profile of Object.values(allProfiles)) {
      if (profile.gameId) {
        set.add(VortexGameId(profile.gameId));
      }
    }
    return set;
  }, [allProfiles]);

  // Filter to only managed games (have a profile and are discovered)
  const managedGames = useMemo(
    () =>
      knownGames
        .map((game) => ({ gameId: VortexGameId(game.id), game }))
        .filter(({ gameId }) => {
          const discovery = discoveredGames[gameId];
          return (
            profileGameIds.has(gameId) &&
            discovery?.path !== undefined &&
            discovery?.hidden !== true
          );
        }),
    [knownGames, discoveredGames, profileGameIds],
  );

  const { games: orderedGames, moveGame } = useSpineGameOrder(managedGames, profileGameIds);

  const contextGame = managedGames.find(({ gameId }) => gameId === contextMenu?.gameId);

  return (
    <TooltipDelayGroup
      as="div"
      className="box-content flex w-18 shrink-0 flex-col items-center justify-between border-r border-stroke-weak py-3"
      data-testid="spine"
    >
      <SpineButton
        icon={{ name: "home", filled: selection.type === "home" }}
        isActive={selection.type === "home"}
        title="Home"
        onClick={selectHome}
      />

      <div className="relative mt-1 mb-3 flex min-h-0 w-full grow">
        <div
          className={joinClasses(["min-h-0 w-full overflow-y-auto pt-2 pl-3 scroll-fade"], {
            "scroll-fade-top": isScrolledDown,
          })}
          ref={scrollRef}
        >
          <SpineGameList
            activeGameId={selection.type === "game" ? selection.gameId : undefined}
            discovered={discoveredGames}
            games={orderedGames}
            onMove={moveGame}
            onContextMenu={(gameId, position) => setContextMenu({ gameId, position })}
            onSelect={(gameId) => {
              cancelPlay();
              selectGame(gameId);
            }}
          >
            <SpineButton
              border="hidden"
              icon="add"
              title="Games"
              onClick={() => handleGlobalPageClick("Games")}
            />
          </SpineGameList>
        </div>
      </div>

      <div className="flex flex-col items-center gap-y-3">
        <Notifications />

        <DownloadButton />
      </div>

      {contextMenu !== undefined && contextGame !== undefined && (
        <GameContextMenu
          discovery={discoveredGames[contextGame.gameId]}
          game={contextGame.game}
          isPlayDisabled={isPlayDisabled(contextMenu.gameId)}
          position={contextMenu.position}
          onClose={() => setContextMenu(undefined)}
          onPlay={() => playGame(contextMenu.gameId)}
        />
      )}
    </TooltipDelayGroup>
  );
};

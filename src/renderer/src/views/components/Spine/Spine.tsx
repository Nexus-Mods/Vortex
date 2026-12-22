import { VortexGameId } from "@vortex/shared";
import React, { type FC, useCallback, useMemo, useState } from "react";
import { useSelector } from "react-redux";

import {
  contextMenuPosition,
  type IContextMenuPosition,
} from "@/ui/components/context_menu/ContextMenu";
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
import { GameButton } from "./GameButton";
import { Notifications } from "./notifications/Notifications";
import { usePlayGame } from "./play_game/usePlayGame.hook";
import { SpineButton } from "./SpineButton";
import { useSpineContext } from "./SpineContext";
import { formatGameDisplayName, getGameImageUrls } from "./utils";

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
    const set = new Set<string>();
    for (const profile of Object.values(allProfiles)) {
      set.add(profile.gameId);
    }
    return set;
  }, [allProfiles]);

  // Filter to only managed games (have a profile and are discovered)
  const managedGames = useMemo(() => {
    return knownGames.filter((game) => {
      const discovery = discoveredGames[game.id];
      return (
        profileGameIds.has(game.id) && discovery?.path !== undefined && discovery?.hidden !== true
      );
    });
  }, [knownGames, discoveredGames, profileGameIds]);

  const contextGame = managedGames.find((game) => game.id === contextMenu?.gameId);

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

      <div className="relative mt-2 mb-3 flex min-h-0 w-full grow">
        <div
          className={joinClasses(["min-h-0 w-full overflow-y-auto pt-1 pl-3 scroll-fade"], {
            "scroll-fade-top": isScrolledDown,
          })}
          ref={scrollRef}
        >
          <div className="flex flex-col gap-y-3 pb-6">
            {managedGames.map((game) => {
              const { cacheKey, sources, preferred } = getGameImageUrls(
                game,
                discoveredGames[game.id],
              );
              return (
                <GameButton
                  cacheKey={cacheKey}
                  isActive={selection.type === "game" && selection.gameId === game.id}
                  key={game.id}
                  preferred={preferred}
                  sources={sources}
                  store={discoveredGames[game.id]?.store}
                  title={formatGameDisplayName(game.name)}
                  onClick={() => {
                    cancelPlay();
                    selectGame(VortexGameId(game.id));
                  }}
                  onContextMenu={(event) => {
                    event.preventDefault();
                    setContextMenu({
                      gameId: VortexGameId(game.id),
                      position: contextMenuPosition(event),
                    });
                  }}
                />
              );
            })}

            <SpineButton
              border="hidden"
              icon="add"
              title="Games"
              onClick={() => handleGlobalPageClick("Games")}
            />
          </div>
        </div>
      </div>

      <div className="flex flex-col items-center gap-y-3">
        <Notifications />

        <DownloadButton />
      </div>

      {contextMenu !== undefined && contextGame !== undefined && (
        <GameContextMenu
          discovery={discoveredGames[contextGame.id]}
          game={contextGame}
          isPlayDisabled={isPlayDisabled(contextMenu.gameId)}
          position={contextMenu.position}
          onClose={() => setContextMenu(undefined)}
          onPlay={() => playGame(contextMenu.gameId)}
        />
      )}
    </TooltipDelayGroup>
  );
};

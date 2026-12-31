import * as path from "path";

import { VortexGameId } from "@vortex/shared";
import React, { type FC, useMemo } from "react";
import { useTranslation } from "react-i18next";

import { useMainContext } from "@/contexts";
import type { IDiscoveryResult } from "@/extensions/gamemode_management/types/IDiscoveryResult";
import type { IGameStored } from "@/extensions/gamemode_management/types/IGameStored";
import { gameFolder, modFolder } from "@/extensions/gamemode_management/util/gameFolders";
import { ContextMenu, type IContextMenuPosition } from "@/ui/components/context_menu/ContextMenu";
import { PopoverMenu } from "@/ui/components/popover/popover_menu/PopoverMenu";
import type { IMenuAction } from "@/ui/components/popover/popover_menu/PopoverMenu.types";

import { formatGameDisplayName, getNexusGameDomain } from "../utils";

interface IGameContextMenuProps {
  /** The game it was opened on, which needn't be the active one. */
  game: IGameStored;
  /** Where the game was found. */
  discovery: IDiscoveryResult | undefined;
  /** Where it's open. */
  position: IContextMenuPosition;
  /** Whether the game can't be played just now. */
  isPlayDisabled: boolean;
  /** Plays the game. */
  onPlay: () => void;
  /** Closes it. */
  onClose: () => void;
}

/** What a right-click on a game in the spine offers. */
export const GameContextMenu: FC<IGameContextMenuProps> = ({
  game,
  discovery,
  position,
  isPlayDisabled,
  onPlay,
  onClose,
}) => {
  const { t } = useTranslation("gamemode_management");
  const { api } = useMainContext();
  const vortexGameId = VortexGameId(game.id);
  const gameDomain = getNexusGameDomain(game);

  const folders = useMemo(() => {
    const install = gameFolder(discovery);
    const mods = modFolder(vortexGameId, discovery);
    // Some games take mods in their own folder, where a second row would open the same place.
    const isSame =
      install !== undefined && mods !== undefined && path.relative(install, mods) === "";
    return { install, mods: isSame ? undefined : mods };
  }, [vortexGameId, discovery]);

  const goTo: IMenuAction[] = [];
  const { install, mods } = folders;
  if (install !== undefined) {
    goTo.push({
      label: t("gameContextMenu::openGameFolder"),
      testId: "game-context-menu-game-folder",
      icon: "folder_open",
      onClick: () => window.api.shell.openFile(install),
    });
  }
  if (mods !== undefined) {
    goTo.push({
      label: t("gameContextMenu::openModsFolder"),
      testId: "game-context-menu-mods-folder",
      icon: "folder_open",
      onClick: () => window.api.shell.openFile(mods),
    });
  }
  if (gameDomain !== undefined) {
    goTo.push({
      label: t("gameContextMenu::viewOnNexusMods"),
      testId: "game-context-menu-nexus-mods",
      icon: "open_in_new",
      onClick: () => window.api.shell.openUrl(`https://www.nexusmods.com/games/${gameDomain}/mods`),
    });
  }

  const actions: IMenuAction[][] = [
    [
      {
        label: t("gameContextMenu::playGame"),
        testId: "game-context-menu-play",
        icon: { name: "play_arrow", filled: true },
        disabled: isPlayDisabled || install === undefined,
        onClick: onPlay,
      },
    ],
    goTo,
    [
      {
        label: t("gameContextMenu::stopManaging"),
        testId: "game-context-menu-stop-managing",
        icon: "delete",
        brand: "danger",
        // Asks for confirmation before it removes anything.
        onClick: () => void api.ext.unmanageGame?.(game.id, game.name),
      },
    ],
  ];

  return (
    <ContextMenu position={position} onClose={onClose}>
      {(close) => (
        <PopoverMenu
          actions={actions.filter((group) => group.length > 0)}
          label={formatGameDisplayName(game.name)}
          onSelect={close}
        />
      )}
    </ContextMenu>
  );
};

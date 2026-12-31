import type { GameStoreId } from "@vortex/shared";
import React, { type ButtonHTMLAttributes, type FC } from "react";

import type { IIconSource } from "@/ui/components/icon/Icon";
import { Tooltip } from "@/ui/components/tooltip/Tooltip";
import {
  nxmElectronicArts,
  nxmEpicGames,
  nxmGog,
  nxmSteam,
  nxmUbisoft,
  nxmXbox,
} from "@/ui/icon-paths";
import { joinClasses } from "@/ui/utils/joinClasses";

import { useGameImage } from "./utils";

// Fallback for stores without specific icons
const _DEFAULT_STORE_ICON: IIconSource = "question_mark";

// Map store IDs to icon paths
// Since we can have custom game stores,
// we should provide for the IGameStore interface to
// optionally specify its own icon in the future
const _STORE_ICONS: Record<string, string> = {
  steam: nxmSteam,
  epic: nxmEpicGames,

  gog: nxmGog,
  xbox: nxmXbox,
  origin: nxmElectronicArts,
  uplay: nxmUbisoft,
};

/** Deterministic hue from a string, for the letter-avatar background. */
function stringToHue(str: string): number {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = str.charCodeAt(i) + ((hash << 5) - hash);
  }
  return Math.abs(hash) % 360;
}

interface GameButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  cacheKey: string;
  isActive?: boolean;
  preferred?: string;
  sources?: string[];
  store?: GameStoreId;
  title: string;
  /** Keeps the tooltip shut, such as while a game is being dragged. */
  tooltipDisabled?: boolean;
}

export const GameButton: FC<React.PropsWithChildren<GameButtonProps>> = ({
  cacheKey,
  isActive,
  preferred,
  sources = [],
  store: _store,
  title,
  tooltipDisabled,
  ...props
}) => {
  // TODO: Re-enable store icon
  // const storeIcon = _store ? (STORE_ICONS[_store] ?? DEFAULT_STORE_ICON) : null;

  const { src, exhausted, onError, onLoad } = useGameImage(cacheKey, sources, preferred);

  return (
    <Tooltip content={title} disabled={tooltipDisabled} placement="right">
      <button
        aria-label={title}
        className={joinClasses(
          "group focus-ring relative size-12 shrink-0 overflow-hidden rounded-lg",
          {
            "outline-2 outline-offset-2 outline-neutral-strong": isActive,
          },
        )}
        {...props}
      >
        {exhausted ? (
          <span
            className="absolute inset-0 flex items-center justify-center text-xl font-bold text-white"
            style={{
              backgroundColor: `hsl(${stringToHue(title)}, 40%, 35%)`,
            }}
          >
            {title.charAt(0).toUpperCase() || "?"}
          </span>
        ) : (
          <img
            alt=""
            className="absolute inset-0 size-full object-cover"
            src={src}
            onError={onError}
            onLoad={onLoad}
          />
        )}

        <span
          className={joinClasses("absolute inset-0 z-1 rounded-lg transition-colors", {
            "border border-stroke-weak group-hover:border-2 group-hover:border-neutral-strong group-hover:bg-translucent-200":
              !isActive,
          })}
        />

        {/* TODO: Re-enable store icon
        {storeIcon !== null && (
          <span className="absolute top-0 left-0 z-2 flex size-4 items-center justify-center rounded-br-md bg-black/70 opacity-0 transition-opacity group-hover:opacity-100">
            <Icon className="text-white" path={storeIcon} size="xs" />
          </span>
        )}
        */}
      </button>
    </Tooltip>
  );
};

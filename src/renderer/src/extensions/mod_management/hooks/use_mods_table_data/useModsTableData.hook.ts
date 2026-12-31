import { getErrorMessageOrDefault, type VortexGameId } from "@vortex/shared";
import { useEffect, useMemo, useRef, useState } from "react";
import { useSelector } from "react-redux";

import type { IState } from "@/types/IState";
import { log } from "@/util/log";
import { activeGameId, activeProfile } from "@/util/selectors";

import type { IDownload } from "../../../download_management/types/IDownload";
import getDownloadGames from "../../../download_management/util/getDownloadGames";
import type { IProfileMod } from "../../../profile_management/types/IProfile";
import type { IMod } from "../../types/IMod";
import filterModInfo from "../../util/filterModInfo";
import { finishedDownloads } from "../../util/finished_downloads/finishedDownloads";
import { type IModsTableData, makeModsTableData } from "../../util/mods_table_data/modsTableData";

const NO_MODS: { [modId: string]: IMod } = {};
const NO_MOD_STATE: { [modId: string]: IProfileMod } = {};

const gameMods = (state: IState) => state.persistent.mods[activeGameId(state)] ?? NO_MODS;
const profileModState = (state: IState) => activeProfile(state)?.modState ?? NO_MOD_STATE;

interface IDownloadInfoOptions {
  /** Whether to work anything out. */
  enabled: boolean;
  /** The game whose downloads are listed. */
  gameId: VortexGameId;
  /** The game's mods, whose archives aren't listed as downloads of their own. */
  mods: { [modId: string]: IMod };
  /** The finished downloads, of any game. */
  downloads: { [downloadId: string]: IDownload };
}

/**
 * What the attribute extractors find for each of the game's downloads not installed, worked out
 * once per download in the background, as an extension's extractor may take a while. What's
 * found is kept whatever changes meanwhile, so a busy store can't hold it off.
 */
const useDownloadInfo = ({ enabled, gameId, mods, downloads }: IDownloadInfoOptions) => {
  const [info, setInfo] = useState<ReadonlyMap<IDownload, object>>(new Map());
  const pending = useRef(new Set<IDownload>());
  const latestDownloads = useRef(downloads);

  useEffect(() => {
    latestDownloads.current = downloads;
  }, [downloads]);

  useEffect(() => {
    if (!enabled) {
      return;
    }
    const installed = new Set(Object.values(mods).map((mod) => mod.archiveId));
    const missing = Object.entries(downloads)
      .filter(
        ([id, download]) =>
          !info.has(download) &&
          !pending.current.has(download) &&
          !installed.has(id) &&
          getDownloadGames(download).includes(gameId),
      )
      .map(([, download]) => download);
    if (!missing.length) {
      return;
    }

    missing.forEach((download) => pending.current.add(download));
    // A failing extractor leaves its download without details rather than out of the table.
    const detailsOf = async (download: IDownload) => {
      try {
        return await filterModInfo({ download, meta: download.modInfo?.meta }, undefined).then(
          (extracted: object) => [download, extracted] as const,
        );
      } catch (err) {
        log("warn", "Couldn't work out a download's details", {
          downloadId: download.id,
          error: getErrorMessageOrDefault(err),
        });
        return [download, {}] as const;
      }
    };
    // Pending until what's found is kept, so a change meanwhile doesn't work it out again.
    const workOut = async () => {
      const found = await Promise.all(missing.map(detailsOf));
      setInfo((previous) => {
        const current = new Set(Object.values(latestDownloads.current));
        return new Map([...previous, ...found].filter(([download]) => current.has(download)));
      });
      missing.forEach((download) => pending.current.delete(download));
    };
    void workOut();
  }, [downloads, enabled, gameId, info, mods]);

  return info;
};

/**
 * The mods as the new Mods table lists them, built again on every change to the store from
 * what changed only, so the table shows a change at once rather than after a pause in them.
 * Built while the new table is the one chosen, the Mods page hidden or not, as each change costs
 * little; nothing while the classic table is.
 */
export const useModsTableData = (enabled: boolean): IModsTableData | undefined => {
  const gameId = useSelector(activeGameId);
  const mods = useSelector(gameMods);
  const modState = useSelector(profileModState);
  const downloads = useSelector(finishedDownloads);
  const downloadInfo = useDownloadInfo({ enabled, gameId, mods, downloads });
  const [build] = useState(makeModsTableData);

  return useMemo(
    () => (enabled ? build({ gameId, mods, modState, downloads, downloadInfo }) : undefined),
    [build, downloadInfo, downloads, enabled, gameId, modState, mods],
  );
};

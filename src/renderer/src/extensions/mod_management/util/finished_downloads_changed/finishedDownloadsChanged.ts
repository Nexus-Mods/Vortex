import type { VortexGameId } from "@vortex/shared";

import type { IDownload } from "../../../download_management/types/IDownload";
import getDownloadGames from "../../../download_management/util/getDownloadGames";

type Downloads = { [id: string]: IDownload };

interface IFinishedDownloadsChangedOptions {
  /** The downloads as they were. */
  previous: Downloads;
  /** The downloads as they are now. */
  current: Downloads;
  /** The game whose downloads count; every game's when left out. */
  gameId?: VortexGameId;
}

const isFinishedFor = (download: IDownload | undefined, gameId: VortexGameId | undefined) =>
  download?.state === "finished" && (!gameId || getDownloadGames(download).includes(gameId));

/**
 * Whether a finished download, of the game when one is given, was added, removed or replaced:
 * only those show in the mod list, so progress on a download under way changes nothing there.
 */
export const finishedDownloadsChanged = ({
  previous,
  current,
  gameId,
}: IFinishedDownloadsChangedOptions): boolean => {
  if (previous === current) {
    return false;
  }
  const ids = new Set([...Object.keys(previous), ...Object.keys(current)]);
  return [...ids].some(
    (id) =>
      previous[id] !== current[id] &&
      (isFinishedFor(previous[id], gameId) || isFinishedFor(current[id], gameId)),
  );
};

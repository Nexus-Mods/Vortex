import type { IDownload } from "../../../download_management/types/IDownload";

type Downloads = { [id: string]: IDownload };

interface IFinishedDownloadsChangedOptions {
  /** The downloads as they were. */
  previous: Downloads;
  /** The downloads as they are now. */
  current: Downloads;
}

const isFinished = (download: IDownload | undefined) => download?.state === "finished";

/**
 * Whether a finished download, of any game, was added, removed or replaced:
 * only those show in the mod list, so progress on a download under way changes nothing there.
 */
export const finishedDownloadsChanged = ({
  previous,
  current,
}: IFinishedDownloadsChangedOptions): boolean => {
  if (previous === current) {
    return false;
  }
  const ids = new Set([...Object.keys(previous), ...Object.keys(current)]);
  return [...ids].some(
    (id) => previous[id] !== current[id] && (isFinished(previous[id]) || isFinished(current[id])),
  );
};

import type { IState } from "@/types/IState";

import type { IDownload } from "../../../download_management/types/IDownload";
import { finishedDownloadsChanged } from "../finished_downloads_changed/finishedDownloadsChanged";

type Downloads = { [id: string]: IDownload };

let lastFiles: Downloads | undefined;
let lastFinished: Downloads = {};

/**
 * The finished downloads, every game's, as the same object until one is added, removed or
 * replaced: progress on a download under way, sent every second, leaves it as it was, so what
 * reads it doesn't render again for a change it doesn't show.
 */
export const finishedDownloads = (state: IState): Downloads => {
  const files = state.persistent.downloads.files;
  if (files === lastFiles) {
    return lastFinished;
  }
  if (!lastFiles || finishedDownloadsChanged({ previous: lastFiles, current: files })) {
    lastFinished = Object.fromEntries(
      Object.entries(files).filter(([, download]) => download.state === "finished"),
    );
  }
  lastFiles = files;
  return lastFinished;
};

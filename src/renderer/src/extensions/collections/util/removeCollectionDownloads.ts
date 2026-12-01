import { getErrorCode } from "@vortex/shared";
import Bluebird from "bluebird";

import type { IExtensionApi } from "../../../types/IExtensionContext";
import { toPromise } from "../../../util/util";

const RETRY_DELAY_MS = 250;
const BUSY_RETRIES = 8;

interface IRemoveCollectionDownloadsOptions {
  shouldRemove?: (downloadId: string) => boolean;
  onProcessed?: () => void;
}

/** Wait for every requested removal and return the downloads still held open. */
export async function removeCollectionDownloads(
  api: IExtensionApi,
  downloadIds: string[],
  { shouldRemove, onProcessed }: IRemoveCollectionDownloadsOptions = {},
): Promise<string[]> {
  const results = await Promise.allSettled(
    downloadIds.map(async (downloadId) => {
      try {
        for (let attempts = 0; ; attempts++) {
          if (shouldRemove?.(downloadId) === false) return;
          try {
            await toPromise((callback) =>
              api.events.emit("remove-download", downloadId, callback, {
                silent: true,
                confirmed: true,
              }),
            );
            return;
          } catch (err) {
            if (getErrorCode(err) !== "EBUSY" || attempts === BUSY_RETRIES) throw err;
            await Bluebird.delay(RETRY_DELAY_MS);
          }
        }
      } finally {
        onProcessed?.();
      }
    }),
  );

  const busy: string[] = [];
  for (const [index, result] of results.entries()) {
    if (result.status === "rejected") {
      if (getErrorCode(result.reason) !== "EBUSY") throw result.reason;
      busy.push(downloadIds[index]);
    }
  }
  return busy;
}

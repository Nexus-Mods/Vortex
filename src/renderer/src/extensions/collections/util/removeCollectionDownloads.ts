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
  // The Electron renderer uses Bluebird's Promise implementation, whose allSettled
  // returns inspections instead of native status records. Return our own outcomes.
  const results = await Promise.all(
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
            const busy = getErrorCode(err) === "EBUSY";
            if (!busy || attempts === BUSY_RETRIES) {
              return { downloadId, busy, error: err };
            }
            await Bluebird.delay(RETRY_DELAY_MS);
          }
        }
      } finally {
        onProcessed?.();
      }
    }),
  );

  const busy: string[] = [];
  for (const result of results) {
    if (result === undefined) continue;
    if (!result.busy) throw result.error;
    busy.push(result.downloadId);
  }
  return busy;
}

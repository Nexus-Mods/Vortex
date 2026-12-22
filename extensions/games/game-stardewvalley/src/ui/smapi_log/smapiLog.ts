/**
 * Displays and shares SMAPI logs through the Stardew Valley UI action.
 */
import path from "path";

import { fs, util } from "@nexusmods/vortex-api";
import type { types } from "@nexusmods/vortex-api";

/** Opens the latest available SMAPI log dialog or shows a missing-log notice. */
export async function onShowSMAPILog(api: types.IExtensionApi) {
  const basePath = path.join(util.getVortexPath("appData"), "StardewValley", "ErrorLogs");
  try {
    await showSMAPILog(api, basePath, "SMAPI-crash.txt");
  } catch (err) {
    try {
      await showSMAPILog(api, basePath, "SMAPI-latest.txt");
    } catch (innerErr) {
      api.sendNotification?.({
        type: "info",
        title: "No SMAPI logs found.",
        message: "",
        displayMS: 5000,
      });
    }
  }
}

const { clipboard } = require("electron");

async function showSMAPILog(api: types.IExtensionApi, basePath: string, logFile: string) {
  const logData = await fs.readFileAsync(path.join(basePath, logFile), {
    encoding: "utf-8",
  });
  if (api.showDialog === undefined) {
    return;
  }
  await api.showDialog(
    "info",
    api.translate("SMAPI Log"),
    {
      text: api.translate(
        'Your SMAPI log is displayed below. To share it, click "Copy & Share" which will copy it to your clipboard and open the SMAPI log sharing website. ' +
          'Next, paste your code into the text box and press "save & parse log". You can now share a link to this page with others so they can see your log file.',
      ),
      message: logData,
      // The log is shown as written, not looked up line by line as translation keys.
      options: { translated: true, wrap: true },
    },
    [
      {
        label: "Copy & Share log",
        action: () => {
          const timestamp = new Date().toISOString().replace(/^.+T([^\.]+).+/, "$1");
          clipboard.writeText(
            `[${timestamp} INFO Vortex] Log exported by Vortex ${util.getApplication().version}.\n` +
              logData,
          );
          return util.opn("https://smapi.io/log").catch(() => undefined);
        },
      },
      {
        label: "Close",
        action: () => undefined,
      },
    ],
  );
}

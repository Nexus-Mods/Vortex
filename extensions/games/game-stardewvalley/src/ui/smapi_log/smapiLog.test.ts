import type { types } from "@nexusmods/vortex-api";
import { beforeEach, describe, expect, test, vi } from "vitest";

import { onShowSMAPILog } from "./smapiLog";

const { readFileAsync } = vi.hoisted(() => ({ readFileAsync: vi.fn() }));

vi.mock(
  import("@nexusmods/vortex-api"),
  () =>
    ({
      fs: { readFileAsync },
      util: {
        getVortexPath: () => "/appData",
        getApplication: () => ({ version: "1.0.0" }),
        opn: vi.fn(),
      },
    }) as any,
);

const LOG = "[12:00:00 INFO  SMAPI] SMAPI 4.1.10\n[12:00:01 INFO  SMAPI]     Loaded 3 mods:";

const makeApi = () => {
  const showDialog = vi.fn().mockResolvedValue({ action: "Close", input: {} });
  const api = {
    showDialog,
    sendNotification: vi.fn(),
    translate: (text: string) => `translated: ${text}`,
  } as unknown as types.IExtensionApi;

  return { api, showDialog };
};

describe("onShowSMAPILog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    readFileAsync.mockResolvedValue(LOG);
  });

  test("shows the log as it is written, under a translated title and intro", async () => {
    const { api, showDialog } = makeApi();

    await onShowSMAPILog(api);

    expect(showDialog).toHaveBeenCalledWith(
      "info",
      "translated: SMAPI Log",
      expect.objectContaining({
        text: expect.stringMatching(/^translated: Your SMAPI log is displayed below.*log file\.$/),
        message: LOG,
      }),
      expect.anything(),
    );
  });

  test("leaves the log untranslated and wraps its long lines", async () => {
    const { api, showDialog } = makeApi();

    await onShowSMAPILog(api);

    expect(showDialog).toHaveBeenCalledWith(
      "info",
      "translated: SMAPI Log",
      expect.objectContaining({ options: { translated: true, wrap: true } }),
      expect.anything(),
    );
  });
});

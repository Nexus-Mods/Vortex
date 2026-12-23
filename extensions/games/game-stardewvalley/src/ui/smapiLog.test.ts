import type { types } from "@nexusmods/vortex-api";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { onShowSMAPILog } from "./smapiLog";

const { readFileAsync, opn, writeText } = vi.hoisted(() => ({
  readFileAsync: vi.fn<(filePath: string, options: { encoding: string }) => Promise<string>>(),
  opn: vi.fn<(url: string) => Promise<void>>(),
  writeText: vi.fn<(text: string) => void>(),
}));

vi.mock(
  import("@nexusmods/vortex-api"),
  () =>
    ({
      fs: { readFileAsync },
      util: {
        getVortexPath: () => "/appData",
        getApplication: () => ({ version: "1.0.0" }),
        opn,
      },
    }) as any,
);

vi.mock(import("electron"), () => ({ clipboard: { writeText } }) as any);

const LOG = "[12:00:00 INFO  SMAPI] SMAPI 4.1.10\n[12:00:01 INFO  SMAPI]     Loaded 3 mods:";

const makeApi = () => {
  const showDialog = vi
    .fn<NonNullable<types.IExtensionApi["showDialog"]>>()
    .mockResolvedValue({ action: "Close", input: {} });
  const api = {
    showDialog,
    sendNotification: vi.fn<NonNullable<types.IExtensionApi["sendNotification"]>>(),
    translate: (text: string) => `translated: ${text}`,
  } as unknown as types.IExtensionApi;

  return { api, showDialog };
};

describe("onShowSMAPILog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    readFileAsync.mockResolvedValue(LOG);
    opn.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  test("shows the log untranslated and wrapped, under a translated title and intro", async () => {
    const { api, showDialog } = makeApi();

    await onShowSMAPILog(api);

    expect(showDialog).toHaveBeenCalledWith(
      "info",
      "translated: SMAPI Log",
      {
        text: expect.stringMatching(/^translated: Your SMAPI log is displayed below.*log file\.$/),
        message: LOG,
        options: { translated: true, wrap: true },
      },
      expect.anything(),
    );
  });

  test("Copy & Share copies the raw log with a Vortex header and opens the SMAPI log site", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-23T08:09:10.123Z"));
    const { api, showDialog } = makeApi();

    await onShowSMAPILog(api);
    const actions = showDialog.mock.lastCall?.[3] ?? [];
    await actions.find((action) => action.label === "Copy & Share log")?.action?.();

    expect(writeText).toHaveBeenCalledWith(
      `[08:09:10 INFO Vortex] Log exported by Vortex 1.0.0.\n${LOG}`,
    );
    expect(opn).toHaveBeenCalledWith("https://smapi.io/log");
  });
});

import type Nexus from "@nexusmods/nexus-api";
import { beforeEach, describe, expect, vi } from "vitest";

import { makeDownload, makeFileInfo, makeGameStored } from "@/test-utils/builders";
import { test } from "@/test-utils/harnessTest";

import { onDownloadUpdate } from "./eventHandlers";
import { startDownload } from "./util";

// see eventHandlers.onRefreshUserInfo.test.ts: Steam's module-scope singleton throws on Linux
vi.mock("@/util/Steam", () => ({ default: {} }));

vi.mock("./util", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  startDownload: vi.fn(() => Promise.resolve("dl-started")),
}));

const OLD_FILE = 5;
const NEW_FILE = 6;

// the mod page: file 5 was replaced by file 6
const nexus = {
  getModFiles: () =>
    Promise.resolve({
      files: [
        makeFileInfo({ file_id: OLD_FILE, version: "1.0.0", category_id: 4 }),
        makeFileInfo({ file_id: NEW_FILE, version: "2.0.0", category_id: 1 }),
      ],
      file_updates: [{ old_file_id: OLD_FILE, new_file_id: NEW_FILE, uploaded_timestamp: 2000 }],
    }),
} as unknown as Nexus;

const downloadOf = (id: string, fileId: number) =>
  makeDownload({
    id,
    state: "finished",
    modInfo: { nexus: { ids: { modId: 100, fileId } } },
  });

describe("onDownloadUpdate", () => {
  beforeEach(() => {
    vi.mocked(startDownload).mockClear();
  });

  test("downloads the newest file while the old one is still on disk", async ({ makeApi }) => {
    const harness = makeApi({
      knownGames: [makeGameStored()],
      downloads: { "dl-old": downloadOf("dl-old", OLD_FILE) },
    });

    const result = await onDownloadUpdate(harness.api, nexus)(
      "nexus",
      "skyrimse",
      "100",
      String(OLD_FILE),
      "*",
      undefined,
    );

    expect(result).toEqual({ error: null, dlId: "dl-started" });
    expect(vi.mocked(startDownload).mock.calls[0][2]).toContain(`/mods/100/files/${NEW_FILE}`);
  });

  test("reuses the newest file when it is already on disk", async ({ makeApi }) => {
    const harness = makeApi({
      knownGames: [makeGameStored()],
      downloads: {
        "dl-old": downloadOf("dl-old", OLD_FILE),
        "dl-new": downloadOf("dl-new", NEW_FILE),
      },
    });

    const result = await onDownloadUpdate(harness.api, nexus)(
      "nexus",
      "skyrimse",
      "100",
      String(OLD_FILE),
      "*",
      undefined,
    );

    expect(result).toEqual({ error: null, dlId: "dl-new" });
    expect(startDownload).not.toHaveBeenCalled();
  });
});

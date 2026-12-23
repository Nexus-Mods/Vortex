import type Nexus from "@nexusmods/nexus-api";
import { VortexGameId } from "@vortex/shared";
import { describe, expect, vi } from "vitest";

import { makeGameStored, makeMod, makeProfile } from "@/test-utils/builders";
import { test } from "@/test-utils/harnessTest";

import { onModsUpdate } from "./eventHandlers";
import { startDownload } from "./util";

// see eventHandlers.onRefreshUserInfo.test.ts: Steam's module-scope singleton throws on Linux
vi.mock("@/util/Steam", () => ({ default: {} }));

// the download itself isn't under test, only the nxm link it's started from, so it never settles
vi.mock("./util", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  startDownload: vi.fn(() => new Promise(() => undefined)),
}));

// untyped, as stored state is: a legacy array isn't what IMod declares
const legacyArray: Record<string, unknown> = { downloadGame: ["skyrimse", "skyrimvr"] };

describe("onModsUpdate", () => {
  test("updates a mod with a legacy array download game on its first game", async ({ makeApi }) => {
    const harness = makeApi({
      activeProfileId: "profile-1",
      profiles: { "profile-1": makeProfile({ gameId: "skyrimvr" }) },
      knownGames: [
        makeGameStored(),
        makeGameStored({ id: "skyrimvr", details: { nexusPageId: "skyrimvr" } }),
      ],
      userInfo: { isPremium: true },
      mods: {
        skyrimvr: {
          "mod-1": makeMod({
            attributes: {
              source: "nexus",
              modId: 42,
              newestFileId: 101,
              ...legacyArray,
            },
          }),
        },
      },
    });

    await onModsUpdate(harness.api, {} as Nexus)(VortexGameId("skyrimvr"), ["mod-1"]);

    expect(vi.mocked(startDownload)).toHaveBeenCalledWith(
      harness.api,
      expect.anything(),
      "nxm://skyrimspecialedition/mods/42/files/101",
      "never",
      undefined,
      false,
    );
  });
});

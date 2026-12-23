import type Nexus from "@nexusmods/nexus-api";
import { VortexGameId } from "@vortex/shared";
import { describe, expect, vi } from "vitest";

import { makeGameStored, makeMod, makeProfile } from "@/test-utils/builders";
import { test } from "@/test-utils/harnessTest";

import { checkForCollectionUpdates, checkModVersionsImpl } from "./util";

// untyped, as stored state is: a legacy array isn't what IMod declares
const legacyArray: Record<string, unknown> = { downloadGame: ["skyrimse", "skyrimvr"] };

describe("checkForCollectionUpdates", () => {
  test("links a collection with a legacy array download game to its first game when the check fails", async ({
    makeApi,
  }) => {
    const harness = makeApi({
      activeProfileId: "profile-1",
      profiles: { "profile-1": makeProfile({ gameId: "skyrimvr" }) },
      knownGames: [
        makeGameStored(),
        makeGameStored({ id: "skyrimvr", details: { nexusPageId: "skyrimvr" } }),
      ],
      mods: {
        skyrimvr: {
          coll: makeMod({
            id: "coll",
            type: "collection",
            attributes: {
              collectionId: 7,
              collectionSlug: "abcdef",
              ...legacyArray,
            },
          }),
        },
      },
    });
    const offline = {
      getCollectionGraph: () => Promise.reject(new Error("offline")),
    } as unknown as Nexus;

    const { errorMessages } = await checkForCollectionUpdates(
      harness.api.store,
      offline,
      VortexGameId("skyrimvr"),
      harness.getState().persistent.mods.skyrimvr,
    );

    expect(errorMessages).toEqual([
      expect.stringContaining("[url=https://www.nexusmods.com/skyrimspecialedition/mods/abcdef]"),
    ]);
  });
});

describe("checkModVersionsImpl", () => {
  test("still checks every mod when one has a legacy array download game", async ({ makeApi }) => {
    const harness = makeApi({
      activeProfileId: "profile-1",
      profiles: { "profile-1": makeProfile({ gameId: "skyrimvr" }) },
      knownGames: [
        makeGameStored(),
        makeGameStored({ id: "skyrimvr", details: { nexusPageId: "skyrimvr" } }),
      ],
      mods: {
        skyrimvr: {
          array: makeMod({
            id: "array",
            attributes: { source: "nexus", modId: 1, ...legacyArray },
          }),
          plain: makeMod({
            id: "plain",
            attributes: { source: "nexus", modId: 2, downloadGame: "skyrimvr" },
          }),
        },
      },
    });
    const getModFiles = vi.fn(() => Promise.resolve({ files: [], file_updates: [] }));
    const nexus = {
      getEndorsements: () => Promise.resolve([]),
      getRecentlyUpdatedMods: () => Promise.resolve([]),
      getModFiles,
    } as unknown as Nexus;

    await checkModVersionsImpl(
      harness.api.store,
      nexus,
      VortexGameId("skyrimvr"),
      harness.getState().persistent.mods.skyrimvr,
      false,
    );

    expect(getModFiles).toHaveBeenCalledWith(1, "skyrimspecialedition");
    expect(getModFiles).toHaveBeenCalledWith(2, "skyrimvr");
  });
});

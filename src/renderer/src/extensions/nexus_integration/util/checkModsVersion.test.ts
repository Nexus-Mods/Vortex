import type Nexus from "@nexusmods/nexus-api";
import { VortexGameId } from "@vortex/shared";
import { beforeEach, describe, expect, vi } from "vitest";

import { makeGameStored, makeMod, makeProfile } from "@/test-utils/builders";
import { type IHarnessFixtures, test } from "@/test-utils/harnessTest";

import { checkModVersion, retrieveModInfo } from "./checkModsVersion";

// requests that never answer, so a test sees only which game Nexus is asked about
const getModFiles = vi.fn(() => new Promise(() => undefined));
const getModInfo = vi.fn(() => new Promise(() => undefined));
const nexus = { getModFiles, getModInfo } as unknown as Nexus;

const SKYRIM_VR = VortexGameId("skyrimvr");

// untyped, as stored state is: a legacy array isn't what IMod declares
const legacyArray: Record<string, unknown> = { downloadGame: ["skyrimse", "skyrimvr"] };

/** Skyrim VR managed, with a mod whose download game is a legacy array led by Skyrim SE. */
const setup = (makeApi: IHarnessFixtures["makeApi"]) => {
  const harness = makeApi({
    activeProfileId: "profile-1",
    profiles: { "profile-1": makeProfile({ gameId: "skyrimvr" }) },
    knownGames: [
      makeGameStored(),
      makeGameStored({ id: "skyrimvr", details: { nexusPageId: "skyrimvr" } }),
    ],
    mods: {
      skyrimvr: {
        "mod-1": makeMod({
          attributes: { source: "nexus", modId: 42, ...legacyArray },
        }),
      },
    },
  });
  return { harness, mod: harness.getState().persistent.mods.skyrimvr["mod-1"] };
};

describe("checkModsVersion", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test("checks a mod with a legacy array download game for updates on its first game", ({
    makeApi,
  }) => {
    const { harness, mod } = setup(makeApi);

    void checkModVersion(harness.api.store, nexus, SKYRIM_VR, mod);

    expect(getModFiles).toHaveBeenCalledWith(42, "skyrimspecialedition");
  });

  test("asks about a mod with a legacy array download game on its first game", ({ makeApi }) => {
    const { harness, mod } = setup(makeApi);

    void retrieveModInfo(nexus, harness.api, SKYRIM_VR, mod, harness.api.translate);

    expect(getModInfo).toHaveBeenCalledWith(42, "skyrimspecialedition");
  });
});

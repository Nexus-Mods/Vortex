import { VortexProfileId } from "@vortex/shared";
import { describe, expect, vi } from "vitest";

import { makeProfile } from "../../test-utils/builders";
import type { IProfileSwitchHarness } from "../../test-utils/harnessTypes";
import { test } from "../../test-utils/profileSwitchTest";

const skyrim1 = VortexProfileId("skyrim1");
const stardew1 = VortexProfileId("stardew1");

const skyrimActive = {
  profiles: [
    makeProfile({ id: skyrim1, gameId: "skyrimse" }),
    makeProfile({ id: stardew1, gameId: "stardewvalley" }),
  ],
  activeProfileId: skyrim1,
  lastActive: { skyrimse: skyrim1, stardewvalley: stardew1 },
};

const commandLine = (harness: IProfileSwitchHarness) => harness.getState().session.base.commandLine;

describe("launch request", () => {
  test("is dropped when the game isn't in the requested store", async ({ makeProfileSwitch }) => {
    const harness = await makeProfileSwitch({
      ...skyrimActive,
      commandLine: { game: "stardewvalley", gameStore: "steam" },
      discovered: { stardewvalley: { path: "C:/games/stardewvalley", store: "gog" } },
    });

    await vi.waitFor(() => expect(commandLine(harness).game).toBeUndefined());
    expect(harness.getState().settings.profiles.activeProfileId).toBe(skyrim1);
  });

  test("is kept while the requested game is being switched to", async ({ makeProfileSwitch }) => {
    const harness = await makeProfileSwitch({
      ...skyrimActive,
      commandLine: { game: "stardewvalley" },
    });

    await vi.waitFor(() =>
      expect(harness.getState().settings.profiles.activeProfileId).toBe(stardew1),
    );
    expect(commandLine(harness).game).toBe("stardewvalley");
  });

  test("is dropped when --profile names a game that can't be activated", async ({
    makeProfileSwitch,
  }) => {
    const harness = await makeProfileSwitch({
      ...skyrimActive,
      commandLine: { profile: stardew1 },
      discovered: { stardewvalley: { path: undefined } },
    });

    expect(commandLine(harness).profile).toBeUndefined();
  });

  test("is kept when --profile names the active profile", async ({ makeProfileSwitch }) => {
    const harness = await makeProfileSwitch({
      ...skyrimActive,
      commandLine: { profile: skyrim1 },
    });

    expect(commandLine(harness).profile).toBe(skyrim1);
  });

  test("is dropped when the switch fails", async ({ makeProfileSwitch }) => {
    const skyrim2 = VortexProfileId("skyrim2");
    const harness = await makeProfileSwitch({
      ...skyrimActive,
      profiles: [...skyrimActive.profiles, makeProfile({ id: skyrim2, gameId: "skyrimse" })],
      lastActive: { skyrimse: skyrim2 },
      failingDeploys: { [skyrim1]: new Error("deployment failed") },
      commandLine: { game: "skyrimse" },
    });

    await vi.waitFor(() => expect(commandLine(harness).game).toBeUndefined());
    expect(harness.deployed).toEqual([skyrim1]);
  });
});

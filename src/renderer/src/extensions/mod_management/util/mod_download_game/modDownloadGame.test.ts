import { VortexGameId } from "@vortex/shared";
import { describe, expect, it } from "vitest";

import type { IMod } from "@/extensions/mod_management/types/IMod";

import { modDownloadGame } from "./modDownloadGame";

const ACTIVE = VortexGameId("skyrimse");

const mod = (downloadGame: unknown) => ({ id: "mod-1", attributes: { downloadGame } }) as IMod;

describe("modDownloadGame", () => {
  it("takes the game a mod was downloaded for", () => {
    expect(modDownloadGame(mod("stardewvalley"), ACTIVE)).toBe("stardewvalley");
  });

  it("takes a legacy array's first game", () => {
    expect(modDownloadGame(mod(["stardewvalley", "skyrimse"]), ACTIVE)).toBe("stardewvalley");
  });

  it.each([undefined, "", [], [""]])("takes the active game for %j", (downloadGame) => {
    expect(modDownloadGame(mod(downloadGame), ACTIVE)).toBe(ACTIVE);
  });
});

import { VortexGameId } from "@vortex/shared";
import { describe, expect, it } from "vitest";

import { deriveSpineSelection, type SpineSelection } from "./spineSelection.util";

const pageGroups = new Map([
  ["Dashboard", "dashboard"],
  ["application_settings", "global"],
  ["Mods", "per-game"],
  ["Downloads", "global"],
  ["about", "hidden"],
] as const);

const HOME: SpineSelection = { type: "home" };
const DOWNLOADS: SpineSelection = { type: "downloads" };
const SKYRIM = VortexGameId("skyrim");
const STARDEW = VortexGameId("stardew");

const game = (gameId: VortexGameId): SpineSelection => ({ type: "game", gameId });

const derive = (
  mainPage: string,
  activeGameId: VortexGameId | undefined,
  previous: SpineSelection | undefined,
) => deriveSpineSelection({ mainPage, pageGroups, activeGameId, previous });

describe("deriveSpineSelection", () => {
  it.each([
    [
      "a just-mounted spine starts in the active game, whatever is open",
      "Dashboard",
      SKYRIM,
      undefined,
      game(SKYRIM),
    ],
    [
      "a just-mounted spine starts at Home without an active game",
      "Mods",
      undefined,
      undefined,
      HOME,
    ],
    ["a per-game page selects the active game", "Mods", SKYRIM, HOME, game(SKYRIM)],
    ["a per-game page selects Home without an active game", "Mods", undefined, HOME, HOME],
    ["the downloads page selects Downloads", "Downloads", SKYRIM, game(SKYRIM), DOWNLOADS],
    [
      "a global page selects Home, even with a game active",
      "application_settings",
      SKYRIM,
      game(SKYRIM),
      HOME,
    ],
    ["a dashboard page selects Home", "Dashboard", SKYRIM, DOWNLOADS, HOME],
    ["a hidden page keeps Home", "about", SKYRIM, HOME, HOME],
    ["a hidden page keeps Downloads", "about", SKYRIM, DOWNLOADS, DOWNLOADS],
    [
      "a hidden page follows the active game while in one",
      "about",
      STARDEW,
      game(SKYRIM),
      game(STARDEW),
    ],
    ["an unknown page keeps the selection", "not-registered", SKYRIM, HOME, HOME],
    ["no open page keeps the selection", "", SKYRIM, DOWNLOADS, DOWNLOADS],
  ])("%s", (_name, mainPage, activeGameId, previous, expected) => {
    expect(derive(mainPage, activeGameId, previous)).toEqual(expected);
  });

  it("hands back the previous selection itself when nothing changed", () => {
    const previous = game(SKYRIM);

    expect(derive("Mods", SKYRIM, previous)).toBe(previous);
  });

  it("hands back a new selection when the active game changed", () => {
    const previous = game(SKYRIM);

    expect(derive("Mods", STARDEW, previous)).not.toBe(previous);
  });
});

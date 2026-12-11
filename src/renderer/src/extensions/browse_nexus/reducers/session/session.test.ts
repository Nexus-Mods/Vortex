import { NexusGameDomain, VortexGameId } from "@vortex/shared";
import { describe, expect, it } from "vitest";

import { setCurrentProfile } from "@/extensions/profile_management/actions/settings";

import { resetBrowseModsView, selectBrowseModsView } from "../../actions/modsViews";
import { setBrowseModSearchText } from "../../actions/session";
import { ModPreset } from "../../util/mod_views/modViews";
import { type IBrowseSessionState, sessionReducer } from "./session";

const reduce = (state: IBrowseSessionState, action: { type: string; payload?: unknown }) =>
  sessionReducer.reducers[action.type](state, action.payload);

const searching = (text: string): IBrowseSessionState =>
  reduce(reduce({}, setCurrentProfile("skyrimse", "p1")), setBrowseModSearchText(text));

describe("sessionReducer", () => {
  it("clears the search text when another game becomes active", () => {
    const state = reduce(searching("skyui"), setCurrentProfile("fallout4", "p2"));

    expect(state.modSearchText).toBeUndefined();
    expect(state.activeGameId).toBe(VortexGameId("fallout4"));
  });

  it("keeps the search text when another profile of the same game becomes active", () => {
    const state = reduce(searching("skyui"), setCurrentProfile("skyrimse", "p3"));

    expect(state.modSearchText).toBe("skyui");
  });

  it("clears the search text when no game is active", () => {
    const state = reduce(searching("skyui"), setCurrentProfile(undefined, undefined));

    expect(state.modSearchText).toBeUndefined();
  });

  it("keeps the rest of Browse's session when the game changes", () => {
    const state = reduce(
      { ...searching("skyui"), section: "collections" },
      setCurrentProfile("fallout4", "p2"),
    );

    expect(state.section).toBe("collections");
  });

  describe("with a preset's categories changed in more than one game", () => {
    const skyrim = NexusGameDomain("skyrimspecialedition");
    const stardew = NexusGameDomain("stardewvalley");
    const changed: IBrowseSessionState = {
      presetChanges: {
        [ModPreset.trending]: {
          sort: { field: "downloads" },
          filters: { timeRange: "all", categories: { [skyrim]: ["Armour"], [stardew]: ["Crops"] } },
        },
      },
    };
    const otherGame = { categories: { [stardew]: ["Crops"] } };

    it("resets only the active game's categories, keeping the other's", () => {
      const state = reduce(
        changed,
        resetBrowseModsView({ viewId: ModPreset.trending, gameDomain: skyrim }),
      );

      expect(state.presetChanges?.[ModPreset.trending]).toEqual({ filters: otherGame });
    });

    it("puts back only the active game's categories as it's picked, keeping its sort", () => {
      const state = reduce(
        changed,
        selectBrowseModsView({ viewId: ModPreset.trending, gameDomain: skyrim }),
      );

      expect(state.presetChanges?.[ModPreset.trending]).toEqual({
        sort: { field: "downloads" },
        filters: otherGame,
      });
    });
  });
});

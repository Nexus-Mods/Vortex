import { NexusGameDomain } from "@vortex/shared";
import { describe, expect, it } from "vitest";

import {
  addBrowseModsView,
  clearBrowseModsViewChanges,
  removeBrowseModsView,
  renameBrowseModsView,
  selectBrowseModsView,
  setBrowseModsViewSearch,
  updateBrowseModsView,
} from "../../actions/modsViews";
import { browseModsViewsReducer, type IBrowseModsView } from "./modsViews";

const reduce = browseModsViewsReducer.reducers;

const mine: IBrowseModsView = {
  id: "custom-1",
  name: "Mine",
  sort: { field: "downloads", direction: "desc" },
  filters: { timeRange: "28" },
};

const withMine = { selected: "custom-1", custom: [mine] };

const skyrim = NexusGameDomain("skyrimspecialedition");
const stardew = NexusGameDomain("stardewvalley");

describe("browseModsViewsReducer", () => {
  it("opens a view by id", () => {
    const state = reduce[selectBrowseModsView.getType()](
      { custom: [] },
      { viewId: "popular", gameDomain: undefined },
    );

    expect(state.selected).toBe("popular");
  });

  it("adds a view of the user's own and opens it", () => {
    const state = reduce[addBrowseModsView.getType()]({ selected: "trending", custom: [] }, mine);

    expect(state).toEqual(withMine);
  });

  it("renames a view, leaving how it sorts and filters", () => {
    const state = reduce[renameBrowseModsView.getType()](withMine, {
      viewId: "custom-1",
      name: "Theirs",
    });

    expect(state.custom).toEqual([{ ...mine, name: "Theirs" }]);
  });

  it("keeps a change of sort or filters apart from what the view saved", () => {
    const sorted = reduce[setBrowseModsViewSearch.getType()](withMine, {
      viewId: "custom-1",
      change: { sort: { direction: "asc" } },
    });
    const filtered = reduce[setBrowseModsViewSearch.getType()](sorted, {
      viewId: "custom-1",
      change: { filters: { timeRange: "all" } },
    });

    expect(filtered.custom[0]).toEqual({
      ...mine,
      unsaved: { sort: { field: "downloads", direction: "asc" }, filters: { timeRange: "all" } },
    });
  });

  it("leaves nothing unsaved once the changes are put back as the view saved them", () => {
    const changed = reduce[setBrowseModsViewSearch.getType()](withMine, {
      viewId: "custom-1",
      change: { sort: { direction: "asc" }, filters: { timeRange: "all", adult: "exclude" } },
    });
    const sortBack = reduce[setBrowseModsViewSearch.getType()](changed, {
      viewId: "custom-1",
      change: { sort: mine.sort },
    });
    expect(sortBack.custom[0].unsaved).toEqual({ filters: { timeRange: "all", adult: "exclude" } });

    const back = reduce[setBrowseModsViewSearch.getType()](sortBack, {
      viewId: "custom-1",
      change: { filters: { timeRange: "28", adult: "include" } },
    });

    expect(back.custom[0]).toEqual(mine);
  });

  it("saves the unsaved changes into the view on update", () => {
    const changed = reduce[setBrowseModsViewSearch.getType()](withMine, {
      viewId: "custom-1",
      change: { sort: { direction: "asc" }, filters: { timeRange: "all" } },
    });
    const updated = reduce[updateBrowseModsView.getType()](changed, {
      viewId: "custom-1",
      gameDomain: skyrim,
    });

    expect(updated.custom[0]).toEqual({
      ...mine,
      sort: { ...mine.sort, direction: "asc" },
      filters: { ...mine.filters, timeRange: "all" },
    });
  });

  it("drops the unsaved changes when cleared", () => {
    const changed = reduce[setBrowseModsViewSearch.getType()](withMine, {
      viewId: "custom-1",
      change: { sort: { direction: "asc" } },
    });

    expect(
      reduce[clearBrowseModsViewChanges.getType()](changed, {
        viewId: "custom-1",
        gameDomain: skyrim,
      }).custom[0],
    ).toEqual(mine);
  });

  it("leaves nothing unsaved once a game's categories are ticked back as the view saved them", () => {
    const saved = { ...mine, filters: { categories: { [skyrim]: ["Armour"] } } };
    const changed = reduce[setBrowseModsViewSearch.getType()](
      { selected: "custom-1", custom: [saved] },
      { viewId: "custom-1", change: { filters: { categories: { [skyrim]: ["Weapons"] } } } },
    );
    const back = reduce[setBrowseModsViewSearch.getType()](changed, {
      viewId: "custom-1",
      change: { filters: { categories: { [skyrim]: ["Armour"] } } },
    });

    expect(back.custom[0]).toEqual(saved);
  });

  describe("with categories changed in more than one game", () => {
    const changed = reduce[setBrowseModsViewSearch.getType()](withMine, {
      viewId: "custom-1",
      change: {
        filters: { timeRange: "all", categories: { [skyrim]: ["Armour"], [stardew]: ["Crops"] } },
      },
    });

    it("saves only the active game's categories on update, keeping the other's unsaved", () => {
      const updated = reduce[updateBrowseModsView.getType()](changed, {
        viewId: "custom-1",
        gameDomain: skyrim,
      });

      expect(updated.custom[0]).toEqual({
        ...mine,
        filters: { timeRange: "all", categories: { [skyrim]: ["Armour"] } },
        unsaved: { filters: { categories: { [stardew]: ["Crops"] } } },
      });
    });

    it("clears only the active game's categories, keeping the other's unsaved", () => {
      const cleared = reduce[clearBrowseModsViewChanges.getType()](changed, {
        viewId: "custom-1",
        gameDomain: skyrim,
      });

      expect(cleared.custom[0]).toEqual({
        ...mine,
        unsaved: { filters: { categories: { [stardew]: ["Crops"] } } },
      });
    });
  });

  it("deletes a view, going back to the first preset if it was open", () => {
    const state = reduce[removeBrowseModsView.getType()](withMine, "custom-1");

    expect(state).toEqual({ selected: undefined, custom: [] });
  });

  it("keeps the open view when another is deleted", () => {
    const state = reduce[removeBrowseModsView.getType()](
      { ...withMine, selected: "new" },
      "custom-1",
    );

    expect(state.selected).toBe("new");
  });

  it("leaves the state as it is for a preset's change of sort or filters", () => {
    const state = reduce[setBrowseModsViewSearch.getType()](withMine, {
      viewId: "trending",
      change: { sort: { field: "new" } },
    });

    expect(state).toBe(withMine);
  });

  it("leaves the state as it is when renaming a view that isn't there", () => {
    const state = reduce[renameBrowseModsView.getType()](withMine, {
      viewId: "custom-gone",
      name: "Gone",
    });

    expect(state).toBe(withMine);
  });

  it("leaves the state as it is when the open view is picked again", () => {
    const state = reduce[selectBrowseModsView.getType()](withMine, {
      viewId: "custom-1",
      gameDomain: undefined,
    });

    expect(state).toBe(withMine);
  });
});

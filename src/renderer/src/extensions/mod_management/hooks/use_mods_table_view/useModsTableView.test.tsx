import { act, renderHook } from "@testing-library/react";
import React, { type ReactNode } from "react";
import { Provider } from "react-redux";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { emit } = vi.hoisted(() => ({
  emit: vi.fn<(channel: string, event: MixpanelEvent) => void>(),
}));

vi.mock("@/contexts", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useMainContext: () => ({ api: { events: { emit } } }),
}));

import { VortexGameId } from "@vortex/shared";

import type { MixpanelEvent } from "@/extensions/analytics/mixpanel/MixpanelEvents";
import type { IModsTableViewsState } from "@/extensions/mod_management/reducers/mods_table_views/modsTableViews";
import { makeModsTableStore } from "@/test-utils/modsTableStore";

import { NO_CATEGORY, NO_COLLECTION } from "../../util/mods_table_filters/modsTableFilters";
import { BY_NAME } from "../../util/mods_table_views/modsTableViews";
import { useModsTableView } from "./useModsTableView.hook";

// --- Helpers ---

const NO_DEFAULTS: string[] = [];

/** The columns the table has, its own and the extensions' the game offers. */
const TABLE_COLUMNS: ReadonlySet<string> = new Set(["name", "version", "author", "endorsed"]);

const renderView = (
  defaultShown: readonly string[] = NO_DEFAULTS,
  columnIds: ReadonlySet<string> = TABLE_COLUMNS,
) => {
  const store = makeModsTableStore();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <Provider store={store}>{children}</Provider>
  );

  return renderHook(() => useModsTableView({ mods: {}, defaultShown, columnIds }), { wrapper })
    .result;
};

/** The properties of each analytics event sent with this name, in order. */
const sent = (eventName: string) =>
  emit.mock.calls
    .filter(
      ([channel, event]) =>
        channel === "analytics-track-mixpanel-event" && event.eventName === eventName,
    )
    .map(([, event]) => event.properties);

const STARDEW = VortexGameId("stardewvalley");
const SKYRIM = VortexGameId("skyrimse");

interface IRenderInGameOptions {
  /** The active game. */
  gameId: VortexGameId;
  /** The views as saved; unset, as they come. */
  views?: IModsTableViewsState;
}

/** The view hook in a game, with the store, to read what the views saved. */
const renderInGame = ({ gameId, views }: IRenderInGameOptions) => {
  const store = makeModsTableStore({ gameId, ...(views && { views }) });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <Provider store={store}>{children}</Provider>
  );
  const { result } = renderHook(
    () => useModsTableView({ mods: {}, defaultShown: NO_DEFAULTS, columnIds: TABLE_COLUMNS }),
    { wrapper },
  );

  return { result, saved: () => store.getState().settings.modsTableViews };
};

// --- Tests ---

describe("useModsTableView", () => {
  beforeEach(() => {
    emit.mockReset();
  });

  // Extensions' columns, which say for themselves whether they start shown.
  describe("columns shown by default", () => {
    const EXTENSION_COLUMNS = ["endorsed"];

    it("shows them in every view, the user's own too, and the view's own choice of the rest", () => {
      const result = renderView(EXTENSION_COLUMNS);

      expect(result.current.isColumnShown("endorsed")).toBe(true);
      expect(result.current.isColumnShown("author")).toBe(false);

      act(() => result.current.select("status"));
      expect(result.current.isColumnShown("endorsed")).toBe(true);

      act(() => result.current.addView("Mine", "picker"));
      expect(result.current.isColumnShown("endorsed")).toBe(true);
    });

    it("hides one the user hides, offering a reset that shows it again", () => {
      const result = renderView(EXTENSION_COLUMNS);

      act(() => result.current.setColumnVisible("endorsed", false));
      expect(result.current.isColumnShown("endorsed")).toBe(false);
      expect(result.current.canReset).toBe(true);

      act(() => result.current.reset("panel"));
      expect(result.current.isColumnShown("endorsed")).toBe(true);
      expect(result.current.canReset).toBe(false);
    });

    it("doesn't offer a reset for one the user shows that was already shown", () => {
      const result = renderView(EXTENSION_COLUMNS);

      act(() => result.current.setColumnVisible("endorsed", true));

      expect(result.current.canReset).toBe(false);
    });
  });

  // As an extension's column, such as Dependencies, is offered for some games and not others.
  describe("a column the table doesn't have", () => {
    const storeWrapper = () => {
      const store = makeModsTableStore();
      return ({ children }: { children: ReactNode }) => (
        <Provider store={store}>{children}</Provider>
      );
    };

    it("doesn't offer a reset for the user's choice of it", () => {
      const wrapper = storeWrapper();
      let columnIds: ReadonlySet<string> = new Set([...TABLE_COLUMNS, "dependencies"]);
      const { result, rerender } = renderHook(
        () => useModsTableView({ mods: {}, defaultShown: NO_DEFAULTS, columnIds }),
        {
          wrapper,
        },
      );
      act(() => result.current.setColumnVisible("dependencies", true));

      columnIds = TABLE_COLUMNS;
      rerender();

      expect(result.current.canReset).toBe(false);
    });

    it("keeps the user's choice of it through a reset", () => {
      const wrapper = storeWrapper();
      let columnIds: ReadonlySet<string> = new Set([...TABLE_COLUMNS, "dependencies"]);
      const { result, rerender } = renderHook(
        () => useModsTableView({ mods: {}, defaultShown: NO_DEFAULTS, columnIds }),
        {
          wrapper,
        },
      );
      act(() => result.current.setColumnVisible("dependencies", true));
      columnIds = TABLE_COLUMNS;
      rerender();

      act(() => result.current.setColumnVisible("author", true));
      act(() => result.current.reset("panel"));
      expect(result.current.isColumnShown("author")).toBe(false);

      columnIds = new Set([...TABLE_COLUMNS, "dependencies"]);
      rerender();
      expect(result.current.isColumnShown("dependencies")).toBe(true);
    });
  });

  describe("column widths", () => {
    it("keeps a column's width to the open view", () => {
      const result = renderView();

      act(() => result.current.setColumnWidths({ author: 240 }));
      expect(result.current.columnWidths).toEqual({ author: 240 });

      act(() => result.current.select("status"));
      expect(result.current.columnWidths).toEqual({});
    });

    it("keeps widths through a reset, and doesn't offer one for them alone", () => {
      const result = renderView();

      act(() => result.current.setColumnWidths({ author: 240 }));
      expect(result.current.canReset).toBe(false);

      act(() => result.current.setGrouping("author"));
      act(() => result.current.reset("panel"));

      expect(result.current.grouping).toBe("none");
      expect(result.current.columnWidths).toEqual({ author: 240 });
    });
  });

  describe("sort", () => {
    const BY_VERSION = { columnId: "version", direction: "descending" } as const;

    it("starts every view sorted by name, A to Z", () => {
      const result = renderView();

      expect(result.current.sort).toEqual(BY_NAME);
    });

    it("keeps a sort to its view, without offering a reset for it", () => {
      const result = renderView();

      act(() => result.current.setSort(BY_VERSION));
      expect(result.current.sort).toEqual(BY_VERSION);
      expect(result.current.canReset).toBe(false);

      act(() => result.current.select("status"));
      expect(result.current.sort).toEqual(BY_NAME);

      act(() => result.current.select("all"));
      expect(result.current.sort).toEqual(BY_VERSION);
    });

    it("keeps a sort through a reset, as it keeps widths", () => {
      const result = renderView();
      act(() => result.current.setSort(BY_VERSION));
      act(() => result.current.setGrouping("author"));

      act(() => result.current.reset("edited_strip"));

      expect(result.current.grouping).toBe("none");
      expect(result.current.sort).toEqual(BY_VERSION);
      expect(result.current.canReset).toBe(false);
    });
  });

  describe("collapsed groups", () => {
    it("starts every view with none collapsed", () => {
      const result = renderView();

      expect(result.current.collapsed).toEqual([]);
    });

    it("keeps them to their view, without offering a reset for them", () => {
      const result = renderView();

      act(() => result.current.setCollapsed(["author:a", "author:b"]));
      expect(result.current.collapsed).toEqual(["author:a", "author:b"]);
      expect(result.current.canReset).toBe(false);
      expect(result.current.isEdited).toBe(false);

      act(() => result.current.select("status"));
      expect(result.current.collapsed).toEqual([]);

      act(() => result.current.select("all"));
      expect(result.current.collapsed).toEqual(["author:a", "author:b"]);
    });

    it("keeps them through a reset, as it keeps the sort", () => {
      const result = renderView();
      act(() => result.current.setGrouping("author"));
      act(() => result.current.setCollapsed(["author:a"]));

      act(() => result.current.reset("edited_strip"));

      expect(result.current.collapsed).toEqual(["author:a"]);
    });
  });

  describe("a new view", () => {
    it("makes it from what's showing, leaving the view it came from edited", () => {
      const result = renderView();
      const sort = { columnId: "version", direction: "descending" } as const;
      act(() => result.current.setGrouping("author"));
      act(() => result.current.setColumnVisible("version", false));
      act(() => result.current.setSort(sort));
      act(() => result.current.setColumnWidths({ name: 300 }));
      act(() => result.current.setCollapsed(["author:a"]));

      act(() => result.current.addView("Mine", "edited_strip"));

      expect(result.current.view.label).toBe("Mine");
      expect(result.current.grouping).toBe("author");
      expect(result.current.isColumnShown("version")).toBe(false);
      expect(result.current.sort).toEqual(sort);
      expect(result.current.columnWidths).toEqual({ name: 300 });
      expect(result.current.collapsed).toEqual(["author:a"]);

      act(() => result.current.select("all"));
      expect(result.current.canReset).toBe(true);
    });
  });

  describe("filters", () => {
    it("starts every view unfiltered and unedited", () => {
      const result = renderView();

      expect(result.current.filters).toEqual({
        status: [],
        update: "all",
        category: [],
        collection: [],
      });
      expect(result.current.isEdited).toBe(false);
    });

    it("reads a view saved before filters as unfiltered and unedited", () => {
      const store = makeModsTableStore({
        views: { changes: { all: { columns: { version: false } } }, custom: [] },
      });
      const wrapper = ({ children }: { children: ReactNode }) => (
        <Provider store={store}>{children}</Provider>
      );
      const { result } = renderHook(
        () => useModsTableView({ mods: {}, defaultShown: NO_DEFAULTS, columnIds: TABLE_COLUMNS }),
        {
          wrapper,
        },
      );

      expect(result.current.filters).toEqual({
        status: [],
        update: "all",
        category: [],
        collection: [],
      });
      expect(result.current.isEdited).toBe(false);
    });

    it("reads a view saved before the update filter as showing every update status", () => {
      const store = makeModsTableStore({
        views: { changes: { all: { filters: { status: ["enabled"] } } }, custom: [] },
      });
      const wrapper = ({ children }: { children: ReactNode }) => (
        <Provider store={store}>{children}</Provider>
      );
      const { result } = renderHook(
        () => useModsTableView({ mods: {}, defaultShown: NO_DEFAULTS, columnIds: TABLE_COLUMNS }),
        { wrapper },
      );

      expect(result.current.filters).toEqual({
        status: ["enabled"],
        update: "all",
        category: [],
        collection: [],
      });
      expect(result.current.changedFilters).toEqual(["status"]);
    });

    it("edits a built-in view by its update status, which a reset puts back", () => {
      const result = renderView();

      act(() => result.current.setFilters({ update: "available" }));
      expect(result.current.filters).toEqual({
        status: [],
        update: "available",
        category: [],
        collection: [],
      });
      expect(result.current.changedFilters).toEqual(["update"]);

      act(() => result.current.resetFilters("filter_menu", ["update"]));
      expect(result.current.filters).toEqual({
        status: [],
        update: "all",
        category: [],
        collection: [],
      });
      expect(result.current.isEdited).toBe(false);
    });

    it("keeps filters to their view, editing a built-in one", () => {
      const result = renderView();

      act(() => result.current.setFilters({ status: ["enabled"] }));
      expect(result.current.filters).toEqual({
        status: ["enabled"],
        update: "all",
        category: [],
        collection: [],
      });
      expect(result.current.changedFilters).toEqual(["status"]);
      expect(result.current.isEdited).toBe(true);
      expect(result.current.canReset).toBe(false);

      act(() => result.current.select("status"));
      expect(result.current.filters).toEqual({
        status: [],
        update: "all",
        category: [],
        collection: [],
      });
    });

    it("puts filters back from a reset, keeping the grouping", () => {
      const result = renderView();
      act(() => result.current.setGrouping("author"));
      act(() => result.current.setFilters({ status: ["enabled"] }));

      act(() => result.current.resetFilters("edited_strip"));

      expect(result.current.filters).toEqual({
        status: [],
        update: "all",
        category: [],
        collection: [],
      });
      expect(result.current.isEdited).toBe(false);
      expect(result.current.grouping).toBe("author");
    });

    it("moves a built-in view's filters into a new view, as Browse does", () => {
      const result = renderView();
      act(() => result.current.setFilters({ status: ["disabled"] }));

      act(() => result.current.addView("Mine", "edited_strip"));
      expect(result.current.filters).toEqual({
        status: ["disabled"],
        update: "all",
        category: [],
        collection: [],
      });

      act(() => result.current.select("all"));
      expect(result.current.filters).toEqual({
        status: [],
        update: "all",
        category: [],
        collection: [],
      });
      expect(result.current.isEdited).toBe(false);
    });
  });

  describe.each(["category", "collection"] as const)("%s, per game", (key) => {
    it("opens a view saved without one with none ticked, unedited", () => {
      const { result } = renderInGame({
        gameId: STARDEW,
        views: { changes: { all: { filters: { status: ["enabled"] } } }, custom: [] },
      });

      expect(result.current.filters[key]).toEqual([]);
      expect(result.current.changedFilters).not.toContain(key);
    });

    it("keeps each game's ticked ids apart", () => {
      const stardew = renderInGame({ gameId: STARDEW });
      act(() => stardew.result.current.setFilters({ [key]: ["1"] }));

      const skyrim = renderInGame({ gameId: SKYRIM, views: stardew.saved() });
      expect(skyrim.result.current.filters[key]).toEqual([]);
      expect(skyrim.result.current.isEdited).toBe(false);

      const back = renderInGame({ gameId: STARDEW, views: skyrim.saved() });
      expect(back.result.current.filters[key]).toEqual(["1"]);
      expect(back.result.current.isEdited).toBe(true);
    });

    it("resets it for the active game only", () => {
      const stardew = renderInGame({ gameId: STARDEW });
      act(() => stardew.result.current.setFilters({ [key]: ["1"] }));
      const skyrim = renderInGame({ gameId: SKYRIM, views: stardew.saved() });
      act(() => skyrim.result.current.setFilters({ [key]: ["7"] }));

      const reset = renderInGame({ gameId: STARDEW, views: skyrim.saved() });
      act(() => reset.result.current.resetFilters("filter_menu", [key]));
      expect(reset.result.current.filters[key]).toEqual([]);

      const after = renderInGame({ gameId: SKYRIM, views: reset.saved() });
      expect(after.result.current.filters[key]).toEqual(["7"]);
    });

    it("keeps other games' ids when every filter is reset", () => {
      const stardew = renderInGame({ gameId: STARDEW });
      act(() => stardew.result.current.setFilters({ [key]: ["1"] }));
      const skyrim = renderInGame({ gameId: SKYRIM, views: stardew.saved() });
      act(() => skyrim.result.current.setFilters({ [key]: ["7"], status: ["enabled"] }));
      act(() => skyrim.result.current.resetFilters("edited_strip", undefined));

      const back = renderInGame({ gameId: STARDEW, views: skyrim.saved() });
      expect(back.result.current.filters[key]).toEqual(["1"]);
    });

    it("gives a new view the open view's ids for every game", () => {
      const stardew = renderInGame({ gameId: STARDEW });
      act(() => stardew.result.current.setFilters({ [key]: ["1"] }));
      const skyrim = renderInGame({ gameId: SKYRIM, views: stardew.saved() });
      act(() => skyrim.result.current.setFilters({ [key]: ["7"] }));
      act(() => skyrim.result.current.addView("Mine", "edited_strip"));
      expect(skyrim.result.current.filters[key]).toEqual(["7"]);

      const back = renderInGame({ gameId: STARDEW, views: skyrim.saved() });
      expect(back.result.current.filters[key]).toEqual(["1"]);
    });

    it("leaves the built-in view's other games' ids when a new view is made from it", () => {
      const stardew = renderInGame({ gameId: STARDEW });
      act(() => stardew.result.current.setFilters({ [key]: ["1"] }));
      const skyrim = renderInGame({ gameId: SKYRIM, views: stardew.saved() });
      act(() => skyrim.result.current.setFilters({ [key]: ["7"] }));
      act(() => skyrim.result.current.addView("Mine", "edited_strip"));
      act(() => skyrim.result.current.select("all"));

      expect(skyrim.result.current.filters[key]).toEqual([]);
      const back = renderInGame({ gameId: STARDEW, views: skyrim.saved() });
      expect(back.result.current.filters[key]).toEqual(["1"]);
    });
  });

  describe("a view of the user's own", () => {
    const MINE = "custom-mine";

    /** A view of the user's own, open, saved with Enabled ticked and Stardew's category 1. */
    const SAVED: IModsTableViewsState = {
      selected: MINE,
      changes: {
        [MINE]: { filters: { status: ["enabled"], category: { [STARDEW]: ["1"] } } },
      },
      custom: [{ id: MINE, name: "Mine" }],
    };

    it("opens as it saved it, unedited", () => {
      const { result } = renderInGame({ gameId: STARDEW, views: SAVED });

      expect(result.current.filters.status).toEqual(["enabled"]);
      expect(result.current.filters.category).toEqual(["1"]);
      expect(result.current.isEdited).toBe(false);
    });

    it("shows a filter change as an edit, keeping what it saved", () => {
      const { result, saved } = renderInGame({ gameId: STARDEW, views: SAVED });

      act(() => result.current.setFilters({ status: ["disabled"] }));

      expect(result.current.filters.status).toEqual(["disabled"]);
      expect(result.current.changedFilters).toEqual(["status"]);
      expect(saved().changes[MINE].filters?.status).toEqual(["enabled"]);
    });

    it("keeps its edits while another view is open", () => {
      const { result } = renderInGame({ gameId: STARDEW, views: SAVED });
      act(() => result.current.setFilters({ status: ["disabled"] }));

      act(() => result.current.select("all"));
      act(() => result.current.select(MINE));

      expect(result.current.filters.status).toEqual(["disabled"]);
      expect(result.current.isEdited).toBe(true);
    });

    it("clears its edits, back to what it saved", () => {
      const { result, saved } = renderInGame({ gameId: STARDEW, views: SAVED });
      act(() => result.current.setFilters({ status: ["disabled"], category: ["2"] }));

      act(() => result.current.resetFilters("edited_strip", undefined));

      expect(result.current.filters.status).toEqual(["enabled"]);
      expect(result.current.filters.category).toEqual(["1"]);
      expect(result.current.isEdited).toBe(false);
      expect(saved().changes[MINE].unsaved).toBeUndefined();
      expect(sent("app_mods_table_view_changes_cleared")).toEqual([{ source: "edited_strip" }]);
      expect(sent("app_mods_table_view_changed")).toEqual([]);
    });

    it("clears one filter's edit from the Filter menu, keeping the others", () => {
      const { result } = renderInGame({ gameId: STARDEW, views: SAVED });
      act(() => result.current.setFilters({ status: ["disabled"], category: ["2"] }));

      act(() => result.current.resetFilters("filter_menu", ["category"]));

      expect(result.current.filters.category).toEqual(["1"]);
      expect(result.current.changedFilters).toEqual(["status"]);
    });

    it("saves its edits when updated", () => {
      const { result, saved } = renderInGame({ gameId: STARDEW, views: SAVED });
      act(() => result.current.setFilters({ status: ["disabled"], category: ["2"] }));

      act(() => result.current.updateView("edited_strip"));

      expect(result.current.filters.status).toEqual(["disabled"]);
      expect(result.current.filters.category).toEqual(["2"]);
      expect(result.current.isEdited).toBe(false);
      expect(saved().changes[MINE].unsaved).toBeUndefined();
      expect(sent("app_mods_table_view_updated")).toEqual([{ source: "edited_strip" }]);
    });

    it("updates and clears the active game's categories alone", () => {
      const skyrim = renderInGame({ gameId: SKYRIM, views: SAVED });
      act(() => skyrim.result.current.setFilters({ category: ["7"] }));
      const stardew = renderInGame({ gameId: STARDEW, views: skyrim.saved() });
      act(() => stardew.result.current.setFilters({ category: ["2"] }));

      act(() => stardew.result.current.updateView("edited_strip"));
      const back = renderInGame({ gameId: SKYRIM, views: stardew.saved() });
      expect(back.result.current.filters.category).toEqual(["7"]);
      expect(back.result.current.isEdited).toBe(true);

      act(() => back.result.current.resetFilters("edited_strip", undefined));
      const after = renderInGame({ gameId: STARDEW, views: back.saved() });
      expect(back.result.current.filters.category).toEqual([]);
      expect(after.result.current.filters.category).toEqual(["2"]);
    });

    it("gives a new view made from it its edits, and clears them from it", () => {
      const { result } = renderInGame({ gameId: STARDEW, views: SAVED });
      act(() => result.current.setFilters({ status: ["disabled"] }));

      act(() => result.current.addView("Mine too", "picker"));
      expect(result.current.filters.status).toEqual(["disabled"]);
      expect(result.current.filters.category).toEqual(["1"]);

      act(() => result.current.select(MINE));
      expect(result.current.filters.status).toEqual(["enabled"]);
      expect(result.current.isEdited).toBe(false);
    });
  });

  describe("no view selected", () => {
    const MINE = "custom-mine";

    /** A view of the user's own, open, saved with Enabled ticked, and Disabled ticked since. */
    const EDITED: IModsTableViewsState = {
      selected: MINE,
      changes: {
        [MINE]: {
          filters: { status: ["enabled"] },
          unsaved: { status: ["disabled"] },
          grouping: "category",
          sort: { columnId: "version", direction: "descending" },
        },
      },
      custom: [{ id: MINE, name: "Mine" }],
    };

    it("shows what it's asked over no filters, looking as the open view did, unedited", () => {
      const { result } = renderInGame({ gameId: STARDEW, views: EDITED });

      act(() => result.current.showUnselected({ filters: { collection: ["gate"] } }));

      expect(result.current.selectedViewId).toBeUndefined();
      expect(result.current.filters).toEqual({
        status: [],
        update: "all",
        category: [],
        collection: ["gate"],
      });
      expect(result.current.grouping).toBe("category");
      expect(result.current.sort).toEqual({ columnId: "version", direction: "descending" });
      expect(result.current.isEdited).toBe(false);
    });

    it("saves nothing to the view it came from, which picking it shows as it was left", () => {
      const { result, saved } = renderInGame({ gameId: STARDEW, views: EDITED });
      act(() => result.current.showUnselected({ filters: {} }));

      act(() => result.current.setFilters({ update: "available" }));
      act(() => result.current.setSort({ columnId: "name", direction: "ascending" }));
      act(() => result.current.setGrouping("none"));
      expect(saved().changes[MINE]).toEqual(EDITED.changes[MINE]);

      act(() => result.current.select(MINE));
      expect(result.current.selectedViewId).toBe(MINE);
      expect(result.current.filters.status).toEqual(["disabled"]);
      expect(result.current.filters.update).toBe("all");
      expect(result.current.grouping).toBe("category");
      expect(result.current.changedFilters).toEqual(["status"]);
    });

    it("keeps a built-in view's filter changes", () => {
      const { result } = renderInGame({ gameId: STARDEW });
      act(() => result.current.setFilters({ status: ["disabled"] }));

      act(() => result.current.showUnselected({ filters: {} }));
      expect(result.current.filters.status).toEqual([]);

      act(() => result.current.select("all"));
      expect(result.current.filters.status).toEqual(["disabled"]);
      expect(result.current.isEdited).toBe(true);
    });

    it("saves what's shown as a new view, leaving the view it came from as it was", () => {
      const { result, saved } = renderInGame({ gameId: STARDEW, views: EDITED });
      act(() => result.current.showUnselected({ filters: { collection: ["gate"] } }));

      act(() => result.current.addView("Gate", "picker"));

      expect(result.current.selectedViewId).not.toBe(MINE);
      expect(result.current.selectedViewId).toBeDefined();
      expect(result.current.filters.collection).toEqual(["gate"]);
      expect(result.current.filters.status).toEqual([]);
      expect(saved().changes[MINE]).toEqual(EDITED.changes[MINE]);
    });

    it("opens the group it's asked to", () => {
      const { result } = renderInGame({
        gameId: STARDEW,
        views: { ...EDITED, changes: { [MINE]: { collapsed: ["gate", "moat"] } } },
      });

      act(() => result.current.showUnselected({ filters: {}, expand: "gate" }));

      expect(result.current.collapsed).toEqual(["moat"]);
    });

    it("reports only the filters it's told the user chose", () => {
      const { result } = renderInGame({ gameId: STARDEW });

      act(() => result.current.showUnselected({ filters: { status: ["enabled"] } }));
      act(() =>
        result.current.showUnselected({ filters: { collection: ["gate"] }, track: ["collection"] }),
      );

      expect(sent("app_mods_table_filter_changed")).toEqual([]);
      expect(sent("app_mods_table_collection_filter_changed")).toEqual([
        { count: 1, no_collection: false },
      ]);
    });
  });

  describe("analytics for per-game filters", () => {
    it("reports how many categories are ticked, and whether No category is, never which", () => {
      const { result } = renderInGame({ gameId: STARDEW });
      act(() => result.current.setFilters({ category: ["1"] }));
      act(() => result.current.setFilters({ category: ["1", NO_CATEGORY] }));

      expect(sent("app_mods_table_category_filter_changed")).toEqual([
        { count: 1, no_category: false },
        { count: 2, no_category: true },
      ]);
    });

    it("reports how many collections are ticked, and whether Not in a collection is, never which", () => {
      const { result } = renderInGame({ gameId: STARDEW });
      act(() => result.current.setFilters({ collection: ["sovngarde"] }));
      act(() => result.current.setFilters({ collection: ["sovngarde", NO_COLLECTION] }));

      expect(sent("app_mods_table_collection_filter_changed")).toEqual([
        { count: 1, no_collection: false },
        { count: 2, no_collection: true },
      ]);
    });

    it("reports only the filters it's told the user chose, not others the change clears", () => {
      const { result } = renderInGame({ gameId: STARDEW });
      act(() => result.current.setFilters({ status: ["enabled"], category: ["1"] }));
      act(() =>
        result.current.setFilters(
          { status: [], category: [], collection: ["sovngarde"] },
          { track: ["collection"] },
        ),
      );

      expect(sent("app_mods_table_filter_changed")).toHaveLength(1);
      expect(sent("app_mods_table_category_filter_changed")).toHaveLength(1);
      expect(sent("app_mods_table_collection_filter_changed")).toEqual([
        { count: 1, no_collection: false },
      ]);
    });
  });

  describe("tracking", () => {
    it("reports a sort only when it changes", () => {
      const result = renderView();
      const byVersion = { columnId: "version", direction: "descending" } as const;

      act(() => result.current.setSort(byVersion));
      act(() => result.current.setSort(byVersion));

      expect(sent("app_mods_table_sort_changed")).toEqual([
        { column: "version", direction: "descending" },
      ]);
    });

    it("reports a filter change with every value ticked", () => {
      const result = renderView();
      act(() => result.current.setFilters({ status: ["enabled"] }));
      act(() => result.current.setFilters({ status: ["enabled", "uninstalled"] }));
      act(() => result.current.setFilters({ status: ["enabled", "uninstalled"] }));

      expect(sent("app_mods_table_filter_changed")).toEqual([
        { filter: "status", values: ["enabled"] },
        { filter: "status", values: ["enabled", "uninstalled"] },
      ]);
    });

    it("reports an update status change only when it changes", () => {
      const result = renderView();
      act(() => result.current.setFilters({ update: "current" }));
      act(() => result.current.setFilters({ update: "current" }));

      expect(sent("app_mods_table_filter_changed")).toEqual([
        { filter: "update", values: ["current"] },
      ]);
    });

    it("reports a reset with where it came from", () => {
      const result = renderView();
      act(() => result.current.setGrouping("author"));

      act(() => result.current.reset("edited_strip"));

      expect(sent("app_mods_table_view_changed")).toEqual([
        { change: "reset", source: "edited_strip" },
      ]);
    });

    it("reports a column only when it's shown or hidden", () => {
      const result = renderView();
      const [column] = result.current.view.defaults.columns;

      act(() => result.current.setColumnVisible(column, true));
      act(() => result.current.setColumnVisible(column, false));
      act(() => result.current.setColumnVisible(column, false));

      expect(sent("app_mods_table_column_toggled")).toEqual([{ column, visible: false }]);
    });

    it("reports a new view as selected, as it opens in it", () => {
      const result = renderView();

      act(() => result.current.addView("Mine", "picker"));

      expect(result.current.view.label).toBe("Mine");
      expect(sent("app_mods_table_view_changed")).toEqual([
        { change: "created", source: "picker" },
      ]);
      expect(sent("app_mods_table_view_selected")).toEqual([{ view: "custom" }]);
    });

    it("reports the first view as selected when the open one is deleted", () => {
      const result = renderView();
      const first = result.current.views[0];
      act(() => result.current.addView("Mine", "picker"));
      emit.mockReset();

      act(() => result.current.removeView(result.current.view.id));

      expect(result.current.view.id).toBe(first.id);
      expect(sent("app_mods_table_view_selected")).toEqual([{ view: first.id }]);
    });

    it("doesn't report a view as selected when one that isn't open is deleted", () => {
      const result = renderView();
      act(() => result.current.addView("Mine", "picker"));
      const mine = result.current.view.id;
      act(() => result.current.select(result.current.views[0].id));
      emit.mockReset();

      act(() => result.current.removeView(mine));

      expect(sent("app_mods_table_view_selected")).toEqual([]);
    });
  });
});

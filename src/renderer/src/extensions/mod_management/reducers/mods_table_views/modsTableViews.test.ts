import { describe, expect, it } from "vitest";

import {
  addModsTableView,
  removeModsTableView,
  renameModsTableView,
  resetModsTableView,
  selectModsTableView,
  setModsTableViewCollapsed,
  setModsTableViewColumn,
  setModsTableViewColumnWidths,
  resetModsTableViewFilters,
  resetModsTableViewUnsaved,
  setModsTableViewFilters,
  setModsTableViewUnsaved,
  setModsTableViewGrouping,
  setModsTableViewSort,
} from "../../actions/modsTableViews";
import { type IModsTableViewsState, modsTableViewsReducer } from "./modsTableViews";

const reduce = (state: IModsTableViewsState, action: { type: string; payload: unknown }) =>
  modsTableViewsReducer.reducers[action.type](state, action.payload);

const EMPTY: IModsTableViewsState = { changes: {}, custom: [] };

describe("modsTableViewsReducer", () => {
  it("opens a view", () => {
    expect(reduce(EMPTY, selectModsTableView("status")).selected).toBe("status");
  });

  it("keeps a view's grouping and columns to it", () => {
    let state = reduce(EMPTY, setModsTableViewGrouping("all", "author"));
    state = reduce(state, setModsTableViewColumn("all", "author", true));
    state = reduce(state, setModsTableViewColumn("status", "version", false));

    expect(state.changes).toEqual({
      all: { grouping: "author", columns: { author: true } },
      status: { columns: { version: false } },
    });
  });

  it("keeps a view's sort to it", () => {
    const sort = { columnId: "version", direction: "descending" } as const;
    const state = reduce(EMPTY, setModsTableViewSort("all", sort));

    expect(state.changes).toEqual({ all: { sort } });
  });

  it("keeps a view's collapsed groups to it", () => {
    let state = reduce(
      EMPTY,
      setModsTableViewCollapsed({ viewId: "all", collapsed: ["author:a"] }),
    );
    state = reduce(state, setModsTableViewCollapsed({ viewId: "status", collapsed: ["status:x"] }));
    state = reduce(state, setModsTableViewCollapsed({ viewId: "all", collapsed: [] }));

    expect(state.changes).toEqual({
      all: { collapsed: [] },
      status: { collapsed: ["status:x"] },
    });
  });

  it("forgets what changed about a view on reset, and only that view", () => {
    let state = reduce(EMPTY, setModsTableViewGrouping("all", "author"));
    state = reduce(state, setModsTableViewGrouping("status", "category"));
    state = reduce(state, resetModsTableView("all", []));

    expect(state.changes).toEqual({ status: { grouping: "category" } });
  });

  it("keeps columns' widths to their view, and forgets any that are unset", () => {
    let state = reduce(EMPTY, setModsTableViewColumnWidths("all", { author: 240, version: 200 }));
    state = reduce(state, setModsTableViewColumnWidths("status", { author: 300 }));
    state = reduce(state, setModsTableViewColumnWidths("all", { version: undefined }));

    expect(state.changes).toEqual({
      all: { widths: { author: 240 } },
      status: { widths: { author: 300 } },
    });
  });

  it("keeps a view's sort, widths and collapsed groups on reset, forgetting the rest", () => {
    const sort = { columnId: "version", direction: "descending" } as const;
    let state = reduce(EMPTY, setModsTableViewGrouping("all", "author"));
    state = reduce(state, setModsTableViewSort("all", sort));
    state = reduce(state, setModsTableViewColumn("all", "author", true));
    state = reduce(state, setModsTableViewColumnWidths("all", { author: 240 }));
    state = reduce(state, setModsTableViewCollapsed({ viewId: "all", collapsed: ["author:a"] }));
    state = reduce(state, resetModsTableView("all", ["author"]));

    expect(state.changes).toEqual({
      all: { sort, widths: { author: 240 }, collapsed: ["author:a"] },
    });
  });

  it("forgets only the given columns' choices on reset, keeping those of columns not offered", () => {
    let state = reduce(EMPTY, setModsTableViewColumn("all", "author", true));
    state = reduce(state, setModsTableViewColumn("all", "dependencies", true));
    state = reduce(state, resetModsTableView("all", ["name", "author"]));

    expect(state.changes).toEqual({ all: { columns: { dependencies: true } } });
  });

  it("adds a view of the user's own, after any others, and opens it", () => {
    let state = reduce(EMPTY, addModsTableView("custom-1", "First", {}));
    state = reduce(state, addModsTableView("custom-2", "Second", {}));

    expect(state.custom).toEqual([
      { id: "custom-1", name: "First" },
      { id: "custom-2", name: "Second" },
    ]);
    expect(state.selected).toBe("custom-2");
  });

  it("starts a view of the user's own with the changes it's made from", () => {
    const changes = {
      grouping: "author",
      columns: { version: false },
      sort: { columnId: "version", direction: "descending" } as const,
      widths: { name: 300 },
    };
    const state = reduce(EMPTY, addModsTableView("custom-1", "First", changes));

    expect(state.changes).toEqual({ "custom-1": changes });
  });

  it("renames a view of the user's own", () => {
    const state = reduce(
      reduce(EMPTY, addModsTableView("custom-1", "First", {})),
      renameModsTableView("custom-1", "Renamed"),
    );

    expect(state.custom).toEqual([{ id: "custom-1", name: "Renamed" }]);
  });

  it("deletes a view of the user's own with its changes, back to the first view if it was open", () => {
    let state = reduce(EMPTY, addModsTableView("custom-1", "First", {}));
    state = reduce(state, setModsTableViewGrouping("custom-1", "author"));
    state = reduce(state, removeModsTableView("custom-1"));

    expect(state).toEqual({ selected: undefined, changes: {}, custom: [] });
  });

  it("keeps a view's unsaved filters apart from those it saved", () => {
    const saved = reduce(EMPTY, setModsTableViewFilters("mine", { status: ["enabled"] }));
    const state = reduce(
      saved,
      setModsTableViewUnsaved({ viewId: "mine", filters: { status: ["disabled"] } }),
    );

    expect(state.changes.mine).toEqual({
      filters: { status: ["enabled"] },
      unsaved: { status: ["disabled"] },
    });
  });

  it("drops the given unsaved filters, keeping the others and those saved", () => {
    const state = [
      setModsTableViewFilters("mine", { status: ["enabled"] }),
      setModsTableViewUnsaved({
        viewId: "mine",
        filters: { status: ["disabled"], update: "available" },
      }),
      resetModsTableViewUnsaved({ viewId: "mine", keys: ["status"] }),
    ].reduce(reduce, EMPTY);

    expect(state.changes.mine).toEqual({
      filters: { status: ["enabled"] },
      unsaved: { update: "available" },
    });
  });

  it("forgets the unsaved filters once all are dropped", () => {
    const state = [
      setModsTableViewFilters("mine", { status: ["enabled"] }),
      setModsTableViewUnsaved({ viewId: "mine", filters: { status: ["disabled"] } }),
      resetModsTableViewUnsaved({ viewId: "mine", keys: undefined }),
    ].reduce(reduce, EMPTY);

    expect(state.changes.mine).toEqual({ filters: { status: ["enabled"] } });
  });

  it("resets a view's filters without touching its unsaved ones", () => {
    const state = [
      setModsTableViewFilters("mine", { status: ["enabled"] }),
      setModsTableViewUnsaved({ viewId: "mine", filters: { status: ["disabled"] } }),
      resetModsTableViewFilters("mine", undefined),
    ].reduce(reduce, EMPTY);

    expect(state.changes.mine).toEqual({ unsaved: { status: ["disabled"] } });
  });
});

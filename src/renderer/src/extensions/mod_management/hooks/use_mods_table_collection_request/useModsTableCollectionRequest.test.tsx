import { act, renderHook } from "@testing-library/react";
import { VortexModId } from "@vortex/shared";
import React, { type ReactNode } from "react";
import { Provider } from "react-redux";
import { describe, expect, it, vi } from "vitest";

import { makeModsTableStore } from "@/test-utils/modsTableStore";

import { showModsTableCollection } from "../../actions/session";
import {
  type IModsTableFilters,
  NO_MODS_TABLE_FILTERS,
} from "../../util/mods_table_filters/modsTableFilters";
import type { ISetFiltersOptions } from "../use_mods_table_view/useModsTableView.hook";
import { useModsTableCollectionRequest } from "./useModsTableCollectionRequest.hook";

const render = (collapsed: string[] = []) => {
  const store = makeModsTableStore();
  const setFilters =
    vi.fn<(change: Partial<IModsTableFilters>, options?: ISetFiltersOptions) => void>();
  const setSearch = vi.fn<(search: string) => void>();
  const setCollapsed = vi.fn<(collapsed: string[]) => void>();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <Provider store={store}>{children}</Provider>
  );
  renderHook(
    () => useModsTableCollectionRequest({ setFilters, setSearch, collapsed, setCollapsed }),
    { wrapper },
  );

  return {
    store,
    setFilters,
    setSearch,
    setCollapsed,
    request: () => store.getState().session.mods.shownCollectionId,
  };
};

describe("useModsTableCollectionRequest", () => {
  it("shows only the collection's mods, clearing the other filters and the search", () => {
    const { store, setFilters, setSearch, setCollapsed } = render();

    act(() => {
      store.dispatch(showModsTableCollection(VortexModId("gate")));
    });

    expect(setFilters).toHaveBeenCalledExactlyOnceWith(
      { ...NO_MODS_TABLE_FILTERS, collection: ["gate"] },
      { track: ["collection"] },
    );
    expect(setSearch).toHaveBeenCalledExactlyOnceWith("");
    expect(setCollapsed).not.toHaveBeenCalled();
  });

  it("opens the collection's group where the view has it collapsed, keeping the others", () => {
    const { store, setCollapsed } = render(["gate", "moat"]);

    act(() => {
      store.dispatch(showModsTableCollection(VortexModId("gate")));
    });

    expect(setCollapsed).toHaveBeenCalledExactlyOnceWith(["moat"]);
  });

  it("drops the request once it's answered, so the same collection can be asked for again", () => {
    const { store, setFilters, request } = render();

    act(() => {
      store.dispatch(showModsTableCollection(VortexModId("gate")));
    });
    expect(request()).toBeUndefined();

    act(() => {
      store.dispatch(showModsTableCollection(VortexModId("gate")));
    });
    expect(setFilters).toHaveBeenCalledTimes(2);
  });

  it("does nothing while nothing is asked for", () => {
    const { setFilters, setSearch } = render();

    expect(setFilters).not.toHaveBeenCalled();
    expect(setSearch).not.toHaveBeenCalled();
  });
});

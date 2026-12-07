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
import { useModsTableCollectionRequest } from "./useModsTableCollectionRequest.hook";

const render = () => {
  const store = makeModsTableStore();
  const setFilters = vi.fn<(change: Partial<IModsTableFilters>) => void>();
  const setSearch = vi.fn<(search: string) => void>();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <Provider store={store}>{children}</Provider>
  );
  renderHook(() => useModsTableCollectionRequest({ setFilters, setSearch }), { wrapper });

  return {
    store,
    setFilters,
    setSearch,
    request: () => store.getState().session.mods.shownCollectionId,
  };
};

describe("useModsTableCollectionRequest", () => {
  it("shows only the collection's mods, clearing the other filters and the search", () => {
    const { store, setFilters, setSearch } = render();

    act(() => {
      store.dispatch(showModsTableCollection(VortexModId("gate")));
    });

    expect(setFilters).toHaveBeenCalledExactlyOnceWith({
      ...NO_MODS_TABLE_FILTERS,
      collection: ["gate"],
    });
    expect(setSearch).toHaveBeenCalledExactlyOnceWith("");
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

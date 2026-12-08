import { act, renderHook } from "@testing-library/react";
import { VortexModId } from "@vortex/shared";
import React, { type ReactNode } from "react";
import { Provider } from "react-redux";
import { describe, expect, it, vi } from "vitest";

import { makeModsTableStore } from "@/test-utils/modsTableStore";

import { showModsTableCollection } from "../../actions/session";
import type { IShowUnselectedOptions } from "../use_mods_table_view/useModsTableView.hook";
import { useModsTableCollectionRequest } from "./useModsTableCollectionRequest.hook";

const render = () => {
  const store = makeModsTableStore();
  const showUnselected = vi.fn<(options: IShowUnselectedOptions) => void>();
  const setSearch = vi.fn<(search: string) => void>();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <Provider store={store}>{children}</Provider>
  );
  renderHook(() => useModsTableCollectionRequest({ showUnselected, setSearch }), { wrapper });

  return {
    store,
    showUnselected,
    setSearch,
    request: () => store.getState().session.mods.shownCollectionId,
  };
};

describe("useModsTableCollectionRequest", () => {
  it("shows only the collection's mods with no view selected, opening its group and clearing the search", () => {
    const { store, showUnselected, setSearch } = render();

    act(() => {
      store.dispatch(showModsTableCollection(VortexModId("gate")));
    });

    expect(showUnselected).toHaveBeenCalledExactlyOnceWith({
      filters: { collection: ["gate"] },
      track: ["collection"],
      expand: "gate",
    });
    expect(setSearch).toHaveBeenCalledExactlyOnceWith("");
  });

  it("drops the request once it's answered, so the same collection can be asked for again", () => {
    const { store, showUnselected, request } = render();

    act(() => {
      store.dispatch(showModsTableCollection(VortexModId("gate")));
    });
    expect(request()).toBeUndefined();

    act(() => {
      store.dispatch(showModsTableCollection(VortexModId("gate")));
    });
    expect(showUnselected).toHaveBeenCalledTimes(2);
  });

  it("does nothing while nothing is asked for", () => {
    const { showUnselected, setSearch } = render();

    expect(showUnselected).not.toHaveBeenCalled();
    expect(setSearch).not.toHaveBeenCalled();
  });
});

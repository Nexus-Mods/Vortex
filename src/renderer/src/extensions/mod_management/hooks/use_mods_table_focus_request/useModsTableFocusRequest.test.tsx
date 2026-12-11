import { act, renderHook } from "@testing-library/react";
import { VortexModId } from "@vortex/shared";
import React, { type ReactNode } from "react";
import { Provider } from "react-redux";
import { describe, expect, it, vi } from "vitest";

import { makeModsTableStore } from "@/test-utils/modsTableStore";

import type { IModRow } from "../../util/mods_table_views/modsTableViews";
import { useModsTableFocusRequest } from "./useModsTableFocusRequest.hook";

// --- Helpers ---

const row = (id: string) => ({ mod: { id } }) as IModRow;

const render = ({
  focusedModId,
  rows = [],
  search = "",
  hidden = [],
}: {
  focusedModId?: string;
  rows?: IModRow[];
  search?: string;
  hidden?: string[];
}) => {
  const store = makeModsTableStore({
    focusedModId: focusedModId === undefined ? undefined : VortexModId(focusedModId),
  });
  const setSearch = vi.fn();
  const clearFilters = vi.fn();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <Provider store={store}>{children}</Provider>
  );
  const hook = renderHook(
    () =>
      useModsTableFocusRequest({
        rows,
        search,
        setSearch,
        isFilteredOut: (modId) => hidden.includes(modId),
        clearFilters,
      }),
    {
      wrapper,
    },
  );

  return {
    ...hook,
    store,
    setSearch,
    clearFilters,
    requestedMod: () => store.getState().session.mods.focusedModId,
  };
};

// --- Tests ---

describe("useModsTableFocusRequest", () => {
  describe("for a mod", () => {
    it("returns the mod asked for, and drops it once shown", () => {
      const { result, requestedMod } = render({
        focusedModId: "skyui",
        rows: [row("skyui")],
      });

      expect(result.current.focusModId).toBe("skyui");

      act(() => result.current.onModFocused());

      expect(requestedMod()).toBeUndefined();
    });

    it("clears a search once for a new request", () => {
      const { setSearch } = render({
        focusedModId: "skyui",
        rows: [row("skyui")],
        search: "skse",
      });

      expect(setSearch).toHaveBeenCalledWith("");
    });

    it("clears the filters for a mod they hide, keeping the request", () => {
      const { clearFilters, requestedMod } = render({
        focusedModId: "skyui",
        rows: [row("skyui")],
        hidden: ["skyui"],
      });

      expect(clearFilters).toHaveBeenCalledOnce();
      expect(requestedMod()).toBe("skyui");
    });

    it("leaves the filters for a mod they show", () => {
      const { clearFilters } = render({
        focusedModId: "skyui",
        rows: [row("skyui")],
      });

      expect(clearFilters).not.toHaveBeenCalled();
    });

    it("drops a request for a mod the table doesn't have", () => {
      const { requestedMod } = render({
        focusedModId: "skyui",
        rows: [row("skse")],
      });

      expect(requestedMod()).toBeUndefined();
    });
  });
});

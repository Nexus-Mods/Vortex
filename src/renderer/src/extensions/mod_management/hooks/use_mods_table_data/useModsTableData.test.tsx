import { act, renderHook, waitFor } from "@testing-library/react";
import React, { type ReactNode } from "react";
import { Provider } from "react-redux";
import { describe, expect, it, vi } from "vitest";

import { makeModsTableStore, MODS_TABLE_TEST_GAME } from "@/test-utils/modsTableStore";

const mocks = vi.hoisted(() => ({
  filterModInfo: vi.fn<(input: unknown, modPath: string | undefined) => Promise<object>>(() =>
    Promise.resolve({}),
  ),
}));

// The attribute extractors an extension registers, which may take a while.
vi.mock("../../util/filterModInfo", () => ({ default: mocks.filterModInfo }));

import { addMod } from "../../actions/mods";
import type { IMod } from "../../types/IMod";
import { useModsTableData } from "./useModsTableData.hook";

const renderData = (enabled: boolean, options: Parameters<typeof makeModsTableStore>[0]) => {
  const store = makeModsTableStore(options);
  const wrapper = ({ children }: { children: ReactNode }) => (
    <Provider store={store}>{children}</Provider>
  );
  return { store, result: renderHook(() => useModsTableData(enabled), { wrapper }).result };
};

describe("useModsTableData", () => {
  it("lists the game's mods with their state in the profile", () => {
    const { result } = renderData(true, {
      mods: { a: { id: "a", type: "", state: "installed", attributes: {} } },
      modState: { a: { enabled: true } },
    });

    expect(result.current?.primaryMods.a.enabled).toBe(true);
  });

  it("lists a download that isn't installed once its details are worked out", async () => {
    const { result } = renderData(true, {
      downloads: {
        d: { id: "d", state: "finished", game: [MODS_TABLE_TEST_GAME], modInfo: {}, fileTime: 5 },
      },
    });

    await waitFor(() => expect(result.current?.primaryMods.d?.state).toBe("downloaded"));
  });

  it("builds nothing while the new table isn't shown", () => {
    const { result } = renderData(false, {
      mods: { a: { id: "a", type: "", state: "installed", attributes: {} } },
    });

    expect(result.current).toBeUndefined();
  });

  it("keeps the details it found though the mods change while it works them out", async () => {
    const extraction = Promise.withResolvers<object>();
    mocks.filterModInfo.mockImplementationOnce(() => extraction.promise);
    const { store, result } = renderData(true, {
      downloads: {
        d: { id: "d", state: "finished", game: [MODS_TABLE_TEST_GAME], modInfo: {}, fileTime: 5 },
      },
    });

    act(() => {
      store.dispatch(
        addMod(MODS_TABLE_TEST_GAME, {
          id: "a",
          type: "",
          state: "installed",
          attributes: {},
        } as unknown as IMod),
      );
    });
    await act(async () => {
      extraction.resolve({ name: "Delta" });
      await extraction.promise;
    });

    expect(result.current?.primaryMods.d?.attributes?.name).toBe("Delta");
  });

  it("works out each download's details once, though the mods change while others take longer", async () => {
    const slow = Promise.withResolvers<object>();
    mocks.filterModInfo.mockClear();
    mocks.filterModInfo.mockImplementation((input) =>
      (input as { download: { id: string } }).download.id === "e"
        ? slow.promise
        : Promise.resolve({}),
    );
    const { store } = renderData(true, {
      downloads: {
        d: { id: "d", state: "finished", game: [MODS_TABLE_TEST_GAME], modInfo: {}, fileTime: 5 },
        e: { id: "e", state: "finished", game: [MODS_TABLE_TEST_GAME], modInfo: {}, fileTime: 6 },
      },
    });

    try {
      await act(async () => {
        await Promise.resolve();
      });
      act(() => {
        store.dispatch(
          addMod(MODS_TABLE_TEST_GAME, {
            id: "a",
            type: "",
            state: "installed",
            attributes: {},
          } as unknown as IMod),
        );
      });
      await act(async () => {
        slow.resolve({});
        await slow.promise;
      });

      expect(mocks.filterModInfo).toHaveBeenCalledTimes(2);
    } finally {
      mocks.filterModInfo.mockImplementation(() => Promise.resolve({}));
    }
  });

  it("lists a download whose details couldn't be worked out, without them", async () => {
    mocks.filterModInfo.mockImplementationOnce(() => {
      throw new Error("extractor failed");
    });
    const { result } = renderData(true, {
      downloads: {
        d: { id: "d", state: "finished", game: [MODS_TABLE_TEST_GAME], modInfo: {}, fileTime: 5 },
        e: { id: "e", state: "finished", game: [MODS_TABLE_TEST_GAME], modInfo: {}, fileTime: 6 },
      },
    });

    await waitFor(() => {
      expect(result.current?.primaryMods.d?.state).toBe("downloaded");
      expect(result.current?.primaryMods.e?.state).toBe("downloaded");
    });
  });
});

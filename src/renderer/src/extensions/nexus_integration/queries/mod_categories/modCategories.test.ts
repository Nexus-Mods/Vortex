import { onlineManager, QueryClient, QueryObserver, skipToken } from "@tanstack/react-query";
import { NexusGameDomain } from "@vortex/shared";
import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ getGameModCategories: vi.fn() }));

vi.mock("../../nexusV3Client", () => ({
  createVortexNexusV3Client: () => ({ getGameModCategories: mocks.getGameModCategories }),
}));

import type { IExtensionApi } from "@/types/IExtensionContext";
import { queryClient } from "@/util/queryClient";

import { modCategoriesQuery, modCategoryKeys } from "./modCategories.query";

const api = {} as IExtensionApi;
const skyrim = NexusGameDomain("skyrimspecialedition");

const client = () => new QueryClient({ defaultOptions: queryClient.getDefaultOptions() });

describe("modCategoriesQuery", () => {
  it("asks for the game's categories by its domain, and returns the API's result", async () => {
    const categories = [{ id: "1", game_scoped_id: "1", name: "Armour", parent_id: null }];
    mocks.getGameModCategories.mockResolvedValue(categories);

    const result = await client().query(modCategoriesQuery(api, skyrim));

    expect(mocks.getGameModCategories).toHaveBeenCalledWith(skyrim);
    expect(result).toEqual(categories);
  });

  it("keys each game's categories by its domain, under every game's key", () => {
    expect(modCategoriesQuery(api, skyrim).queryKey).toEqual([...modCategoryKeys.all, skyrim]);
  });

  it("fails offline rather than waiting to be online", async () => {
    mocks.getGameModCategories.mockRejectedValue(new Error("offline"));
    onlineManager.setOnline(false);

    try {
      await expect(client().fetchQuery(modCategoriesQuery(api, skyrim))).rejects.toThrow("offline");
    } finally {
      onlineManager.setOnline(true);
    }
  });

  it("asks again, once the connection's back, after failing offline", async () => {
    mocks.getGameModCategories.mockReset();
    mocks.getGameModCategories.mockRejectedValue(new Error("offline"));
    onlineManager.setOnline(false);
    const reconnecting = client();
    reconnecting.mount();
    const observer = new QueryObserver(reconnecting, modCategoriesQuery(api, skyrim));
    const unsubscribe = observer.subscribe(() => {});

    try {
      await vi.waitFor(() => expect(observer.getCurrentResult().status).toBe("error"));
      onlineManager.setOnline(true);

      await vi.waitFor(() => expect(mocks.getGameModCategories).toHaveBeenCalledTimes(2));
    } finally {
      unsubscribe();
      reconnecting.unmount();
      onlineManager.setOnline(true);
    }
  });

  it("asks for nothing when it's skipped", () => {
    expect(modCategoriesQuery(api, skipToken).queryFn).toBe(skipToken);
  });
});

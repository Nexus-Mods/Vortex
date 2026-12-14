import { QueryClient, skipToken } from "@tanstack/react-query";
import { NexusGameDomain } from "@vortex/shared";
import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ getGameModCategories: vi.fn() }));

vi.mock("../../nexusV3Client", () => ({
  createVortexNexusV3Client: () => ({ getGameModCategories: mocks.getGameModCategories }),
}));

import type { IExtensionApi } from "@/types/IExtensionContext";
import { queryClient } from "@/util/query_client/queryClient";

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

  it("asks for nothing when it's skipped", () => {
    expect(modCategoriesQuery(api, skipToken).queryFn).toBe(skipToken);
  });
});

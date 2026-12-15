import type NexusT from "@nexusmods/nexus-api";
import { describe, expect, it } from "vitest";

import { ProcessCanceled } from "@/util/CustomErrors";

import retrieveCategoryList from "./retrieveCategories";

/** A Nexus Mods client whose game info is this. */
const nexusWith = (gameInfo: object) =>
  ({ getGameInfo: () => Promise.resolve(gameInfo) }) as unknown as NexusT;

describe("retrieveCategoryList", () => {
  it("lists a game's categories by id, under their parents", async () => {
    const nexus = nexusWith({
      categories: [
        { category_id: 1, name: "Skyrim", parent_category: false },
        { category_id: 2, name: "Armour", parent_category: 1 },
      ],
    });

    expect(await retrieveCategoryList("skyrimspecialedition", nexus)).toEqual({
      "1": { name: "Skyrim", parentCategory: undefined, order: 1 },
      "2": { name: "Armour", parentCategory: "1", order: 2 },
    });
  });

  it("gives up, rather than waiting forever, on a game whose info has no categories", async () => {
    await expect(retrieveCategoryList("nocategories", nexusWith({}))).rejects.toBeInstanceOf(
      ProcessCanceled,
    );
  });
});

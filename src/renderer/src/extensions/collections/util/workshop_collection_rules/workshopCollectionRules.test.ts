import { describe, expect, it } from "vitest";

import type { IMod } from "../../../mod_management/types/IMod";
import { workshopCollectionRules } from "./workshopCollectionRules";

const collection = (id: string, memberIds: string[], editable = true) =>
  ({
    id,
    type: "collection",
    attributes: { editable },
    rules: memberIds.map((memberId) => ({ type: "requires", reference: { id: memberId } })),
  }) as unknown as IMod;

const plainMod = (id: string) => ({ id, type: "", attributes: {} }) as unknown as IMod;

describe("workshopCollectionRules", () => {
  it("lists the members of each collection the user is building, not those they installed", () => {
    const mods = {
      a: plainMod("a"),
      mine: collection("mine", ["a"]),
      theirs: collection("theirs", ["b"], false),
    };

    expect(workshopCollectionRules(mods)).toEqual([new Set(["a"])]);
  });

  it("lists none for a game that has no mods yet", () => {
    expect(workshopCollectionRules(undefined)).toEqual([]);
  });

  it("works them out once for the same mods", () => {
    const mods = { mine: collection("mine", ["a"]) };

    expect(workshopCollectionRules(mods)).toBe(workshopCollectionRules(mods));
  });

  it("works them out again once the mods change", () => {
    const before = { mine: collection("mine", ["a"]) };
    const after = { mine: collection("mine", ["a", "b"]) };

    workshopCollectionRules(before);

    expect(workshopCollectionRules(after)).toEqual([new Set(["a", "b"])]);
  });
});

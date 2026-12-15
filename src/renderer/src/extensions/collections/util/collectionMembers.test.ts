import { describe, expect, it } from "vitest";

import { makeMod, makeRule } from "../../../test-utils/builders";
import type { IChoiceType } from "../../mod_management/types/IMod";
import { cloneCollectionMembers } from "./cloneCollection";
import { collectionsMapFunc } from "./collectionsByMod";

const choices = (name: string): IChoiceType => ({
  type: "fomod",
  options: [{ name: "Install", groups: [{ name: "Plugins", choices: [{ name, idx: 0 }] }] }],
});
const fileMD5 = "shared-archive";
const installerChoices = choices("Four");
const rule = makeRule({ reference: { fileMD5 }, installerChoices });
const collection = makeMod({ id: "collection", type: "collection", rules: [rule] });
const selected = makeMod({ id: "selected", attributes: { fileMD5, installerChoices } });
const other = makeMod({ id: "other", attributes: { fileMD5, installerChoices: choices("Eight") } });

describe("collection membership across FOMOD variants", () => {
  it("clones the matching variant and keys the install mode to the same ID", () => {
    const { rules, attributes } = cloneCollectionMembers(collection, { other, selected });
    expect(rules).toMatchObject([
      { reference: { id: selected.id, idHint: selected.id }, installerChoices },
    ]);
    expect(attributes.installMode).toEqual({ selected: "choices" });
  });

  it("skips missing and ignored members without dropping ordering rules", () => {
    const ordering = makeRule({ type: "before", reference: { id: other.id } });
    const ignored = makeRule({ ignored: true, reference: { id: other.id } });
    const source = { ...collection, rules: [rule, ignored, ordering] };
    const { rules } = cloneCollectionMembers(source, { other });
    expect(rules).toMatchObject([{ type: "before", reference: { id: other.id } }]);
  });

  it("clones each untagged requirement for the same archive independently", () => {
    const second = { ...rule, installerChoices: other.attributes.installerChoices };
    const source = { ...collection, rules: [rule, second] };
    const { rules } = cloneCollectionMembers(source, { other, selected });
    expect(rules.map((item) => item.reference.id)).toEqual([selected.id, other.id]);
  });

  it.each([{ fileMD5 }, { id: selected.id }])(
    "updates cached membership after changing choices for %o",
    (reference) => {
      const source = { ...collection, rules: [{ ...rule, reference }] };
      const mods = { collection: source, selected };
      const changed = { ...selected, attributes: other.attributes };
      expect(collectionsMapFunc(mods).selected).toEqual([source]);
      expect(collectionsMapFunc({ ...mods, selected: changed }).selected).toBeUndefined();
      expect(collectionsMapFunc(mods).selected).toEqual([source]);
    },
  );
});

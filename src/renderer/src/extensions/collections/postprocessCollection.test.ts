import { VortexGameId } from "@vortex/shared";
import { describe, expect } from "vitest";

import { makeMod, makeReference } from "../../test-utils/builders";
import { test } from "../../test-utils/harnessTest";
import type { IMod, IModReference } from "../mod_management/types/IMod";
import { findModByRef } from "../mod_management/util/findModByRef";
import {
  applyCollectionRulesForMod,
  collectionMemberReferences,
  postprocessCollection,
} from "./postprocessCollection";
import type { ICollection, ICollectionModRule } from "./types/ICollection";

const GAME_ID = VortexGameId("cyberpunk2077");

// a member that installed after its collection finished, and one that was there already
const lateMember: IMod = makeMod({ id: "late", attributes: { modId: 1, fileId: 10 } });
const otherMember: IMod = makeMod({ id: "other", attributes: { modId: 2, fileId: 20 } });

const lateAfterOther: ICollectionModRule = {
  source: makeReference({ id: "late" }),
  type: "after",
  reference: makeReference({ id: "other" }),
};
const otherAfterSomethingElse: ICollectionModRule = {
  source: makeReference({ id: "other" }),
  type: "after",
  reference: makeReference({ id: "missing" }),
};

// As in A StoryWealth (Fallout 4, rev 287): the collection names two members, Nexus mods 53545 and
// 76958, by the same logical file name, and orders the second after the first. Rule ends, as Vortex
// receives them, carry no mod page or fileExpression; the collection's member references do. The
// installed mods' attributes are as Vortex recorded them.
const FALLOUT4 = VortexGameId("fallout4");
const BASE_MD5 = "a528643a4cb6b006c0ca601e419f6e34";
const VARIANT_MD5 = "c49c23ff38687e9afbdd1216504f4a95";
const baseArmor: IMod = makeMod({
  id: "enclave-base",
  attributes: {
    source: "nexus",
    modId: 53545,
    fileId: 327906,
    fileMD5: BASE_MD5,
    version: "2.1",
    logicalFileName: "Enclave X-02 Power Armor",
    referenceTag: "5OS1ZcgOdgQ",
  },
});
const variantArmor: IMod = makeMod({
  id: "enclave-variant",
  attributes: {
    source: "nexus",
    modId: 76958,
    fileId: 418036,
    fileMD5: VARIANT_MD5,
    version: "1.2.1",
    logicalFileName: "Enclave X-02 Power Armor (Black Devil)",
    referenceTag: "HB7YBPmXR0jg",
  },
});
const variantAfterBase: ICollectionModRule = {
  type: "after",
  reference: { fileMD5: BASE_MD5, versionMatch: "*", logicalFileName: "Enclave X-02 Power Armor" },
  source: { fileMD5: VARIANT_MD5, versionMatch: "*", logicalFileName: "Enclave X-02 Power Armor" },
};
const armorMembers: IModReference[] = [
  {
    fileMD5: BASE_MD5,
    versionMatch: ">=2.1.0+prefer",
    logicalFileName: "Enclave X-02 Power Armor",
    repo: { repository: "nexus", gameId: "fallout4", modId: "53545", fileId: "327906" },
    tag: "5OS1ZcgOdgQ",
  },
  {
    fileMD5: VARIANT_MD5,
    versionMatch: ">=1.2.1+prefer",
    logicalFileName: "Enclave X-02 Power Armor",
    repo: { repository: "nexus", gameId: "fallout4", modId: "76958", fileId: "418036" },
    tag: "HB7YBPmXR0jg",
  },
];

describe("applyCollectionRulesForMod", () => {
  test("does not take a member for a rule's source because it shares the source's file name", ({
    makeApi,
  }) => {
    // the base installs first: by name alone it is the rule's source, and then its own target
    const h = makeApi({ mods: { [FALLOUT4]: { [baseArmor.id]: baseArmor } } });

    applyCollectionRulesForMod(h.api, FALLOUT4, [variantAfterBase], baseArmor.id, armorMembers);

    expect(h.getState().persistent.mods[FALLOUT4][baseArmor.id].rules ?? []).toEqual([]);
  });

  test("puts the rule on the member the collection names as its source", ({ makeApi }) => {
    const h = makeApi({
      mods: { [FALLOUT4]: { [baseArmor.id]: baseArmor, [variantArmor.id]: variantArmor } },
    });

    applyCollectionRulesForMod(h.api, FALLOUT4, [variantAfterBase], baseArmor.id, armorMembers);
    applyCollectionRulesForMod(h.api, FALLOUT4, [variantAfterBase], variantArmor.id, armorMembers);

    const mods = h.getState().persistent.mods[FALLOUT4];
    expect(mods[baseArmor.id].rules ?? []).toEqual([]);
    expect(mods[variantArmor.id].rules).toEqual([
      expect.objectContaining({
        type: "after",
        reference: expect.objectContaining({ id: baseArmor.id }),
      }),
    ]);
  });

  test("keeps a target that isn't installed from resolving to a mod that shares its name", ({
    makeApi,
  }) => {
    const baseAfterVariant: ICollectionModRule = {
      type: "after",
      reference: variantAfterBase.source,
      source: variantAfterBase.reference,
    };
    const h = makeApi({ mods: { [FALLOUT4]: { [baseArmor.id]: baseArmor } } });

    applyCollectionRulesForMod(h.api, FALLOUT4, [baseAfterVariant], baseArmor.id, armorMembers);

    // stored while the variant is missing; sorting resolves it against all installed mods
    const [stored] = h.getState().persistent.mods[FALLOUT4][baseArmor.id].rules;
    expect(findModByRef(stored.reference, { [baseArmor.id]: baseArmor })).toBeUndefined();
    expect(
      findModByRef(stored.reference, { [baseArmor.id]: baseArmor, [variantArmor.id]: variantArmor })
        ?.id,
    ).toBe(variantArmor.id);
  });

  test("matches an exact-version rule end by its file alone", ({ makeApi }) => {
    // added by hand: the very file the rule names, without a tag or mod page
    const local = (mod: IMod): IMod =>
      makeMod({
        id: mod.id,
        attributes: {
          fileMD5: mod.attributes.fileMD5,
          logicalFileName: mod.attributes.logicalFileName,
          version: mod.attributes.version,
        },
      });
    const pinned: ICollectionModRule = {
      type: "after",
      reference: { fileMD5: BASE_MD5, versionMatch: "2.1" },
      source: { fileMD5: VARIANT_MD5, versionMatch: "1.2.1" },
    };
    const h = makeApi({
      mods: {
        [FALLOUT4]: { [baseArmor.id]: local(baseArmor), [variantArmor.id]: local(variantArmor) },
      },
    });

    applyCollectionRulesForMod(h.api, FALLOUT4, [pinned], variantArmor.id, armorMembers);

    expect(h.getState().persistent.mods[FALLOUT4][variantArmor.id].rules).toEqual([
      expect.objectContaining({ reference: expect.objectContaining({ id: baseArmor.id }) }),
    ]);
  });

  test("finds a member without its tag by its file", ({ makeApi }) => {
    // installed outside the collection: no tag, but the very file the rule names
    const { referenceTag: _baseTag, ...baseAttributes } = baseArmor.attributes;
    const { referenceTag: _variantTag, ...variantAttributes } = variantArmor.attributes;
    const untaggedBase = { ...baseArmor, attributes: baseAttributes };
    const untaggedVariant = { ...variantArmor, attributes: variantAttributes };
    const h = makeApi({
      mods: { [FALLOUT4]: { [baseArmor.id]: untaggedBase, [variantArmor.id]: untaggedVariant } },
    });

    applyCollectionRulesForMod(h.api, FALLOUT4, [variantAfterBase], baseArmor.id, armorMembers);
    applyCollectionRulesForMod(h.api, FALLOUT4, [variantAfterBase], variantArmor.id, armorMembers);

    const mods = h.getState().persistent.mods[FALLOUT4];
    expect(mods[baseArmor.id].rules ?? []).toEqual([]);
    expect(mods[variantArmor.id].rules).toEqual([
      expect.objectContaining({ reference: expect.objectContaining({ id: baseArmor.id }) }),
    ]);
  });

  test("puts the rule on an updated member, found by its tag", ({ makeApi }) => {
    // the variant was updated: another file and version, so neither its hash nor its name match
    const updatedVariant = makeMod({
      ...variantArmor,
      attributes: {
        ...variantArmor.attributes,
        fileId: 424619,
        fileMD5: "0123456789abcdef0123456789abcdef",
        version: "1.2.2",
      },
    });
    const h = makeApi({
      mods: { [FALLOUT4]: { [baseArmor.id]: baseArmor, [variantArmor.id]: updatedVariant } },
    });

    applyCollectionRulesForMod(h.api, FALLOUT4, [variantAfterBase], variantArmor.id, armorMembers);

    expect(h.getState().persistent.mods[FALLOUT4][variantArmor.id].rules).toEqual([
      expect.objectContaining({ reference: expect.objectContaining({ id: baseArmor.id }) }),
    ]);
  });

  test("never orders a mod after itself when a rule's ends can't be pinned to members", ({
    makeApi,
  }) => {
    // no member references to pin to (as for bundled members, or ends without a hash)
    const h = makeApi({ mods: { [FALLOUT4]: { [baseArmor.id]: baseArmor } } });

    applyCollectionRulesForMod(h.api, FALLOUT4, [variantAfterBase], baseArmor.id, []);

    expect(h.getState().persistent.mods[FALLOUT4][baseArmor.id].rules ?? []).toEqual([]);
  });

  test("counts a rule stored before rule ends were pinned as already there", ({ makeApi }) => {
    const baseAfterVariant: ICollectionModRule = {
      type: "after",
      reference: variantAfterBase.source,
      source: variantAfterBase.reference,
    };
    const storedBare = { type: "after" as const, reference: baseAfterVariant.reference };
    const h = makeApi({
      mods: { [FALLOUT4]: { [baseArmor.id]: { ...baseArmor, rules: [storedBare] } } },
    });

    applyCollectionRulesForMod(h.api, FALLOUT4, [baseAfterVariant], baseArmor.id, armorMembers);

    expect(h.getState().persistent.mods[FALLOUT4][baseArmor.id].rules).toEqual([storedBare]);
  });

  test("puts the collection rules whose source is the mod onto that mod", ({ makeApi }) => {
    const h = makeApi({
      mods: { [GAME_ID]: { [lateMember.id]: lateMember, [otherMember.id]: otherMember } },
    });

    applyCollectionRulesForMod(
      h.api,
      GAME_ID,
      [lateAfterOther, otherAfterSomethingElse],
      "late",
      [],
    );

    const mods = h.getState().persistent.mods[GAME_ID];
    expect(mods["late"].rules).toEqual([
      expect.objectContaining({
        type: "after",
        reference: expect.objectContaining({ id: "other" }),
      }),
    ]);
    expect(mods["other"].rules ?? []).toEqual([]);
  });

  test("applying the same rules twice leaves one rule", ({ makeApi }) => {
    const h = makeApi({
      mods: { [GAME_ID]: { [lateMember.id]: lateMember, [otherMember.id]: otherMember } },
    });

    applyCollectionRulesForMod(h.api, GAME_ID, [lateAfterOther], "late", []);
    applyCollectionRulesForMod(h.api, GAME_ID, [lateAfterOther], "late", []);

    expect(h.getState().persistent.mods[GAME_ID]["late"].rules).toHaveLength(1);
  });

  test("keeps a user's rule between the two mods instead of the collection's", ({ makeApi }) => {
    // the user overrode the curator: "other" loads after "late", the reverse of the collection
    const otherAfterLate = { type: "after" as const, reference: { id: "late" } };
    const h = makeApi({
      mods: {
        [GAME_ID]: {
          [lateMember.id]: lateMember,
          [otherMember.id]: { ...otherMember, rules: [otherAfterLate] },
        },
      },
    });

    applyCollectionRulesForMod(h.api, GAME_ID, [lateAfterOther], "late", []);

    const mods = h.getState().persistent.mods[GAME_ID];
    expect(mods["late"].rules ?? []).toEqual([]);
    expect(mods["other"].rules).toEqual([otherAfterLate]);
  });

  test("keeps a user's rule to a mod that isn't installed", ({ makeApi }) => {
    const lateBeforeMissing = { type: "before" as const, reference: { id: "missing" } };
    const h = makeApi({
      mods: { [GAME_ID]: { [lateMember.id]: { ...lateMember, rules: [lateBeforeMissing] } } },
    });
    const lateAfterMissing: ICollectionModRule = {
      source: makeReference({ id: "late" }),
      type: "after",
      reference: { id: "missing" },
    };

    applyCollectionRulesForMod(h.api, GAME_ID, [lateAfterMissing], "late", []);

    expect(h.getState().persistent.mods[GAME_ID]["late"].rules).toEqual([lateBeforeMissing]);
  });

  test("does not rewrite the rule list it is given", ({ makeApi }) => {
    const h = makeApi({
      mods: { [GAME_ID]: { [lateMember.id]: lateMember, [otherMember.id]: otherMember } },
    });
    const rules = [structuredClone(lateAfterOther)];

    applyCollectionRulesForMod(h.api, GAME_ID, rules, "late", []);

    expect(rules).toEqual([lateAfterOther]);
  });
});

describe("collectionMemberReferences", () => {
  test("lists the references of the members a collection requires or recommends", () => {
    const [required, recommended] = armorMembers;
    const collectionMod = makeMod({
      id: "collection",
      type: "collection",
      rules: [
        { type: "requires", reference: required },
        { type: "recommends", reference: recommended },
        { type: "after", reference: { id: "other" } },
      ],
    });

    expect(collectionMemberReferences(collectionMod)).toEqual([required, recommended]);
  });
});

describe("postprocessCollection", () => {
  test("does not take a member for a rule's source when the source isn't installed", async ({
    makeApi,
  }) => {
    // 76958 failed or was skipped: its file is not there to be found by hash
    const h = makeApi({ mods: { [FALLOUT4]: { [baseArmor.id]: baseArmor } } });
    h.api.events.on("deploy-mods", (cb: (err: Error | null) => void) => cb(null));
    const collectionMod = makeMod({
      id: "collection",
      type: "collection",
      rules: armorMembers.map((reference) => ({ type: "requires" as const, reference })),
    });
    const collection = {
      info: {},
      mods: [],
      modRules: [variantAfterBase],
    } as unknown as ICollection;

    await postprocessCollection(
      h.api,
      FALLOUT4,
      collectionMod,
      collection,
      h.getState().persistent.mods[FALLOUT4],
    );

    expect(h.getState().persistent.mods[FALLOUT4][baseArmor.id].rules ?? []).toEqual([]);
  });
});

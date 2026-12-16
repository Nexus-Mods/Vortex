import { VortexGameId } from "@vortex/shared";
import { describe, expect } from "vitest";

import {
  makeCollectionMod,
  makeCollectionModRule,
  makeMod,
  makeReference,
} from "../../test-utils/builders";
import { test } from "../../test-utils/harnessTest";
import type { IMod } from "../mod_management/types/IMod";
import { applyCollectionRulesForMod } from "./postprocessCollection";
import type { ICollectionModRule } from "./types/ICollection";
import { postProcessRule } from "./util/postProcessRule";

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

describe("applyCollectionRulesForMod", () => {
  test("puts the collection rules whose source is the mod onto that mod", ({ makeApi }) => {
    const h = makeApi({
      mods: { [GAME_ID]: { [lateMember.id]: lateMember, [otherMember.id]: otherMember } },
    });

    applyCollectionRulesForMod(h.api, GAME_ID, [lateAfterOther, otherAfterSomethingElse], "late");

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

    applyCollectionRulesForMod(h.api, GAME_ID, [lateAfterOther], "late");
    applyCollectionRulesForMod(h.api, GAME_ID, [lateAfterOther], "late");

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

    applyCollectionRulesForMod(h.api, GAME_ID, [lateAfterOther], "late");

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

    applyCollectionRulesForMod(h.api, GAME_ID, [lateAfterMissing], "late");

    expect(h.getState().persistent.mods[GAME_ID]["late"].rules).toEqual([lateBeforeMissing]);
  });

  test("does not rewrite the rule list it is given", ({ makeApi }) => {
    const h = makeApi({
      mods: { [GAME_ID]: { [lateMember.id]: lateMember, [otherMember.id]: otherMember } },
    });
    const rules = [structuredClone(lateAfterOther)];

    applyCollectionRulesForMod(h.api, GAME_ID, rules, "late");

    expect(rules).toEqual([lateAfterOther]);
  });

  describe("when two members' files share a logical name", () => {
    const sharedName = "Enclave X-02 Power Armor";
    const powerArmorMember = makeCollectionMod({
      domainName: "fallout4",
      source: { type: "nexus", modId: 53545, fileId: 211111, md5: "md5-power-armor" },
    });
    const armamentsMember = makeCollectionMod({
      domainName: "fallout4",
      source: { type: "nexus", modId: 76958, fileId: 418036, md5: "md5-armaments" },
    });
    const powerArmor: IMod = makeMod({
      id: "power-armor",
      attributes: {
        source: "nexus",
        modId: 53545,
        fileId: 211111,
        fileMD5: "md5-power-armor",
        logicalFileName: sharedName,
      },
    });
    // installed at a newer version than the collection names, as "prefer" allows
    const armaments: IMod = makeMod({
      id: "armaments",
      attributes: {
        source: "nexus",
        modId: 76958,
        fileId: 419999,
        fileMD5: "md5-armaments-newer",
        logicalFileName: sharedName,
      },
    });
    // the collection's "armaments loads after power armor", as read from collection.json
    const armamentsAfterPowerArmor = postProcessRule(
      makeCollectionModRule({
        source: makeReference({
          fileMD5: "md5-armaments",
          versionMatch: "*",
          logicalFileName: sharedName,
          fileExpression: "Enclave X-02 Power Armor 76958 1.2.1",
        }),
        type: "after",
        reference: makeReference({
          fileMD5: "md5-power-armor",
          versionMatch: "*",
          logicalFileName: sharedName,
        }),
      }),
      [powerArmorMember, armamentsMember],
    );
    const bothInstalled = {
      mods: { [GAME_ID]: { [powerArmor.id]: powerArmor, [armaments.id]: armaments } },
    };

    test("gives the rule to the member its source names", ({ makeApi }) => {
      const h = makeApi(bothInstalled);

      applyCollectionRulesForMod(h.api, GAME_ID, [armamentsAfterPowerArmor], "armaments");

      expect(h.getState().persistent.mods[GAME_ID]["armaments"].rules).toEqual([
        expect.objectContaining({
          type: "after",
          reference: expect.objectContaining({ id: "power-armor" }),
        }),
      ]);
    });

    test("gives no rule to the other member", ({ makeApi }) => {
      const h = makeApi(bothInstalled);

      applyCollectionRulesForMod(h.api, GAME_ID, [armamentsAfterPowerArmor], "power-armor");

      expect(h.getState().persistent.mods[GAME_ID]["power-armor"].rules ?? []).toEqual([]);
    });

    // the curator updated power armor after writing the rule, so no member has the
    // reference's hash and only the shared name is left to match it
    const afterOlderPowerArmor = postProcessRule(
      {
        ...armamentsAfterPowerArmor,
        reference: makeReference({
          fileMD5: "md5-power-armor-older",
          versionMatch: "*",
          logicalFileName: sharedName,
        }),
      },
      [powerArmorMember, armamentsMember],
    );
    // armaments first, so a match by name alone finds it before power armor
    const armamentsListedFirst = {
      mods: { [GAME_ID]: { [armaments.id]: armaments, [powerArmor.id]: powerArmor } },
    };
    const afterPowerArmor = expect.objectContaining({
      type: "after",
      reference: expect.objectContaining({ id: "power-armor" }),
    });

    test("pins a rule matched by name to the other member with that name", ({ makeApi }) => {
      const h = makeApi(armamentsListedFirst);

      applyCollectionRulesForMod(h.api, GAME_ID, [afterOlderPowerArmor], "armaments");

      expect(h.getState().persistent.mods[GAME_ID]["armaments"].rules).toEqual([afterPowerArmor]);
    });

    test("applies the rule over a self-rule saved by 2.12.0", ({ makeApi }) => {
      const selfRule = {
        type: "after" as const,
        reference: { id: "armaments", idHint: "armaments" },
      };
      const h = makeApi({
        mods: {
          [GAME_ID]: {
            [armaments.id]: { ...armaments, rules: [selfRule] },
            [powerArmor.id]: powerArmor,
          },
        },
      });

      applyCollectionRulesForMod(h.api, GAME_ID, [afterOlderPowerArmor], "armaments");

      expect(h.getState().persistent.mods[GAME_ID]["armaments"].rules).toContainEqual(
        afterPowerArmor,
      );
    });

    test("keeps one rule to a missing mod saved before pinning", ({ makeApi }) => {
      const { repo: _repo, ...unpinnedReference } = armamentsAfterPowerArmor.reference;
      const savedRule = { type: "after" as const, reference: unpinnedReference };
      const h = makeApi({
        mods: { [GAME_ID]: { [armaments.id]: { ...armaments, rules: [savedRule] } } },
      });

      applyCollectionRulesForMod(h.api, GAME_ID, [armamentsAfterPowerArmor], "armaments");

      expect(h.getState().persistent.mods[GAME_ID]["armaments"].rules).toEqual([savedRule]);
    });

    test("never points a member's rule at the member itself", ({ makeApi }) => {
      const h = makeApi({ mods: { [GAME_ID]: { [armaments.id]: armaments } } });

      applyCollectionRulesForMod(h.api, GAME_ID, [afterOlderPowerArmor], "armaments");

      expect(h.getState().persistent.mods[GAME_ID]["armaments"].rules).toEqual([
        expect.objectContaining({
          type: "after",
          reference: expect.not.objectContaining({ id: "armaments" }),
        }),
      ]);
    });
  });
});

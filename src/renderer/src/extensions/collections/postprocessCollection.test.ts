import { VortexGameId } from "@vortex/shared";
import { describe, expect } from "vitest";

import { makeMod, makeReference } from "../../test-utils/builders";
import { test } from "../../test-utils/harnessTest";
import type { IMod } from "../mod_management/types/IMod";
import { applyCollectionRulesForMod } from "./postprocessCollection";
import type { ICollectionModRule } from "./types/ICollection";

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
});

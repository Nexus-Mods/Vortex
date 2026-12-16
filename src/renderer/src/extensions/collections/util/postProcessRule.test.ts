import { describe, expect, it } from "vitest";

import {
  makeCollectionMod,
  makeCollectionModRule,
  makeReference,
} from "../../../test-utils/builders";
import type { ICollectionMod } from "../types/ICollection";
import { postProcessRule } from "./postProcessRule";

describe("postProcessRule", () => {
  it("returns a deep copy, not the same object", () => {
    const rule = makeCollectionModRule({
      source: makeReference({ logicalFileName: "A" }),
      reference: makeReference({ versionMatch: "2.0.0", logicalFileName: "B" }),
    });

    const result = postProcessRule(rule);
    expect(result).not.toBe(rule);
    expect(result.source).not.toBe(rule.source);
  });

  it("strips fileExpression from reference when version is fuzzy and logicalFileName exists", () => {
    const rule = makeCollectionModRule({
      reference: makeReference({
        versionMatch: "*",
        logicalFileName: "ModB",
        fileExpression: "ModB-v*.zip",
      }),
    });

    const result = postProcessRule(rule);
    expect(result.reference.fileExpression).toBeUndefined();
    expect(result.reference.logicalFileName).toBe("ModB");
  });

  it("strips fileExpression from source when version is fuzzy and logicalFileName exists", () => {
    const rule = makeCollectionModRule({
      source: makeReference({
        versionMatch: ">=1.0.0+prefer",
        logicalFileName: "ModA",
        fileExpression: "ModA-*.zip",
      }),
      type: "before",
    });

    const result = postProcessRule(rule);
    expect(result.source.fileExpression).toBeUndefined();
    expect(result.source.logicalFileName).toBe("ModA");
  });

  it("keeps fileExpression when version is exact", () => {
    const rule = makeCollectionModRule({
      reference: makeReference({
        versionMatch: "2.0.0",
        logicalFileName: "ModB",
        fileExpression: "ModB-v2.zip",
      }),
    });

    const result = postProcessRule(rule);
    expect(result.reference.fileExpression).toBe("ModB-v2.zip");
  });

  it("keeps fileExpression when logicalFileName is missing even if version is fuzzy", () => {
    const rule = makeCollectionModRule({
      reference: makeReference({
        versionMatch: "*",
        fileExpression: "ModB-v*.zip",
      }),
    });

    const result = postProcessRule(rule);
    expect(result.reference.fileExpression).toBe("ModB-v*.zip");
  });

  it("handles both source and reference being fuzzy simultaneously", () => {
    const rule = makeCollectionModRule({
      source: makeReference({
        versionMatch: "*",
        logicalFileName: "ModA",
        fileExpression: "ModA-*.zip",
      }),
      reference: makeReference({
        versionMatch: ">=2.0.0+prefer",
        logicalFileName: "ModB",
        fileExpression: "ModB-*.zip",
      }),
    });

    const result = postProcessRule(rule);
    expect(result.source.fileExpression).toBeUndefined();
    expect(result.reference.fileExpression).toBeUndefined();
  });

  it("preserves other fields (type, other reference properties)", () => {
    const rule = makeCollectionModRule({
      source: makeReference({ id: "src-id", fileMD5: "abc" }),
      reference: makeReference({ versionMatch: "2.0.0", id: "ref-id", fileMD5: "def" }),
      type: "conflicts",
    });

    const result = postProcessRule(rule);
    expect(result.type).toBe("conflicts");
    expect(result.source.id).toBe("src-id");
    expect(result.reference.fileMD5).toBe("def");
  });

  // A rule's source is the mod the rule belongs to, its reference the mod it points at. Pinning
  // gives either one the repo (mod page) of the collection member whose archive hash it carries.
  describe("with the collection's members", () => {
    // two members on different mod pages whose files share a logical name
    const powerArmor = makeCollectionMod({
      domainName: "fallout4",
      source: { type: "nexus", modId: 53545, fileId: 211111, md5: "md5-power-armor" },
    });
    const armaments = makeCollectionMod({
      domainName: "fallout4",
      source: { type: "nexus", modId: 76958, fileId: 418036, md5: "md5-armaments" },
    });
    const members = [powerArmor, armaments];
    const sharedName = { versionMatch: "*", logicalFileName: "Enclave X-02 Power Armor" };

    it("pins the source to the member with its archive hash", () => {
      const rule = makeCollectionModRule({
        source: makeReference({ ...sharedName, fileMD5: "md5-armaments" }),
      });

      const result = postProcessRule(rule, members);
      expect(result.source.repo).toEqual({
        repository: "nexus",
        gameId: "fallout4",
        modId: "76958",
        fileId: "418036",
      });
    });

    it("pins the reference to the member with its archive hash", () => {
      const rule = makeCollectionModRule({
        reference: makeReference({ ...sharedName, fileMD5: "md5-power-armor" }),
      });

      const result = postProcessRule(rule, members);
      expect(result.reference.repo).toEqual({
        repository: "nexus",
        gameId: "fallout4",
        modId: "53545",
        fileId: "211111",
      });
    });

    it("leaves an exact-version source unpinned", () => {
      const rule = makeCollectionModRule({
        source: makeReference({ versionMatch: "1.2.1", fileMD5: "md5-armaments" }),
      });

      expect(postProcessRule(rule, members).source.repo).toBeUndefined();
    });

    it("leaves a source unpinned when no member has its archive hash", () => {
      const rule = makeCollectionModRule({
        source: makeReference({ ...sharedName, fileMD5: "md5-elsewhere" }),
      });

      expect(postProcessRule(rule, members).source.repo).toBeUndefined();
    });

    it("leaves a source unpinned when several members have its archive hash", () => {
      const reupload = makeCollectionMod({
        ...armaments,
        source: { ...armaments.source, modId: 90000, fileId: 500000 },
      });
      const rule = makeCollectionModRule({
        source: makeReference({ ...sharedName, fileMD5: "md5-armaments" }),
      });

      expect(postProcessRule(rule, [...members, reupload]).source.repo).toBeUndefined();
    });

    it("skips members without a source or mod id", () => {
      // as read from a collection.json that failed validation
      const malformed: ICollectionMod[] = JSON.parse(
        '[{"name": "no source"}, {"name": "no id", "source": {"type": "nexus", "md5": "md5-armaments", "modId": null, "fileId": null}}]',
      );
      const rule = makeCollectionModRule({
        source: makeReference({ ...sharedName, fileMD5: "md5-armaments" }),
      });

      expect(postProcessRule(rule, [...malformed, armaments]).source.repo?.modId).toBe("76958");
    });

    it("leaves a source unpinned when its member is bundled", () => {
      const bundled = makeCollectionMod({
        source: { type: "bundle", md5: "md5-bundled", fileExpression: "bundled" },
      });
      const rule = makeCollectionModRule({
        source: makeReference({ ...sharedName, fileMD5: "md5-bundled" }),
      });

      expect(postProcessRule(rule, [bundled]).source.repo).toBeUndefined();
    });
  });
});

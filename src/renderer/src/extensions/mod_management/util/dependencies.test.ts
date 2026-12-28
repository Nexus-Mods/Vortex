/**
 * Unit coverage for selectedOptionalRules - the pure filter that decides which optional (recommends)
 * members still need installing when the trailing optional phase runs. Kept in dependencies.ts next
 * to gatherDependencies/findModByRef; tested here without the InstallManager orchestration.
 *
 * Also covers gatherDependencies' session addressing: the install session tracks the collection's
 * OWN rules, so only a top-level node carries its rule's session key.
 *
 * And which archive on disk a member resolves to: a "Latest" member must not settle for the file the
 * curator had, which its md5Hint names.
 */
import { describe, expect, vi } from "vitest";

import {
  makeDownload,
  makeFuzzyRef,
  makeMod,
  makeProfile,
  makeReference,
  makeRule,
} from "../../../test-utils/builders";
import { test } from "../../../test-utils/harnessTest";
import { modRuleId } from "../../../util/collectionInstallSession";
import type { IMod } from "../types/IMod";
import gatherDependencies, { findDownloadByRef, selectedOptionalRules } from "./dependencies";

vi.mock("../../../util/log", () => ({ log: vi.fn() }));

describe("selectedOptionalRules", () => {
  test("returns only selected (non-ignored) optional members that are not yet installed", () => {
    const rules = [
      makeRule({ type: "recommends", reference: { tag: "opt-selected" } }),
      makeRule({ type: "recommends", reference: { tag: "opt-skipped" }, ignored: true }),
      makeRule({ type: "requires", reference: { tag: "req" } }),
      makeRule({ type: "recommends", reference: { tag: "opt-installed" } }),
    ];
    // an installed mod carrying the "opt-installed" reference tag - that member is already done
    const mods: Record<string, IMod> = {
      m1: makeMod({ id: "m1", attributes: { referenceTag: "opt-installed" } }),
    };

    const result = selectedOptionalRules(rules, mods);
    expect(result.map((r) => r.reference.tag)).toEqual(["opt-selected"]);
  });

  test("treats an explicit ignored:false as selected", () => {
    const rules = [makeRule({ type: "recommends", reference: { tag: "opt" }, ignored: false })];
    expect(selectedOptionalRules(rules, {}).map((r) => r.reference.tag)).toEqual(["opt"]);
  });

  test("tolerates an empty / undefined rule list", () => {
    expect(selectedOptionalRules([], {})).toEqual([]);
    expect(selectedOptionalRules(undefined as unknown as [], {})).toEqual([]);
  });
});

describe("gatherDependencies", () => {
  test("keys only the collection's own rules for session writes", async ({ makeApi }) => {
    const subRule = makeRule({ type: "requires", reference: makeReference({ tag: "sub-tag" }) });
    const memberRule = makeRule({
      type: "requires",
      reference: makeReference({ tag: "member-tag" }),
      extra: { rules: [subRule] },
    });
    const h = makeApi();
    Object.assign(h.api, {
      lookupModReference: vi.fn().mockResolvedValue([]),
      lookupModMeta: vi.fn().mockResolvedValue([]),
    });

    const deps = await gatherDependencies([memberRule], h.api, false);

    const member = deps.find((dep) => dep.reference.tag === "member-tag");
    const sub = deps.find((dep) => dep.reference.tag === "sub-tag");
    expect(member?.sessionRuleId).toBe(modRuleId(memberRule));
    expect(sub).toBeDefined();
    expect(sub?.sessionRuleId).toBeUndefined();
  });
});

const archiveOf = (fileId: number, name: string, overrides = {}) =>
  makeDownload({
    id: `dl-${fileId}`,
    state: "finished",
    fileMD5: `md5-${fileId}`,
    fileTime: fileId,
    modInfo: { source: "nexus", name, nexus: { ids: { modId: 100, fileId } }, ...overrides },
  });

const latestRef = makeFuzzyRef({
  tag: "member-tag",
  gameId: "skyrimse",
  logicalFileName: "Main File",
  fileMD5: "md5-5",
  md5Hint: "md5-5",
});

describe("findDownloadByRef", () => {
  const old = archiveOf(5, "Main File");
  const newer = archiveOf(6, "Main File");

  test("resolves a Latest member to the newest archive, not the curator's", () => {
    expect(findDownloadByRef(latestRef, { "dl-5": old, "dl-6": newer })).toBe("dl-6");
  });

  test("keeps the curator's archive for a Prefer exact member", () => {
    const preferRef = { ...latestRef, versionMatch: ">=1.0.0+prefer" };
    expect(findDownloadByRef(preferRef, { "dl-5": old, "dl-6": newer })).toBe("dl-5");
  });

  test("resolves a Latest member to the newest archive after its file was renamed", () => {
    const tagged = archiveOf(5, "Main File", { referenceTag: "member-tag" });
    const renamed = archiveOf(6, "Main File v2", { referenceTag: "member-tag" });
    expect(findDownloadByRef(latestRef, { "dl-5": tagged, "dl-6": renamed })).toBe("dl-6");
  });
});

describe("gatherDependencies for a Latest member with an old archive on disk", () => {
  const rule = makeRule({ type: "requires", reference: latestRef });
  const downloads = { "dl-5": archiveOf(5, "Main File") };
  const lookups = {
    lookupModReference: vi.fn().mockResolvedValue([]),
    lookupModMeta: vi.fn().mockResolvedValue([]),
  };

  test("leaves the archive open until the update lookup", async ({ makeApi }) => {
    const h = makeApi({ downloads });
    Object.assign(h.api, lookups);

    const [dep] = await gatherDependencies([rule], h.api, false);

    expect(dep.download).toBeUndefined();
  });

  test("keeps the archive of a member that is installed", async ({ makeApi }) => {
    const installed = makeMod({
      id: "m-old",
      archiveId: "dl-5",
      attributes: { referenceTag: "member-tag", source: "nexus", modId: 100, fileId: 5 },
    });
    const h = makeApi({
      downloads,
      mods: { skyrimse: { "m-old": installed } },
      profiles: { "prof-1": makeProfile({ id: "prof-1" }) },
    });
    Object.assign(h.api, lookups);
    h.setState((draft) => {
      draft.settings.profiles.activeProfileId = "prof-1";
    });

    const [dep] = await gatherDependencies([rule], h.api, false);

    expect(dep.mod?.id).toBe("m-old");
    expect(dep.download).toBe("dl-5");
  });
});

import { VortexGameId } from "@vortex/shared";
import { describe, expect, it, vi } from "vitest";

import { makeInstalledCollection, makeMod, makeRule } from "../../../../test-utils/builders";
import { type IHarnessFixtures, test } from "../../../../test-utils/harnessTest";
import type { IApiHarness } from "../../../../test-utils/harnessTypes";
import type { IChoiceType, IMod, IModRule } from "../../types/IMod";
import { findModByRef } from "../findModByRef";
import {
  collectionNamesByMod,
  ignorePinnedCollectionRules,
  isOwnCollection,
  isUsedByOtherCollection,
  repointOwnCollectionPins,
} from "./collectionMembership";

vi.mock("../../../../util/log", () => ({
  log: vi.fn(),
}));

const requiresRule = (fileMD5: string): IModRule => makeRule({ reference: { fileMD5 } });

const createCollection = (id: string, name: string, rules: IModRule[]): IMod =>
  makeInstalledCollection({ id, attributes: { customFileName: name }, rules });

const toMap = (...mods: IMod[]) => Object.fromEntries(mods.map((mod) => [mod.id, mod]));

describe("collectionNamesByMod", () => {
  const memberA = makeMod({ id: "member-a", attributes: { fileMD5: "md5-a", fileName: "a.7z" } });
  const memberB = makeMod({ id: "member-b", attributes: { fileMD5: "md5-b", fileName: "b.7z" } });
  const standalone = makeMod({
    id: "standalone",
    attributes: { fileMD5: "md5-x", fileName: "x.7z" },
  });

  it("returns nothing when no collection is installed", () => {
    const mods = toMap(memberA, standalone);

    expect(collectionNamesByMod(mods, ["member-a", "standalone"])).toEqual({});
  });

  it("names the collection a mod belongs to", () => {
    const collection = createCollection("col-1", "Immersive and Adult", [requiresRule("md5-a")]);
    const mods = toMap(collection, memberA, standalone);

    expect(collectionNamesByMod(mods, ["member-a", "standalone"])).toEqual({
      "member-a": ["Immersive and Adult"],
    });
  });

  it("lists every collection a mod belongs to", () => {
    const first = createCollection("col-1", "First", [requiresRule("md5-a")]);
    const second = createCollection("col-2", "Second", [requiresRule("md5-a")]);
    const mods = toMap(first, second, memberA);

    expect(collectionNamesByMod(mods, ["member-a"])).toEqual({
      "member-a": ["First", "Second"],
    });
  });

  it("counts recommended members as part of the collection", () => {
    const collection = createCollection("col-1", "Optional Pack", [
      makeRule({ type: "recommends", reference: { fileMD5: "md5-b" } }),
    ]);
    const mods = toMap(collection, memberB);

    expect(collectionNamesByMod(mods, ["member-b"])).toEqual({ "member-b": ["Optional Pack"] });
  });

  it("ignores rules that do not add a mod", () => {
    const collection = createCollection("col-1", "Ordering Only", [
      makeRule({ type: "before", reference: { fileMD5: "md5-a" } }),
    ]);
    const mods = toMap(collection, memberA);

    expect(collectionNamesByMod(mods, ["member-a"])).toEqual({});
  });

  it("only reports the requested mods", () => {
    const collection = createCollection("col-1", "Pack", [
      requiresRule("md5-a"),
      requiresRule("md5-b"),
    ]);
    const mods = toMap(collection, memberA, memberB);

    expect(collectionNamesByMod(mods, ["member-b"])).toEqual({ "member-b": ["Pack"] });
  });

  it("never reports a collection mod itself", () => {
    const collection = createCollection("col-1", "Pack", [requiresRule("md5-a")]);
    const mods = toMap(collection, memberA);

    expect(collectionNamesByMod(mods, ["col-1"])).toEqual({});
  });

  it("skips ids that are not installed", () => {
    const collection = createCollection("col-1", "Pack", [requiresRule("md5-a")]);
    const mods = toMap(collection, memberA);

    expect(collectionNamesByMod(mods, ["missing"])).toEqual({});
  });
});

describe("isUsedByOtherCollection", () => {
  const choose = (name: string): IChoiceType => ({
    type: "fomod",
    options: [{ name: "Step", groups: [{ name: "Group", choices: [{ name, idx: 0 }] }] }],
  });
  const baseChoices = choose("Base");
  const addonChoices = choose("Addon");
  const member = makeMod({
    id: "member-a",
    attributes: { fileMD5: "md5-a", fileName: "a.7z", installerChoices: baseChoices },
  });
  const base = (rule: Partial<IModRule> = {}) =>
    createCollection("base", "Base", [
      makeRule({ reference: { fileMD5: "md5-a" }, installerChoices: baseChoices, ...rule }),
    ]);
  const addon = createCollection("addon", "Addon", [
    makeRule({ reference: { fileMD5: "md5-a" }, installerChoices: addonChoices }),
  ]);

  it("is true when another collection asks for the mod as it is installed", () => {
    const mods = toMap(base(), addon, member);

    expect(isUsedByOtherCollection(mods, ["member-a"], "addon")).toBe(true);
  });

  it("is true when the other collection asks for no particular install spec", () => {
    const mods = toMap(base({ installerChoices: undefined }), addon, member);

    expect(isUsedByOtherCollection(mods, ["member-a"], "addon")).toBe(true);
  });

  it("is false when only the installing collection has the mod as a member", () => {
    const mods = toMap(base(), member);

    expect(isUsedByOtherCollection(mods, ["member-a"], "base")).toBe(false);
  });

  it("is false when the other collection asks for a different install spec", () => {
    const mods = toMap(base({ installerChoices: addonChoices }), addon, member);

    expect(isUsedByOtherCollection(mods, ["member-a"], "addon")).toBe(false);
  });

  it("is false when the other collection's rule is ignored", () => {
    const mods = toMap(base({ ignored: true }), addon, member);

    expect(isUsedByOtherCollection(mods, ["member-a"], "addon")).toBe(false);
  });

  it("is false when the other collection only orders the mod", () => {
    const mods = toMap(base({ type: "before" }), addon, member);

    expect(isUsedByOtherCollection(mods, ["member-a"], "addon")).toBe(false);
  });

  it("is false for a mod outside every collection", () => {
    const standalone = makeMod({ id: "standalone", attributes: { fileMD5: "md5-x" } });
    const mods = toMap(base(), addon, member, standalone);

    expect(isUsedByOtherCollection(mods, ["standalone", "missing"], "addon")).toBe(false);
  });
});

describe("ignorePinnedCollectionRules", () => {
  const GAME = VortexGameId("skyrimse");
  const memberA = makeMod({ id: "member-a", attributes: { fileMD5: "md5-a", version: "1.0.0" } });
  const memberB = makeMod({ id: "member-b", attributes: { fileMD5: "md5-b", version: "1.0.0" } });

  const rulesOf = (harness: IApiHarness, collectionId: string) =>
    harness.getState().persistent.mods[GAME][collectionId].rules;

  test("ignores the rule that pins the updated mod's version", ({ makeApi }) => {
    const pinned = requiresRule("md5-a");
    const harness = makeApi({
      mods: { [GAME]: toMap(createCollection("col-1", "Pack", [pinned]), memberA) },
    });

    ignorePinnedCollectionRules(harness.api, GAME, ["member-a"]);

    expect(rulesOf(harness, "col-1")).toEqual([{ ...pinned, ignored: true }]);
  });

  test("leaves a rule that follows the mod's latest version", ({ makeApi }) => {
    const latest = makeRule({
      reference: { fileMD5: "md5-a", logicalFileName: "a", versionMatch: "*" },
    });
    const harness = makeApi({
      mods: { [GAME]: toMap(createCollection("col-1", "Pack", [latest]), memberA) },
    });

    ignorePinnedCollectionRules(harness.api, GAME, ["member-a"]);

    expect(rulesOf(harness, "col-1")).toEqual([latest]);
  });

  test("leaves the rule of an optional member", ({ makeApi }) => {
    const optional = makeRule({ type: "recommends", reference: { fileMD5: "md5-a" } });
    const harness = makeApi({
      mods: { [GAME]: toMap(createCollection("col-1", "Pack", [optional]), memberA) },
    });

    ignorePinnedCollectionRules(harness.api, GAME, ["member-a"]);

    expect(rulesOf(harness, "col-1")).toEqual([optional]);
  });

  test("leaves the rules of members that are not updated", ({ makeApi }) => {
    const pinnedA = requiresRule("md5-a");
    const pinnedB = requiresRule("md5-b");
    const harness = makeApi({
      mods: {
        [GAME]: toMap(createCollection("col-1", "Pack", [pinnedA, pinnedB]), memberA, memberB),
      },
    });

    ignorePinnedCollectionRules(harness.api, GAME, ["member-a"]);

    expect(rulesOf(harness, "col-1")).toEqual([{ ...pinnedA, ignored: true }, pinnedB]);
  });

  test("ignores the pinning rule in every collection the mod belongs to", ({ makeApi }) => {
    const pinned = requiresRule("md5-a");
    const harness = makeApi({
      mods: {
        [GAME]: toMap(
          createCollection("col-1", "Pack", [pinned]),
          createCollection("col-2", "Other Pack", [pinned]),
          memberA,
        ),
      },
    });

    ignorePinnedCollectionRules(harness.api, GAME, ["member-a"]);

    expect(rulesOf(harness, "col-1")).toEqual([{ ...pinned, ignored: true }]);
    expect(rulesOf(harness, "col-2")).toEqual([{ ...pinned, ignored: true }]);
  });

  test("leaves the pin of a collection the user owns", ({ makeApi }) => {
    const pinned = requiresRule("md5-a");
    const own = makeInstalledCollection({
      id: "own",
      attributes: { uploaderId: 42 },
      rules: [pinned],
    });
    const harness = makeApi({
      mods: { [GAME]: toMap(createCollection("col-1", "Pack", [pinned]), own, memberA) },
      userInfo: { userId: 42 },
    });

    ignorePinnedCollectionRules(harness.api, GAME, ["member-a"]);

    expect(rulesOf(harness, "col-1")).toEqual([{ ...pinned, ignored: true }]);
    expect(rulesOf(harness, "own")).toEqual([pinned]);
  });
});

describe("repointOwnCollectionPins", () => {
  const GAME = VortexGameId("skyrimse");
  const USER = 42;

  const nexusFile = (fileId: number, version: string, fileMD5: string) => ({
    source: "nexus",
    modId: 12604,
    fileId,
    version,
    fileMD5,
    fileSize: fileId * 100,
    logicalFileName: "SkyUI",
    fileName: `SkyUI-v${fileId}.7z`,
  });
  // an update replaces the mod under the same id
  const previous = makeMod({
    id: "skyui",
    attributes: { ...nexusFile(1, "1.0.0", "md5-old"), referenceTag: "skyui-tag" },
  });
  const updated = makeMod({ id: "skyui", attributes: nexusFile(2, "1.1.0", "md5-new") });

  // a member rule as installing a published collection writes it, pinned to the exact file
  const pinned = makeRule({
    reference: {
      description: "SkyUI",
      fileMD5: "md5-old",
      fileSize: 100,
      versionMatch: "1.0.0",
      logicalFileName: "SkyUI",
      fileExpression: "SkyUI-v1",
      repo: { repository: "nexus", gameId: "skyrimse", modId: "12604", fileId: "1" },
      tag: "skyui-tag",
    },
  });

  const collectionOf = (uploaderId: number, rules: IModRule[]) =>
    makeInstalledCollection({ id: "col", attributes: { uploaderId }, rules });

  const setUp = (makeApi: IHarnessFixtures["makeApi"], collection: IMod, mod: IMod = updated) =>
    makeApi({
      mods: { [GAME]: toMap(collection, mod) },
      userInfo: { userId: USER },
    });

  const rulesOf = (harness: IApiHarness) => harness.getState().persistent.mods[GAME].col.rules;

  test("moves the user's pin to the update, so the collection still finds the mod", ({
    makeApi,
  }) => {
    const harness = setUp(makeApi, collectionOf(USER, [pinned]));

    repointOwnCollectionPins(harness.api, GAME, previous, "skyui");

    const [rule] = rulesOf(harness);
    expect(rule).toEqual({
      ...pinned,
      reference: {
        ...pinned.reference,
        fileMD5: "md5-new",
        fileSize: 200,
        versionMatch: "1.1.0",
        fileExpression: "SkyUI-v2",
        repo: { ...pinned.reference.repo, fileId: "2" },
      },
    });
    expect(findModByRef(rule.reference, harness.getState().persistent.mods[GAME])?.id).toBe(
      "skyui",
    );
  });

  test("leaves another curator's pin", ({ makeApi }) => {
    const harness = setUp(makeApi, collectionOf(7, [pinned]));

    repointOwnCollectionPins(harness.api, GAME, previous, "skyui");

    expect(rulesOf(harness)).toEqual([pinned]);
  });

  test("leaves a rule that follows the mod's latest version", ({ makeApi }) => {
    const latest = makeRule({
      reference: { ...pinned.reference, fileMD5: undefined, versionMatch: "*" },
    });
    const harness = setUp(makeApi, collectionOf(USER, [latest]));

    repointOwnCollectionPins(harness.api, GAME, previous, "skyui");

    expect(rulesOf(harness)).toEqual([latest]);
  });

  test("leaves the pin of a mod the update did not replace", ({ makeApi }) => {
    const other = makeRule({ reference: { fileMD5: "md5-unrelated", versionMatch: "2.0.0" } });
    const harness = setUp(makeApi, collectionOf(USER, [other]));

    repointOwnCollectionPins(harness.api, GAME, previous, "skyui");

    expect(rulesOf(harness)).toEqual([other]);
  });

  test("ignores a pin it can't move to the update", ({ makeApi }) => {
    // a bundled member has no hash or Nexus file to match on, only its archive name, and this
    // update has none
    const bundled = makeRule({
      reference: { versionMatch: "1.0.0", logicalFileName: "SkyUI", fileExpression: "SkyUI-v1" },
    });
    const nameless = makeMod({
      id: "skyui",
      attributes: { ...nexusFile(2, "1.1.0", "md5-new"), fileName: undefined },
    });
    const harness = setUp(makeApi, collectionOf(USER, [bundled]), nameless);

    repointOwnCollectionPins(harness.api, GAME, previous, "skyui");

    expect(rulesOf(harness)).toEqual([{ ...bundled, ignored: true }]);
  });
});

describe("isOwnCollection", () => {
  const USER = 42;

  const collectionWith = (attributes: IMod["attributes"]): IMod =>
    makeInstalledCollection({ attributes });

  it("owns a workshop collection that was never uploaded", () => {
    expect(isOwnCollection(collectionWith({ editable: true }), undefined)).toBe(true);
  });

  it("owns a workshop collection made while logged in, after logging out", () => {
    expect(isOwnCollection(collectionWith({ editable: true, uploaderId: USER }), undefined)).toBe(
      true,
    );
  });

  it("does not own an uploaded workshop collection that has no uploader yet", () => {
    expect(isOwnCollection(collectionWith({ editable: true, collectionId: 5 }), USER)).toBe(false);
  });

  it("owns a collection the user uploaded", () => {
    expect(isOwnCollection(collectionWith({ uploaderId: USER }), USER)).toBe(true);
    expect(isOwnCollection(collectionWith({ editable: true, uploaderId: USER }), USER)).toBe(true);
  });

  it("does not own a collection another curator uploaded, even one being edited", () => {
    expect(isOwnCollection(collectionWith({ uploaderId: 7 }), USER)).toBe(false);
    expect(
      isOwnCollection(collectionWith({ editable: true, collectionId: 5, uploaderId: 7 }), USER),
    ).toBe(false);
  });

  it("does not own an uploaded collection while the user is unknown", () => {
    expect(isOwnCollection(collectionWith({ uploaderId: USER }), undefined)).toBe(false);
  });

  it("does not own an installed collection with no uploader", () => {
    expect(isOwnCollection(collectionWith({}), USER)).toBe(false);
  });

  it("is never true for a mod that is not a collection", () => {
    expect(isOwnCollection(makeMod({ attributes: { editable: true } }), USER)).toBe(false);
  });
});

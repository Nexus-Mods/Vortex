import { VortexGameId } from "@vortex/shared";
import { beforeEach, describe, expect, vi } from "vitest";

import { makeInstalledCollection, makeMod, makeRule } from "../../../../test-utils/builders";
import { type IHarnessFixtures, test } from "../../../../test-utils/harnessTest";
import type { IApiHarness } from "../../../../test-utils/harnessTypes";
import {
  askCollectionUpdate,
  type CollectionUpdateChoice,
} from "../collection_update_prompt/collectionUpdatePrompt";
import { confirmCollectionModUpdate, selectModsToUpdate } from "./collectionUpdateWarning";

vi.mock("../../../../util/log", () => ({
  log: vi.fn(),
}));

vi.mock("../collection_update_prompt/collectionUpdatePrompt", () => ({
  askCollectionUpdate: vi.fn(),
}));

const GAME = VortexGameId("skyrimse");

const ask = vi.mocked(askCollectionUpdate);
const userChooses = (choice: CollectionUpdateChoice) => ask.mockResolvedValue(choice);

const memberRule = makeRule({ reference: { fileMD5: "md5-member" } });
const otherMemberRule = makeRule({ reference: { fileMD5: "md5-other-member" } });
const member = makeMod({ id: "member", attributes: { fileMD5: "md5-member" } });
const otherMember = makeMod({ id: "other-member", attributes: { fileMD5: "md5-other-member" } });
const standalone = makeMod({ id: "standalone", attributes: { fileMD5: "md5-standalone" } });
const collection = makeInstalledCollection({
  id: "col",
  attributes: { customFileName: "Pack" },
  rules: [memberRule, otherMemberRule],
});
const mods = { member, "other-member": otherMember, standalone, col: collection };

const makeWarningApi = (makeApi: IHarnessFixtures["makeApi"]): IApiHarness =>
  makeApi({ mods: { [GAME]: mods } });

const collectionRules = (harness: IApiHarness) =>
  harness.getState().persistent.mods[GAME].col.rules;

beforeEach(() => {
  ask.mockReset();
});

describe("confirmCollectionModUpdate", () => {
  test("resolves true without asking for a mod in no collection", async ({ makeApi }) => {
    const harness = makeWarningApi(makeApi);

    await expect(confirmCollectionModUpdate(harness.api, GAME, "standalone")).resolves.toBe(true);

    expect(ask).not.toHaveBeenCalled();
  });

  test("resolves true and ignores the collection's pin when the user updates anyway", async ({
    makeApi,
  }) => {
    const harness = makeWarningApi(makeApi);
    userChooses("all");

    await expect(confirmCollectionModUpdate(harness.api, GAME, "member")).resolves.toBe(true);
    expect(collectionRules(harness)).toEqual([{ ...memberRule, ignored: true }, otherMemberRule]);
  });

  test("resolves false and keeps the collection's pin when the user cancels", async ({
    makeApi,
  }) => {
    const harness = makeWarningApi(makeApi);
    userChooses("cancel");

    await expect(confirmCollectionModUpdate(harness.api, GAME, "member")).resolves.toBe(false);
    expect(collectionRules(harness)).toEqual([memberRule, otherMemberRule]);
  });

  test("asks about the collections the mod belongs to", async ({ makeApi }) => {
    const harness = makeWarningApi(makeApi);
    userChooses("cancel");

    await confirmCollectionModUpdate(harness.api, GAME, "member");

    expect(ask).toHaveBeenCalledWith({ kind: "single", collectionNames: ["Pack"] });
  });
});

describe("selectModsToUpdate", () => {
  test("passes straight through when no mod is in a collection", async ({ makeApi }) => {
    const harness = makeWarningApi(makeApi);

    await expect(selectModsToUpdate(harness.api, GAME, ["standalone"])).resolves.toEqual([
      "standalone",
    ]);

    expect(ask).not.toHaveBeenCalled();
  });

  test("updates everything and ignores the collection's pins when the user chooses to", async ({
    makeApi,
  }) => {
    const harness = makeWarningApi(makeApi);
    userChooses("all");

    await expect(
      selectModsToUpdate(harness.api, GAME, ["member", "other-member", "standalone"]),
    ).resolves.toEqual(["member", "other-member", "standalone"]);
    expect(collectionRules(harness)).toEqual([
      { ...memberRule, ignored: true },
      { ...otherMemberRule, ignored: true },
    ]);
  });

  test("drops collection mods when the user chooses non-collection only", async ({ makeApi }) => {
    const harness = makeWarningApi(makeApi);
    userChooses("non-collection");

    await expect(selectModsToUpdate(harness.api, GAME, ["member", "standalone"])).resolves.toEqual([
      "standalone",
    ]);
    expect(collectionRules(harness)).toEqual([memberRule, otherMemberRule]);
  });

  test("updates nothing when the user cancels", async ({ makeApi }) => {
    const harness = makeWarningApi(makeApi);
    userChooses("cancel");

    await expect(selectModsToUpdate(harness.api, GAME, ["member", "standalone"])).resolves.toEqual(
      [],
    );
  });

  test("lists each collection once and reports that non-collection mods are in the batch", async ({
    makeApi,
  }) => {
    const harness = makeWarningApi(makeApi);
    userChooses("cancel");

    await selectModsToUpdate(harness.api, GAME, ["member", "other-member", "standalone"]);

    expect(ask).toHaveBeenCalledWith({
      kind: "batch",
      collectionNames: ["Pack"],
      hasNonCollectionMods: true,
    });
  });

  test("reports when every mod in the batch is in a collection", async ({ makeApi }) => {
    const harness = makeWarningApi(makeApi);
    userChooses("cancel");

    await selectModsToUpdate(harness.api, GAME, ["member", "other-member"]);

    expect(ask).toHaveBeenCalledWith({
      kind: "batch",
      collectionNames: ["Pack"],
      hasNonCollectionMods: false,
    });
  });
});

describe("collections the user owns", () => {
  const USER = 42;

  const ownMemberRule = makeRule({ reference: { fileMD5: "md5-own-member" } });
  const ownMember = makeMod({ id: "own-member", attributes: { fileMD5: "md5-own-member" } });
  const workshop = makeInstalledCollection({
    id: "workshop",
    attributes: { customFileName: "My Workshop Pack", editable: true, uploaderId: USER },
    rules: [ownMemberRule],
  });
  const published = makeInstalledCollection({
    id: "published",
    attributes: { customFileName: "My Published Pack", uploaderId: USER },
    rules: [ownMemberRule],
  });

  const makeOwnerApi = (
    makeApi: IHarnessFixtures["makeApi"],
    userId: number | undefined,
  ): IApiHarness =>
    makeApi({
      mods: { [GAME]: { ...mods, "own-member": ownMember, workshop, published } },
      userInfo: userId === undefined ? undefined : { userId },
    });

  const rulesOf = (harness: IApiHarness, collectionId: string) =>
    harness.getState().persistent.mods[GAME][collectionId].rules;

  test("updates a mod only in the user's collections without asking", async ({ makeApi }) => {
    const harness = makeOwnerApi(makeApi, USER);

    await expect(confirmCollectionModUpdate(harness.api, GAME, "own-member")).resolves.toBe(true);

    expect(ask).not.toHaveBeenCalled();
    expect(rulesOf(harness, "published")).toEqual([{ ...ownMemberRule, ignored: true }]);
  });

  test("passes a batch of the user's own collection mods straight through", async ({ makeApi }) => {
    const harness = makeOwnerApi(makeApi, USER);

    await expect(
      selectModsToUpdate(harness.api, GAME, ["own-member", "standalone"]),
    ).resolves.toEqual(["own-member", "standalone"]);

    expect(ask).not.toHaveBeenCalled();
    expect(rulesOf(harness, "published")).toEqual([{ ...ownMemberRule, ignored: true }]);
  });

  test("still asks when the user isn't known, naming the uploaded collection", async ({
    makeApi,
  }) => {
    const harness = makeOwnerApi(makeApi, undefined);
    userChooses("cancel");

    await expect(confirmCollectionModUpdate(harness.api, GAME, "own-member")).resolves.toBe(false);

    expect(ask).toHaveBeenCalledWith({ kind: "single", collectionNames: ["My Published Pack"] });
    expect(rulesOf(harness, "published")).toEqual([ownMemberRule]);
  });

  test("asks only about another curator's collections, treating the user's own as free", async ({
    makeApi,
  }) => {
    const harness = makeOwnerApi(makeApi, USER);
    userChooses("non-collection");

    await expect(
      selectModsToUpdate(harness.api, GAME, ["member", "own-member", "standalone"]),
    ).resolves.toEqual(["own-member", "standalone"]);

    expect(ask).toHaveBeenCalledWith({
      kind: "batch",
      collectionNames: ["Pack"],
      hasNonCollectionMods: true,
    });
    expect(rulesOf(harness, "col")).toEqual([memberRule, otherMemberRule]);
    expect(rulesOf(harness, "published")).toEqual([{ ...ownMemberRule, ignored: true }]);
  });
});

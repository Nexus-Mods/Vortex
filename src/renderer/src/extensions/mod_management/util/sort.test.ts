import { parseError } from "@vortex/shared";
import { beforeEach, describe, expect, vi } from "vitest";

import {
  makeCollectionModRule,
  makeMod,
  makeProfile,
  makeProfileMod,
  makeRule,
} from "../../../test-utils/builders";
import { test } from "../../../test-utils/harnessTest";
import sortMods, { doSortMods } from "./sort";

const after = (target: string) => makeRule({ type: "after", reference: { id: target } });

// mods a and b, each loading after the other
const twoModCycle = (rule = after) => [
  makeMod({ id: "a", rules: [rule("b")] }),
  makeMod({ id: "b", rules: [rule("a")] }),
];

// the kind of error a sort fails with, or undefined if it succeeds
const failureKind = (sorting: Promise<unknown>) =>
  sorting.then(
    () => undefined,
    (err: unknown) => parseError(err).data.kind,
  );

// the metadata of each log line with this message, in order
const logged = (message: string): unknown[] =>
  vi
    .mocked(window.api)
    .log.mock.calls.filter((call) => call[1] === message)
    .map((call) => JSON.parse(String(call[2])));

describe("sortMods", () => {
  beforeEach(() => {
    vi.mocked(window.api).log.mockClear();
  });

  test("logs the rules that form a cycle, with their origin", async ({ makeApi }) => {
    // a after b (the user), b and c after the next (collections), d after a (metadata)
    const userRule = after("b");
    const collectionRule = makeCollectionModRule({ type: "after", reference: { id: "c" } });
    const fromCollectionRule = makeRule({
      type: "after",
      reference: { id: "d" },
      extra: { fromCollection: "collection-1" },
    });
    const metadataRule = after("a");
    const mods = [
      makeMod({ id: "a", rules: [userRule] }),
      makeMod({ id: "b", rules: [collectionRule] }),
      makeMod({ id: "c", rules: [fromCollectionRule] }),
      makeMod({ id: "d", attributes: { fileMD5: "md5-d" } }),
    ];
    const h = makeApi();
    h.api.lookupModMeta = vi
      .fn()
      .mockImplementation((details: { fileMD5?: string }) =>
        Promise.resolve(
          details.fileMD5 === "md5-d" ? [{ key: "d", value: { rules: [metadataRule] } }] : [],
        ),
      );

    expect(await failureKind(sortMods("cycle-origin", mods, h.api))).toBe("cycle-error");

    expect(logged("mod rules contain cycles")).toEqual([
      {
        gameId: "cycle-origin",
        cycles: [
          {
            mods: ["a", "b", "c", "d"],
            rules: expect.arrayContaining([
              { mod: "a", rule: userRule, target: "b", origin: "user or extension" },
              { mod: "b", rule: collectionRule, target: "c", origin: "collection" },
              { mod: "c", rule: fromCollectionRule, target: "d", origin: "collection" },
              { mod: "d", rule: metadataRule, target: "a", origin: "metadata" },
            ]),
          },
        ],
      },
    ]);
  });

  test("logs the same cycles once", async ({ makeApi }) => {
    const h = makeApi();

    await failureKind(sortMods("cycle-once", twoModCycle(), h.api));
    // the same cycle, sorted with another mod
    await failureKind(sortMods("cycle-once", [...twoModCycle(), makeMod({ id: "c" })], h.api));

    expect(logged("mod rules contain cycles")).toHaveLength(1);
  });

  test("logs the same cycles once after matching caches their targets", async ({ makeApi }) => {
    const h = makeApi();
    const hinted = (target: string) =>
      makeRule({ type: "after", reference: { id: target, idHint: target } });

    await failureKind(sortMods("cycle-hinted", twoModCycle(), h.api));
    await failureKind(sortMods("cycle-hinted", twoModCycle(hinted), h.api));

    expect(logged("mod rules contain cycles")).toHaveLength(1);
  });

  test("logs when the cycles are resolved", async ({ makeApi }) => {
    const h = makeApi();
    const [a] = twoModCycle();

    await failureKind(sortMods("cycle-resolved", twoModCycle(), h.api));
    await sortMods("cycle-resolved", [a, makeMod({ id: "b" })], h.api);

    expect(logged("mod rule cycles resolved")).toEqual([{ gameId: "cycle-resolved" }]);
  });

  test("clears the blocked deployment notice once sorting succeeds", async ({ makeApi }) => {
    const h = makeApi();

    await sortMods("cycle-notice", [makeMod({ id: "a" })], h.api);

    expect(h.dismissedNotifications).toContain("deployment-blocked-by-cycles");
  });

  test("keeps a cycle open while a sort leaves its mods out", async ({ makeApi }) => {
    const h = makeApi();

    await failureKind(sortMods("cycle-subset", twoModCycle(), h.api));
    await sortMods("cycle-subset", [makeMod({ id: "c" })], h.api);

    expect(logged("mod rule cycles resolved")).toEqual([]);
  });

  test("passes a deployment's cycles on with their mods", async ({ makeApi }) => {
    const h = makeApi();
    const profile = makeProfile({
      gameId: "cycle-deploy",
      modState: { a: makeProfileMod(), b: makeProfileMod() },
    });
    const [a, b] = twoModCycle();

    const err = await doSortMods(h.api, profile, { a, b }).catch(
      (unknownErr: unknown) => unknownErr,
    );

    expect(parseError(err).data).toEqual({
      kind: "cycle-error",
      cycles: [expect.arrayContaining(["a", "b"])],
    });
  });

  test("logs nothing when there are no cycles", async ({ makeApi }) => {
    const h = makeApi();

    await sortMods(
      "no-cycle",
      [makeMod({ id: "a", rules: [after("b")] }), makeMod({ id: "b" })],
      h.api,
    );

    expect(logged("mod rules contain cycles")).toEqual([]);
    expect(logged("mod rule cycles resolved")).toEqual([]);
  });
});

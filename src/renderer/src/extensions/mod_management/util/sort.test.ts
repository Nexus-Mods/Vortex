import { VortexGameId } from "@vortex/shared";
import { CycleError } from "@vortex/shared/errors";
import { describe, expect, vi } from "vitest";

import { makeMod } from "../../../test-utils/builders";
import { test } from "../../../test-utils/harnessTest";
import type { IExtensionApi } from "../../../types/IExtensionContext";
import type { IMod, IModRule } from "../types/IMod";
import sortMods from "./sort";

const GAME_ID = VortexGameId("fallout4");
const BASE_MD5 = "a528643a4cb6b006c0ca601e419f6e34";

/** Mod 53545 from A StoryWealth, holding these rules. */
function enclaveBase(rules: IModRule[]): IMod {
  return makeMod({
    id: "enclave-base",
    attributes: { fileMD5: BASE_MD5, logicalFileName: "Enclave X-02 Power Armor" },
    rules,
  });
}
const other: IMod = makeMod({ id: "other" });

describe("sortMods", () => {
  function apiFor(api: IExtensionApi): IExtensionApi {
    // no meta server here: the mods' own rules are all there is
    return { ...api, lookupModMeta: vi.fn().mockResolvedValue([]) };
  }

  test("ignores a load-order rule earlier versions stored from a mod to itself", async ({
    makeApi,
  }) => {
    // stored as the collection's reference, and as resolved to an id
    const storedByOlder: IModRule = {
      type: "after",
      reference: {
        fileMD5: BASE_MD5,
        versionMatch: "*",
        logicalFileName: "Enclave X-02 Power Armor",
      },
    };
    const storedByNewer: IModRule = {
      type: "after",
      reference: { id: "enclave-base", idHint: "enclave-base" },
    };
    const h = makeApi({});

    const sorted = await sortMods(
      GAME_ID,
      [
        enclaveBase([storedByOlder, storedByNewer, { type: "after", reference: { id: "other" } }]),
        other,
      ],
      apiFor(h.api),
    );

    // the self-rules are ignored, the rule to another mod still orders
    expect(sorted.map((mod) => mod.id)).toEqual(["other", "enclave-base"]);
  });

  test("still reports a cycle between two mods", async ({ makeApi }) => {
    const h = makeApi({});
    const a = makeMod({ id: "a", rules: [{ type: "after", reference: { id: "b" } }] });
    const b = makeMod({ id: "b", rules: [{ type: "after", reference: { id: "a" } }] });

    await expect(sortMods(GAME_ID, [a, b], apiFor(h.api))).rejects.toBeInstanceOf(CycleError);
  });
});

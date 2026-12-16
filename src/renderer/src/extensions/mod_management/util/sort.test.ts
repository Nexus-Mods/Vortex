import { describe, expect } from "vitest";

import { makeMod, makeRule } from "../../../test-utils/builders";
import { test } from "../../../test-utils/harnessTest";
import sortMods from "./sort";

describe("sortMods", () => {
  test("sorts a mod whose load-order rule points at itself", async ({ makeApi }) => {
    // a rule a 2.12.0 collection install put on the wrong mod: "Enclave loads after Enclave"
    const enclave = makeMod({
      id: "enclave",
      rules: [makeRule({ type: "after", reference: { id: "enclave" } })],
    });
    const armaments = makeMod({
      id: "armaments",
      rules: [makeRule({ type: "after", reference: { id: "enclave" } })],
    });
    const h = makeApi();

    const sorted = await sortMods("fallout4", [armaments, enclave], h.api);

    expect(sorted.map((mod) => mod.id)).toEqual(["enclave", "armaments"]);
  });

  test("orders a mod after another mod sharing its file name", async ({ makeApi }) => {
    const sharedName = "Enclave X-02 Power Armor";
    // the rule's hash is outdated, so it can only match by the shared name
    const armaments = makeMod({
      id: "armaments",
      attributes: { logicalFileName: sharedName },
      rules: [
        makeRule({
          type: "after",
          reference: { versionMatch: "*", logicalFileName: sharedName, fileMD5: "md5-older" },
        }),
      ],
    });
    const powerArmor = makeMod({ id: "power-armor", attributes: { logicalFileName: sharedName } });
    const h = makeApi();

    const sorted = await sortMods("fallout4", [armaments, powerArmor], h.api);

    expect(sorted.map((mod) => mod.id)).toEqual(["power-armor", "armaments"]);
  });
});

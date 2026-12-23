import * as nodeFs from "fs";
import * as os from "os";
import * as path from "path";

import { VortexGameId } from "@vortex/shared";
import { describe, expect, vi } from "vitest";

import { managerInternals } from "../../test-utils/builders";
import type { IInstallManagerHarness } from "../../test-utils/harnessTypes";
import { test } from "../../test-utils/installManagerTest";
import * as fs from "../../util/fs";
import getNormalizeFunc from "../../util/getNormalizeFunc";
import type { IInstruction } from "./types/IInstallResult";

vi.mock("../../util/log", () => {
  const log = vi.fn();
  return { default: log, log };
});
// The result must not depend on the drive that the tests run on.
vi.mock("../../util/getNormalizeFunc", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  default: vi.fn(),
}));

const copy = (source: string, destination: string): IInstruction => ({
  type: "copy",
  source,
  destination,
});

/** Runs the instructions and returns which source was linked to which destination. */
async function install(h: IInstallManagerHarness, copies: IInstruction[], caseSensitive: boolean) {
  vi.mocked(getNormalizeFunc).mockResolvedValue((input) =>
    caseSensitive ? input : input.toUpperCase(),
  );
  const link = vi.spyOn(fs, "linkAsync").mockResolvedValue(undefined);
  const root = nodeFs.mkdtempSync(path.join(os.tmpdir(), "vortex-duplicates-"));
  try {
    const temp = path.join(root, "mod.installing");
    const destination = path.join(root, "mod");
    await managerInternals(h.manager).extractArchive(
      h.api,
      "mod.7z",
      temp,
      destination,
      copies,
      VortexGameId("skyrimse"),
    );
    return link.mock.calls.map(([from, to]) => [
      path.relative(temp, from),
      path.relative(destination, to),
    ]);
  } finally {
    link.mockRestore();
    nodeFs.rmSync(root, { recursive: true, force: true });
  }
}

describe("installing files that more than one instruction supplies", () => {
  const differInCase = [
    copy("base.nif", path.join("Meshes", "body.nif")),
    copy("other.nif", path.join("meshes", "other.nif")),
    copy("override.nif", path.join("meshes", "body.NIF")),
  ];

  test("links only the last one where paths that differ in case are the same file", async ({
    makeInstallManager,
  }) => {
    expect(await install(makeInstallManager(), differInCase, false)).toEqual([
      ["override.nif", path.join("meshes", "body.NIF")],
      ["other.nif", path.join("meshes", "other.nif")],
    ]);
  });

  test("links both where paths that differ in case are different files", async ({
    makeInstallManager,
  }) => {
    expect(await install(makeInstallManager(), differInCase, true)).toHaveLength(3);
  });

  test("links only the last one when the paths are spelled the same", async ({
    makeInstallManager,
  }) => {
    const copies = [copy("base.esp", "mod.esp"), copy("override.esp", "mod.esp")];
    expect(await install(makeInstallManager(), copies, true)).toEqual([
      ["override.esp", "mod.esp"],
    ]);
  });
});

import { describe, expect, test } from "vitest";

import { makeDiskEntry, makeDiskScan } from "../../../test-utils/lockfileBuilders";
import { entryIndexAt } from "./deploymentPlan";

describe("entryIndexAt", () => {
  const scan = makeDiskScan({
    roots: [
      "/fixture-root/appdata",
      "/fixture-root/appdata.bak",
      "/fixture-root/appdata2",
      "/fixture-root/game/Data",
    ],
    entries: [
      "/fixture-root/appdata.bak/plugins.txt",
      "/fixture-root/appdata/loadorder.txt",
      "/fixture-root/appdata/plugins.txt",
      "/fixture-root/appdata2/plugins.txt",
      "/fixture-root/game/Data/SkyUI_SE.esp",
      "/fixture-root/game/Data/Textures/sky.dds",
    ].map((path) => makeDiskEntry({ path })),
  });

  const pathAt = (destinationPath: string) =>
    scan.entries[entryIndexAt(scan, destinationPath) ?? -1]?.path;

  test("finds the entry in its own folder, beside folders whose name starts the same", () => {
    expect(pathAt("/fixture-root/appdata/plugins.txt")).toBe("/fixture-root/appdata/plugins.txt");
  });

  test("finds the entry whose folders the disk spells differently", () => {
    expect(pathAt("/fixture-root/game/data/textures/SKY.dds")).toBe(
      "/fixture-root/game/Data/Textures/sky.dds",
    );
  });

  test("finds the entry directly in a drive's root folder", () => {
    const driveScan = makeDiskScan({
      roots: ["C:/"],
      entries: [makeDiskEntry({ path: "C:/plugins.txt" })],
    });

    expect(entryIndexAt(driveScan, "C:/plugins.txt")).toBe(0);
  });

  test("finds nothing at a path the scan has no entry at", () => {
    expect(entryIndexAt(scan, "/fixture-root/appdata/missing.txt")).toBeUndefined();
  });
});

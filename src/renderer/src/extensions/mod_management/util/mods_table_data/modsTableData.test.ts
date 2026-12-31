import { VortexGameId } from "@vortex/shared";
import { describe, expect, it } from "vitest";

import { makeDownload } from "../../../../test-utils/builders";
import type { IDownload } from "../../../download_management/types/IDownload";
import type { IProfileMod } from "../../../profile_management/types/IProfile";
import type { IMod } from "../../types/IMod";
import groupMods from "../modGrouping";
import { type IModsTableDataInput, makeModsTableData } from "./modsTableData";

const gameId = VortexGameId("skyrimse");

const mod = (id: string, attributes: object = {}, extra: object = {}) =>
  ({ id, type: "", state: "installed", attributes, ...extra }) as unknown as IMod;

const on: IProfileMod = { enabled: true, enabledTime: 0 };

const input = (overrides: Partial<IModsTableDataInput> = {}): IModsTableDataInput => ({
  gameId,
  mods: {},
  modState: {},
  downloads: {},
  downloadInfo: new Map(),
  ...overrides,
});

describe("makeModsTableData", () => {
  it("joins each mod with its state in the profile, off where it has none", () => {
    const build = makeModsTableData();
    const { modsWithState } = build(
      input({ mods: { a: mod("a"), b: mod("b") }, modState: { a: on } }),
    );

    expect(modsWithState.a.enabled).toBe(true);
    expect(modsWithState.b.enabled).toBe(false);
  });

  it("lists a finished download of the game that isn't installed, once its details are known", () => {
    const download = makeDownload({
      id: "d",
      state: "finished",
      fileTime: 5,
      installed: undefined,
    });
    const build = makeModsTableData();

    const before = build(input({ downloads: { d: download } }));
    const after = build(
      input({ downloads: { d: download }, downloadInfo: new Map([[download, { name: "Delta" }]]) }),
    );

    expect(before.modsWithState.d).toBeUndefined();
    expect(after.modsWithState.d).toMatchObject({
      id: "d",
      state: "downloaded",
      archiveId: "d",
      enabled: null,
      attributes: { name: "Delta", installTime: 5, wasInstalled: false },
    });
  });

  it("keeps a download's row while the details of its replaced download are worked out", () => {
    const download = makeDownload({ id: "d", state: "finished" });
    const build = makeModsTableData();
    const first = build(
      input({ downloads: { d: download }, downloadInfo: new Map([[download, { name: "Delta" }]]) }),
    );

    const next = build(input({ downloads: { d: { ...download, fileTime: 9 } } }));

    expect(next.modsWithState.d).toBe(first.modsWithState.d);
  });

  it("forgets a download's row once it's installed, so uninstalling it doesn't bring that back", () => {
    const download = makeDownload({ id: "d", state: "finished", installed: undefined });
    const build = makeModsTableData();
    build(
      input({ downloads: { d: download }, downloadInfo: new Map([[download, { name: "Delta" }]]) }),
    );
    build(input({ mods: { a: mod("a", {}, { archiveId: "d" }) }, downloads: { d: download } }));

    const uninstalled = build(input({ downloads: { d: { ...download, fileTime: 9 } } }));

    expect(uninstalled.modsWithState.d).toBeUndefined();
  });

  it("leaves out a download whose archive is installed, and another game's", () => {
    const installed = makeDownload({ id: "d", state: "finished" });
    const other = makeDownload({ id: "o", state: "finished", game: ["fallout4"] });
    const build = makeModsTableData();

    const { modsWithState } = build(
      input({
        mods: { a: mod("a", {}, { archiveId: "d" }) },
        downloads: { d: installed, o: other },
        downloadInfo: new Map<IDownload, object>([
          [installed, {}],
          [other, {}],
        ]),
      }),
    );

    expect(Object.keys(modsWithState)).toEqual(["a"]);
  });

  it("groups the mods as the classic table does, each group's first as its primary", () => {
    const mods = {
      a1: mod("a1", { modId: 1, logicalFileName: "A", version: "1.0.0" }),
      a2: mod("a2", { modId: 1, logicalFileName: "A", version: "2.0.0" }),
      b: mod("b", { modId: 2, logicalFileName: "B" }),
      c: mod("c"),
    };
    const modState = { a2: on, b: on };
    const { modsWithState, groupedMods, primaryMods } = makeModsTableData()(
      input({ mods, modState }),
    );

    const expected = groupMods(Object.values(modsWithState), {
      groupBy: "file",
      multipleEnabled: false,
    });
    expect(groupedMods).toEqual(Object.fromEntries(expected.map((group) => [group[0].id, group])));
    expect(primaryMods).toEqual(
      Object.fromEntries(expected.map((group) => [group[0].id, group[0]])),
    );
  });

  it("gives the same data while nothing it shows changes", () => {
    const build = makeModsTableData();
    const mods = { a: mod("a", { modId: 1 }) };
    const first = build(input({ mods, modState: { a: on } }));

    expect(build(input({ mods: { ...mods }, modState: { a: on } }))).toBe(first);
  });

  it("keeps every other mod's group as it was when one mod changes", () => {
    const build = makeModsTableData();
    const a = mod("a", { modId: 1 });
    const first = build(input({ mods: { a, b: mod("b", { modId: 2 }) } }));
    const next = build(input({ mods: { a, b: mod("b", { modId: 2, name: "Bravo" }) } }));

    expect(next.groupedMods.a).toBe(first.groupedMods.a);
    expect(next.modsWithState.a).toBe(first.modsWithState.a);
    expect(next.primaryMods.b.attributes).toEqual({ modId: 2, name: "Bravo" });
  });

  it("moves a mod between groups once its file changes", () => {
    const build = makeModsTableData();
    const a1 = mod("a1", { modId: 1, logicalFileName: "A" });
    build(input({ mods: { a1, a2: mod("a2", { modId: 1, logicalFileName: "A" }) } }));
    const next = build(input({ mods: { a1, a2: mod("a2", { modId: 1, logicalFileName: "Z" }) } }));

    expect(Object.keys(next.groupedMods).toSorted()).toEqual(["a1", "a2"]);
  });

  it("drops a removed mod and its group", () => {
    const build = makeModsTableData();
    build(input({ mods: { a: mod("a", { modId: 1 }), b: mod("b", { modId: 2 }) } }));
    const next = build(input({ mods: { a: mod("a", { modId: 1 }) } }));

    expect(Object.keys(next.primaryMods)).toEqual(["a"]);
    expect(next.modsWithState.b).toBeUndefined();
  });
});

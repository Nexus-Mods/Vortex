import { describe, expect, it } from "vitest";

import type { IModWithState } from "../../types/IModProps";
import {
  changedFilterKeys,
  filterMods,
  type IModsTableFilters,
  NO_MODS_TABLE_FILTERS,
} from "./modsTableFilters";

const mod = (id: string, overrides: Partial<IModWithState> = {}) =>
  ({ id, state: "installed", enabled: true, attributes: {}, ...overrides }) as IModWithState;

const isEnabled = (m: IModWithState) => !!m.enabled;

/** Attributes saying a newer file is out on Nexus Mods. */
const OUTDATED = { source: "nexus", fileId: 1, newestFileId: 2 };

const MODS = {
  on: mod("on"),
  off: mod("off", { enabled: false }),
  stale: mod("stale", { attributes: OUTDATED }),
  was: mod("was", { state: "downloaded", attributes: { wasInstalled: true } }),
  never: mod("never", { state: "downloaded" }),
  staleArchive: mod("staleArchive", { state: "downloaded", attributes: OUTDATED }),
  busy: mod("busy", { state: "installing" }),
  pack: mod("pack", { type: "collection" }),
};

const ids = (mods: { [id: string]: IModWithState }) => Object.keys(mods).sort();

const filtered = (filters: Partial<IModsTableFilters>) =>
  ids(filterMods(MODS, { ...NO_MODS_TABLE_FILTERS, ...filters }, isEnabled));

describe("filterMods", () => {
  it("keeps the same mods while nothing narrows them", () => {
    expect(filterMods(MODS, NO_MODS_TABLE_FILTERS, isEnabled)).toBe(MODS);
  });

  describe("by status", () => {
    it("keeps the ticked statuses only", () => {
      expect(filtered({ status: ["disabled", "uninstalled"] })).toEqual([
        "busy",
        "never",
        "off",
        "pack",
        "staleArchive",
        "was",
      ]);
    });

    it("keeps installing mods under any filter", () => {
      expect(filtered({ status: ["enabled"] })).toContain("busy");
    });

    it("keeps collections, whose groups head their members", () => {
      expect(filtered({ status: ["uninstalled"] })).toContain("pack");
    });
  });

  describe("by update status", () => {
    it("keeps mods with an update, for updates available", () => {
      expect(filtered({ update: "available" })).toEqual(["busy", "pack", "stale", "staleArchive"]);
    });

    it("keeps mods without one, for up to date", () => {
      expect(filtered({ update: "current" })).toEqual([
        "busy",
        "never",
        "off",
        "on",
        "pack",
        "was",
      ]);
    });

    it("sorts a downloaded mod as the Updates view's Version groups do", () => {
      expect(filtered({ status: ["uninstalled"], update: "available" })).toEqual([
        "busy",
        "pack",
        "staleArchive",
      ]);
    });
  });

  it("keeps only the mods both filters keep", () => {
    expect(filtered({ status: ["disabled"], update: "current" })).toEqual(["busy", "off", "pack"]);
  });
});

describe("changedFilterKeys", () => {
  it("says which filters differ, ignoring order", () => {
    expect(
      changedFilterKeys(
        { status: ["disabled", "enabled"], update: "all" },
        { status: ["enabled", "disabled"], update: "all" },
      ),
    ).toEqual([]);
    expect(
      changedFilterKeys({ status: ["enabled"], update: "all" }, NO_MODS_TABLE_FILTERS),
    ).toEqual(["status"]);
    expect(
      changedFilterKeys({ status: ["enabled"], update: "available" }, NO_MODS_TABLE_FILTERS),
    ).toEqual(["status", "update"]);
  });
});

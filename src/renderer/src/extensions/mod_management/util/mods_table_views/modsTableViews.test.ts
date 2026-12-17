import { describe, expect, it, vi } from "vitest";

// Nexus Mods identifies each file, so the update check can say which to update to.
vi.mock("../modSource", () => ({
  getModSource: (id: string) => ({ id, options: { supportsModId: true } }),
}));

import { makeModRow } from "@/test-utils/builders";

import { collectionsByMod } from "../../../collections/util/collectionsByMod";
import type { IModWithState } from "../../types/IModProps";
import { NO_COLLECTION, NO_MODS_TABLE_FILTERS } from "../mods_table_filters/modsTableFilters";
import {
  allModRows,
  availableViews,
  filterGroups,
  groupMods,
  type IModRowState,
  makeModRowCache,
  NO_COLLECTION_GROUP,
  modsInOtherGroups,
  sharedMods,
} from "./modsTableViews";

const t = ((key: string) => key) as Parameters<typeof groupMods>[2];

const mod = (id: string, name: string, extra: object = {}) =>
  ({ id, enabled: true, attributes: { name }, ...extra }) as unknown as IModWithState;

const collection = (id: string, name: string, memberIds: string[]) =>
  mod(id, name, {
    type: "collection",
    rules: memberIds.map((memberId) => ({ type: "requires", reference: { id: memberId } })),
  });

// Beta is only Xenon's; Gamma is Xenon's and Yttrium's and Zinc's; Alpha is in none.
const MODS = {
  a: mod("a", "Alpha"),
  b: mod("b", "Beta"),
  c: mod("c", "Gamma"),
  x: collection("x", "Xenon", ["b", "c"]),
  y: collection("y", "Yttrium", ["c"]),
  z: collection("z", "Zinc", ["c"]),
};

const group = (id: string) =>
  groupMods(MODS, "collection", t, collectionsByMod(MODS)).find((g) => g.id === id);

describe("sharedMods", () => {
  it("finds a collection's mods other collections have too, and names those, by name", () => {
    const shared = sharedMods(group("x"), collectionsByMod(MODS));

    expect(shared.rows.map(({ mod }) => mod.id)).toEqual(["c"]);
    expect(shared.collections).toEqual(["Yttrium", "Zinc"]);
  });

  it("counts any collection for a group that isn't one", () => {
    const authorGroup = { id: "author:Ann", label: "Ann", rows: group("x").rows };

    expect(sharedMods(authorGroup, collectionsByMod(MODS)).collections).toEqual([
      "Xenon",
      "Yttrium",
      "Zinc",
    ]);
  });

  it("finds none for the mods in no collection", () => {
    expect(sharedMods(group("no-collection"), collectionsByMod(MODS)).rows).toEqual([]);
  });

  it("names a collection with no name by its id", () => {
    const mods = { ...MODS, y: collection("y", "", ["c"]) };

    expect(sharedMods(group("x"), collectionsByMod(mods)).collections).toEqual(["y", "Zinc"]);
  });
});

describe("modsInOtherGroups", () => {
  const content = (id: string, rows: IModWithState[]) => ({
    id: `content:${id}`,
    label: id,
    rows: rows.map((m) => makeModRow(m, { name: m.id })),
  });
  const [alpha, beta] = [MODS.a, MODS.b];
  const meshes = content("Meshes", [alpha]);
  const scripts = content("Scripts", [alpha]);
  const textures = content("Textures", [alpha, beta]);

  it("finds a group's mods other groups have too, and names those, by name", () => {
    const shared = modsInOtherGroups(textures, [textures, scripts, meshes]);

    expect(shared.rows.map(({ mod }) => mod.id)).toEqual(["a"]);
    expect(shared.groups).toEqual(["Meshes", "Scripts"]);
  });

  it("finds none for a group whose mods are only in it", () => {
    expect(modsInOtherGroups(content("Plugin", [beta]), [content("Music", [alpha])]).rows).toEqual(
      [],
    );
  });
});

describe("groupMods by collection", () => {
  const summary = (mods: typeof MODS) =>
    groupMods(mods, "collection", t, collectionsByMod(mods)).map(({ id, rows }) => [
      id,
      rows.map((row) => row.mod.id),
    ]);

  it("groups the mods in no collection first, then each collection's mods, by name", () => {
    expect(summary(MODS)).toEqual([
      ["no-collection", ["a"]],
      ["x", ["b", "c"]],
      ["y", ["c"]],
      ["z", ["c"]],
    ]);
  });

  it("lists a mod once in a collection that requires it twice", () => {
    expect(summary({ ...MODS, y: collection("y", "Yttrium", ["c", "c"]) })).toContainEqual([
      "y",
      ["c"],
    ]);
  });

  it("labels a collection with no name by its id, sorted among the others", () => {
    const mods = { ...MODS, y: collection("y", "", ["c"]) };
    const groups = groupMods(mods, "collection", t, collectionsByMod(mods));

    expect(groups.map(({ label }) => label)).toEqual([
      "modsTable::groups::noCollection",
      "Xenon",
      "y",
      "Zinc",
    ]);
  });

  it("leaves the mods ungrouped without a collection", () => {
    expect(groupMods({ a: MODS.a }, "collection", t, {})).toBeUndefined();
  });
});

describe("groupMods by a column", () => {
  const category = {
    id: "category",
    header: "Category",
    groupBy: ({ mod }: { mod: IModWithState }) => String(mod.attributes?.category ?? ""),
  };

  const CATEGORISED = {
    a: mod("a", "Alpha", { attributes: { name: "Alpha", category: "Weapons" } }),
    b: mod("b", "Beta", { attributes: { name: "Beta", category: "Armour" } }),
    c: mod("c", "Gamma", { attributes: { name: "Gamma", category: "Weapons" } }),
    d: mod("d", "Delta"),
  };

  it("groups the mods without a value first, then by each value, by name", () => {
    const groups = groupMods(CATEGORISED, "category", t, {}, category);

    expect(groups.map(({ id, label, rows }) => [id, label, rows.map((row) => row.name)])).toEqual([
      ["no-category", "modsTable::groups::noValue", ["Delta"]],
      ["category:Armour", "Armour", ["Beta"]],
      ["category:Weapons", "Weapons", ["Alpha", "Gamma"]],
    ]);
  });

  it("names the group without a value as the column says, whole", () => {
    const groups = groupMods(
      CATEGORISED,
      "category",
      t,
      {},
      {
        ...category,
        noValueLabel: "Keine Kategorie",
      },
    );

    expect(groups[0]).toMatchObject({ id: "no-category", label: "Keine Kategorie" });
  });

  it("puts the values a column orders first, in its order, then the rest by name", () => {
    const groups = groupMods(
      CATEGORISED,
      "category",
      t,
      {},
      {
        ...category,
        groupOrder: ["Weapons"],
      },
    );

    expect(groups.map(({ label }) => label)).toEqual([
      "modsTable::groups::noValue",
      "Weapons",
      "Armour",
    ]);
  });

  it("keys and orders a column's groups by its values, each showing the name it gives", () => {
    // Values that are ids, as Status's are, named in the language the table is shown in.
    const names: { [value: string]: string } = { on: "Zuerst", off: "Aus" };
    const groups = groupMods(
      {
        a: mod("a", "Alpha", { enabled: true }),
        b: mod("b", "Beta", { enabled: false }),
      },
      "enabled",
      t,
      {},
      {
        id: "enabled",
        header: "Enabled",
        groupBy: ({ mod }) => (mod.enabled ? "on" : "off"),
        groupOrder: ["on", "off"],
        groupValueLabel: (value) => names[value],
      },
    );

    expect(groups.map(({ id, label }) => [id, label])).toEqual([
      ["enabled:on", "Zuerst"],
      ["enabled:off", "Aus"],
    ]);
  });

  it("puts a mod with several values in each of their groups, and one with none in no value", () => {
    const content = {
      id: "content",
      header: "Content",
      groupBy: ({ mod }: { mod: IModWithState }) =>
        (mod.attributes?.content as string[] | undefined) ?? [],
    };
    const groups = groupMods(
      {
        a: mod("a", "Alpha", { attributes: { name: "Alpha", content: ["Meshes", "Textures"] } }),
        b: mod("b", "Beta", { attributes: { name: "Beta", content: ["Textures", "Textures"] } }),
        c: mod("c", "Gamma", { attributes: { name: "Gamma", content: [] } }),
      },
      "content",
      t,
      {},
      content,
    );

    expect(groups.map(({ id, rows }) => [id, rows.map((row) => row.name)])).toEqual([
      ["no-content", ["Gamma"]],
      ["content:Meshes", ["Alpha"]],
      ["content:Textures", ["Alpha", "Beta"]],
    ]);
  });

  it("leaves the mods ungrouped without the column it names", () => {
    expect(groupMods(CATEGORISED, "category", t, {})).toBeUndefined();
    expect(groupMods(CATEGORISED, "none", t, {}, category)).toBeUndefined();
  });
});

describe("availableViews", () => {
  const offersUpdates = (mods: { [id: string]: IModWithState }) =>
    availableViews(mods).some((view) => view.id === "updates");
  const NEXUS = { name: "Alpha", source: "nexus", fileId: 100, version: "1.0" };

  it("offers Updates for an installed mod with an update", () => {
    const a = mod("a", "Alpha", {
      state: "installed",
      attributes: { ...NEXUS, newestVersion: "1.1", newestFileId: 101 },
    });

    expect(offersUpdates({ a })).toBe(true);
  });

  it("doesn't offer Updates for a mod that's only bugged, which has no update", () => {
    const a = mod("a", "Alpha", {
      state: "installed",
      attributes: { ...NEXUS, newestVersion: "1.0", bugMessage: "Broken" },
    });

    expect(offersUpdates({ a })).toBe(false);
  });

  it("offers Updates for a collection with a newer revision", () => {
    const x = mod("x", "Xenon", {
      state: "installed",
      type: "collection",
      attributes: { name: "Xenon", version: "10", newestVersion: "11" },
    });

    expect(offersUpdates({ x })).toBe(true);
  });
});

describe("allModRows", () => {
  it("sorts a mod with no attributes by its id instead of throwing", () => {
    const nameless = { id: "dl-1", enabled: false } as unknown as IModWithState;

    const rows = allModRows({ b: mod("b", "Beta"), n: nameless, a: mod("a", "Alpha") });

    expect(rows.map(({ name }) => name)).toEqual(["Alpha", "Beta", "dl-1"]);
  });

  it("sorts a mod with every name field empty and no install path by its id", () => {
    const rows = allModRows({ n: mod("n", ""), a: mod("a", "Alpha") });

    expect(rows.map(({ name }) => name)).toEqual(["Alpha", "n"]);
  });
});

describe("makeModRowCache", () => {
  const state = (extra: Partial<IModRowState> = {}): IModRowState => ({
    enabled: true,
    changing: false,
    alternatives: undefined,
    ...extra,
  });

  it("keeps a mod's row while the mod and what the table shows for it are the same", () => {
    const rowFor = makeModRowCache();
    const first = rowFor(MODS.a, state());

    expect(rowFor(MODS.a, state())).toBe(first);
  });

  it("gives a mod a new row once it's switched off", () => {
    const rowFor = makeModRowCache();
    const first = rowFor(MODS.a, state());
    const next = rowFor(MODS.a, state({ enabled: false }));

    expect(next).not.toBe(first);
    expect(next.enabled).toBe(false);
  });

  it("keeps a mod's row when its versions come in a new list of the same mods", () => {
    const rowFor = makeModRowCache();
    const first = rowFor(MODS.a, state({ alternatives: [MODS.a, MODS.b] }));

    expect(rowFor(MODS.a, state({ alternatives: [MODS.a, MODS.b] }))).toBe(first);
  });

  it("gives a mod a new row, under its new name, once the mod changes", () => {
    const rowFor = makeModRowCache();
    rowFor(MODS.a, state());
    const renamed = mod("a", "Aleph");

    expect(rowFor(renamed, state())).toMatchObject({ mod: renamed, name: "Aleph" });
  });

  it("forgets the rows of mods no longer listed", () => {
    const rowFor = makeModRowCache();
    const first = rowFor(MODS.a, state());

    rowFor.forget({});

    expect(rowFor(MODS.a, state())).not.toBe(first);
  });

  it("keeps the rows of mods still listed", () => {
    const rowFor = makeModRowCache();
    const first = rowFor(MODS.a, state());

    rowFor.forget({ a: MODS.a });

    expect(rowFor(MODS.a, state())).toBe(first);
  });
});

describe("filterGroups", () => {
  const groups = groupMods(MODS, "collection", t, collectionsByMod(MODS));
  const empty = { ...groups[0], id: "empty", rows: [] };
  const ids = (shown: ReturnType<typeof filterGroups>) => shown?.map((g) => g.id);

  it("keeps every group, empty ones too, while no filter narrows the mods", () => {
    const all = [...groups, empty];

    expect(
      filterGroups({ groups: all, grouping: "collection", filters: NO_MODS_TABLE_FILTERS }),
    ).toBe(all);
  });

  it("drops the groups a filter leaves empty", () => {
    const filters = { ...NO_MODS_TABLE_FILTERS, status: ["enabled" as const] };

    expect(
      ids(filterGroups({ groups: [...groups, empty], grouping: "collection", filters })),
    ).toEqual(ids(groups));
  });

  it("grouped by collection, keeps only the ticked collections' groups", () => {
    const filters = { ...NO_MODS_TABLE_FILTERS, collection: ["y", NO_COLLECTION] };

    expect(ids(filterGroups({ groups, grouping: "collection", filters }))).toEqual(
      ids(groups).filter((id) => id === "y" || id === NO_COLLECTION_GROUP),
    );
  });

  it("grouped by collection, keeps a ticked collection's group with no rows", () => {
    const filters = { ...NO_MODS_TABLE_FILTERS, collection: ["empty"] };

    expect(
      ids(filterGroups({ groups: [...groups, empty], grouping: "collection", filters })),
    ).toEqual(["empty"]);
  });

  it("grouped by another column, keeps every group with rows", () => {
    const filters = { ...NO_MODS_TABLE_FILTERS, collection: ["y"] };

    expect(ids(filterGroups({ groups, grouping: "author", filters }))).toEqual(ids(groups));
  });
});

import { describe, expect, it, vi } from "vitest";

vi.mock("@/util/log", () => ({ log: vi.fn() }));

import { makeModRow } from "@/test-utils/builders";
import type { ITableAttribute } from "@/types/ITableAttribute";
import type { TFunction } from "@/util/i18n";
import { log } from "@/util/log";

import type { IModWithState } from "../../types/IModProps";
import type { IModRow } from "../mods_table_views/modsTableViews";
import { type ModsById, RegisteredValues } from "../registered_values/registeredValues";
import { groupFields, sortFields } from "./registeredColumnOrder";

// --- Helpers ---

const t = ((key: string) => key) as unknown as TFunction;

const attribute = (attr: Partial<ITableAttribute<IModWithState>>): ITableAttribute =>
  ({ id: "extra", name: "Extra", placement: "table", edit: {}, ...attr }) as ITableAttribute;

/** The sort and grouping fields a column gets from the attribute, beside these mods. */
const only = (attr: Partial<ITableAttribute<IModWithState>>, mods: () => ModsById = () => ({})) => {
  const source = { attribute: attribute(attr), values: new RegisteredValues(t), mods };
  return { ...sortFields(source), ...groupFields({ ...source, t }) };
};

type Column = ReturnType<typeof only>;

const row = (mod: object = {}): IModRow => ({
  ...makeModRow({ id: "a", type: "", attributes: {}, ...mod } as unknown as IModWithState),
  name: "Alpha",
});

const byExtra = (mod: IModWithState) => mod.attributes?.extra;

/** Rows for mods "a", "b", … with these values of an `extra` attribute. */
const rowsWith = (...values: unknown[]) =>
  values.map((extra, index) => row({ id: String.fromCharCode(97 + index), attributes: { extra } }));

/** The rows' mod ids, sorted by the column as the table sorts it, either way. */
const sortedIds = (column: Column, rows: IModRow[], descending = false) => {
  const { sort, isBlank = () => false } = column;
  const ordered = (a: IModRow, b: IModRow) => (descending ? sort(b, a) : sort(a, b));
  return rows
    .toSorted((a, b) => Number(isBlank(a)) - Number(isBlank(b)) || ordered(a, b))
    .map(({ mod }) => mod.id);
};

const reverseById = (lhs: IModWithState, rhs: IModWithState) => rhs.id.localeCompare(lhs.id);

// --- Tests ---

describe("sortFields and groupFields", () => {
  it("doesn't sort or group by a column that doesn't say it can", () => {
    const column = only({ calc: byExtra });

    expect(column.sort).toBeUndefined();
    expect(column.groupBy).toBeUndefined();
  });

  it("doesn't sort by a column with nothing to sort by", () => {
    expect(only({ isSortable: true }).sort).toBeUndefined();
  });

  it("sorts numbers, dates and text by their values, mods without one last either way", () => {
    const numbers = rowsWith(10, undefined, 9, 100);
    const byNumber = only({ isSortable: true, calc: byExtra });
    expect(sortedIds(byNumber, numbers)).toEqual(["c", "a", "d", "b"]);
    expect(sortedIds(byNumber, numbers, true)).toEqual(["d", "a", "c", "b"]);

    const dates = rowsWith(new Date(2026, 1, 1), new Date(2025, 1, 1));
    expect(sortedIds(only({ isSortable: true, calc: byExtra }), dates)).toEqual(["b", "a"]);

    const texts = rowsWith("Undecided", null, "Abstained");
    expect(sortedIds(only({ isSortable: true, calc: byExtra }), texts)).toEqual(["c", "a", "b"]);
  });

  it("sorts by the column's sortFunc, given the values", () => {
    const sortFunc = vi.fn<(lhs: string[], rhs: string[]) => number>(
      (lhs: string[], rhs: string[]) => lhs.length - rhs.length,
    );
    const column = only({ isSortable: true, calc: byExtra, sortFunc });

    expect(sortedIds(column, rowsWith(["x", "y"], ["x"]))).toEqual(["b", "a"]);
    expect(sortFunc.mock.calls[0].slice(0, 2)).toEqual(expect.arrayContaining([["x"], ["x", "y"]]));
  });

  it("sorts by the column's sortFuncRaw, given the mods, with or without a value", () => {
    const column = only({ isSortable: true, sortFuncRaw: reverseById });

    expect(column.isBlank).toBeUndefined();
    expect(sortedIds(column, rowsWith(undefined, undefined, 1))).toEqual(["c", "b", "a"]);
  });

  it("leaves the rows in their order when the column's sort fails, logging it once", () => {
    vi.mocked(log).mockClear();
    const column = only({
      isSortable: true,
      sortFuncRaw: () => {
        throw new Error("no settings");
      },
    });

    expect(sortedIds(column, rowsWith(1, 2, 3))).toEqual(["a", "b", "c"]);
    expect(vi.mocked(log)).toHaveBeenCalledTimes(1);
  });

  it("works a volatile column's values out with the mods as they are when it sorts", () => {
    let mods: ModsById = {};
    const column = only(
      { isSortable: true, isVolatile: true, calc: (mod) => (mods[mod.id] ? 1 : undefined) },
      () => mods,
    );
    const rows = rowsWith(undefined, undefined);
    expect(sortedIds(column, rows)).toEqual(["a", "b"]);

    mods = { b: rows[1].mod };

    expect(sortedIds(column, rows)).toEqual(["b", "a"]);
  });

  it("sorts by the column's sortFunc ahead of its sortFuncRaw, as the classic table does", () => {
    const column = only({
      isSortable: true,
      calc: byExtra,
      sortFunc: (lhs: number, rhs: number) => rhs - lhs,
      sortFuncRaw: reverseById,
    });

    expect(sortedIds(column, rowsWith(1, 3, 2))).toEqual(["b", "c", "a"]);
  });

  it("names a group by its key when the column's groupName gives no text", () => {
    const column = only({ isGroupable: true, calc: byExtra, groupName: () => undefined });

    expect(column.groupValueLabel("Meshes")).toBe("Meshes");
    expect(
      only({
        isGroupable: true,
        calc: byExtra,
        groupName: () => 7 as unknown as string,
      }).groupValueLabel("x"),
    ).toBe("x");
  });

  it("groups by the column's values, a mod with several in each, a falsy one in none", () => {
    const column = only({ isGroupable: true, calc: byExtra });
    const [a, b, c, d] = rowsWith("Textures", ["Meshes", "Textures"], 0, []);

    expect([a, b, c, d].map((modRow) => column.groupBy(modRow))).toEqual([
      "Textures",
      ["Meshes", "Textures"],
      "",
      [],
    ]);
  });

  it("groups by what the column's isGroupable function gives", () => {
    const isGroupable = (mod: IModWithState) => `games:${String(byExtra(mod))}`;
    const column = only({ isGroupable });

    expect(column.groupBy(rowsWith(2)[0])).toBe("games:2");
  });

  it("leaves mods ungrouped when the column's isGroupable function fails, logging it once", () => {
    vi.mocked(log).mockClear();
    const column = only({
      isGroupable: () => {
        throw new Error("broken");
      },
    });

    expect(rowsWith(1, 2, 3).map((each) => column.groupBy(each))).toEqual(["", "", ""]);
    expect(vi.mocked(log)).toHaveBeenCalledTimes(1);
  });

  it("names groups by their keys when the column's groupName fails, logging it once", () => {
    vi.mocked(log).mockClear();
    const column = only({
      isGroupable: true,
      calc: byExtra,
      groupName: () => {
        throw new Error("broken");
      },
    });

    expect(["a", "b"].map((key) => column.groupValueLabel(key))).toEqual(["a", "b"]);
    expect(vi.mocked(log)).toHaveBeenCalledTimes(1);
  });

  it("translates a group's name, from its groupName or else its key", () => {
    const translate = ((key: string) => `t:${key}`) as unknown as TFunction;
    const source = { values: new RegisteredValues(t), mods: () => ({}), t: translate };
    const plain = groupFields({
      ...source,
      attribute: attribute({ isGroupable: true, calc: byExtra }),
    });
    const named = groupFields({
      ...source,
      attribute: attribute({ isGroupable: true, calc: byExtra, groupName: () => "Named" }),
    });

    expect(plain.groupValueLabel("Texture")).toBe("t:Texture");
    expect(named.groupValueLabel("Texture")).toBe("t:Named");
  });

  it("names a group by the column's groupName, given the value itself", () => {
    const groupName = vi.fn<(value: unknown) => string>((value: unknown) =>
      value === true ? "Yes" : "No",
    );
    const column = only({ isGroupable: true, calc: byExtra, groupName });

    const key = column.groupBy(rowsWith(true)[0]) as string;

    expect(column.groupValueLabel(key)).toBe("Yes");
    expect(groupName).toHaveBeenCalledWith(true);
  });
});

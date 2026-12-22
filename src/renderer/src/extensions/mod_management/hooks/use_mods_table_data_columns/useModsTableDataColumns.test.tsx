import { act, render, renderHook } from "@testing-library/react";
import React, { type ReactNode } from "react";
import { Provider } from "react-redux";
import { describe, expect, it, vi } from "vitest";

import { makeModRow } from "@/test-utils/builders";
import { makeModsTableStore } from "@/test-utils/modsTableStore";

vi.mock("../../util/modSource", () => ({
  getModSources: () => [{ id: "nexus", name: "Nexus Mods" }],
}));

vi.mock("../../../gamemode_management/util/modTypeExtensions", () => ({
  getModType: (id: string) =>
    id === "dinput" ? { options: { name: "Engine injector" } } : undefined,
}));

import type { IMod } from "../../types/IMod";
import type { IModWithState } from "../../types/IModProps";
import type { IModRow } from "../../util/mods_table_views/modsTableViews";
import type { IModsTableColumn } from "../use_mods_table_columns/useModsTableColumns.hook";
import { useModsTableDataColumns } from "./useModsTableDataColumns.hook";

const row = (mod: object): IModRow =>
  makeModRow({ id: "a", type: "", attributes: {}, ...mod } as unknown as IModWithState, {
    name: "Alpha",
  });

const collection = (name: string) => ({ id: name, attributes: { name } }) as unknown as IMod;

const renderColumns = (memberships: { [modId: string]: IMod[] } = {}) => {
  const store = makeModsTableStore({
    downloads: {
      archive: {
        state: "finished",
        localPath: "alpha-1.0.zip",
        fileTime: Date.now() - 60_000,
        size: 3 * 1024 * 1024,
      },
    },
    categories: { "95": { name: "Armour", parentCategory: undefined, order: 0 } },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <Provider store={store}>{children}</Provider>
  );
  return renderHook(() => useModsTableDataColumns(memberships), { wrapper }).result.current;
};

const columnById = (columns: IModsTableColumn[], id: string) =>
  columns.find((column) => column.id === id)!;

const renderCell = (column: IModsTableColumn, modRow: IModRow) =>
  render(<Provider store={makeModsTableStore({})}>{column.cell(modRow)}</Provider>).container;

const cellText = (column: IModsTableColumn, modRow: IModRow) =>
  renderCell(column, modRow).textContent;

describe("useModsTableDataColumns", () => {
  // The legacy table's ids and order, so the two share the user's column choices.
  it("offers its columns to toggle, in the legacy table's order", () => {
    const columns = renderColumns();

    expect(columns.map(({ id }) => id)).toEqual([
      "author",
      "archiveName",
      "modSize",
      "category",
      "modType",
      "modSource",
      "collection",
      "installTime",
      "enabledTime",
      "downloadTime",
    ]);
    expect(columns.every(({ isToggleable }) => isToggleable)).toBe(true);
  });

  // The Version column's grey, so none stands out beside it; brighter while sorted by, as Name is.
  it("shows each value in the same grey as the Version column", () => {
    const columns = renderColumns();
    const modRow = row({ attributes: { author: "Ada", category: "95" } });

    for (const column of columns) {
      expect(renderCell(column, modRow).firstElementChild, column.id).toHaveClass(
        "text-translucent-subdued",
        "in-data-sorted:text-neutral-moderate",
      );
    }
  });

  it("shows the mod's own values", () => {
    const columns = renderColumns();
    const modRow = row({ type: "dinput", attributes: { author: "Ada", source: "nexus" } });

    expect(cellText(columnById(columns, "author"), modRow)).toBe("Ada");
    expect(cellText(columnById(columns, "modType"), modRow)).toBe("Engine injector");
    expect(cellText(columnById(columns, "modSource"), modRow)).toBe("Nexus Mods");
  });

  it("shows its download's archive name and when it was downloaded", () => {
    const columns = renderColumns();
    const modRow = row({ archiveId: "archive" });

    expect(cellText(columnById(columns, "archiveName"), modRow)).toBe("alpha-1.0.zip");
    expect(cellText(columnById(columns, "downloadTime"), modRow)).toMatch(/minute/);
  });

  // A row is drawn again only when its mod changes, so its times keep up on their own.
  it("keeps a time up to date while it's shown", () => {
    vi.useFakeTimers();
    try {
      const columns = renderColumns();
      const cell = renderCell(columnById(columns, "enabledTime"), row({ enabledTime: Date.now() }));
      const before = cell.textContent;

      act(() => {
        vi.advanceTimersByTime(2 * 60_000);
      });

      expect(cell.textContent).not.toBe(before);
    } finally {
      vi.useRealTimers();
    }
  });

  // A mod's category can hold several ids; the legacy table names the first.
  it("names the mod's first category, for the active game", () => {
    const columns = renderColumns();

    expect(
      cellText(columnById(columns, "category"), row({ attributes: { category: "95,1704" } })),
    ).toBe("Armour");
  });

  it("says when a time isn't known", () => {
    const columns = renderColumns();
    const modRow = row({});

    // The test `t` hands keys back, so each says which it shows.
    expect(cellText(columnById(columns, "installTime"), modRow)).toBe(
      "modsTable::values::notInstalled",
    );
    expect(cellText(columnById(columns, "enabledTime"), modRow)).toBe("modsTable::values::never");
    expect(cellText(columnById(columns, "downloadTime"), modRow)).toBe(
      "modsTable::values::unknown",
    );
  });

  // A search matches what's on screen, so each column searches by the text its cell shows.
  it("searches each column by the text its cell shows", () => {
    const columns = renderColumns();
    const modRow = row({ archiveId: "archive", attributes: { author: "Gervig" } });

    columns.forEach((column) => {
      expect(column.searchText?.(modRow)).toBe(cellText(column, modRow));
    });
  });

  it("names the collections a mod came from, by name", () => {
    const columns = renderColumns({ a: [collection("Zeta"), collection("Beta")] });

    expect(cellText(columnById(columns, "collection"), row({}))).toBe("Beta, Zeta");
  });

  it("names a collection with no name by its id", () => {
    const nameless = { id: "coll-1", attributes: {} } as unknown as IMod;
    const columns = renderColumns({ a: [collection("Zeta"), nameless] });

    expect(cellText(columnById(columns, "collection"), row({}))).toBe("coll-1, Zeta");
  });

  it("sorts times oldest first, with unknown times before any", () => {
    const sort = columnById(renderColumns(), "enabledTime").sort!;
    const rows = [row({ enabledTime: 2000 }), row({}), row({ enabledTime: 1000 })];

    expect([...rows].sort(sort).map(({ mod }) => mod.enabledTime)).toEqual([undefined, 1000, 2000]);
  });

  // Worked out when it was installed, from its staging folder; Refresh content works it out again.
  it("shows an installed mod's size on disk", () => {
    const column = columnById(renderColumns(), "modSize");

    expect(
      cellText(
        column,
        row({ state: "installed", archiveId: "archive", attributes: { modSize: 2048 } }),
      ),
    ).toBe("2 KB");
    expect(cellText(column, row({ state: "installed", attributes: { modSize: 0 } }))).toBe("0 B");
  });

  it("says an installed mod's size isn't known until it's worked out", () => {
    const column = columnById(renderColumns(), "modSize");

    expect(cellText(column, row({ state: "installed", archiveId: "archive" }))).toBe(
      "modsTable::values::unknown",
    );
  });

  it("shows the archive's size for a mod that isn't installed", () => {
    const column = columnById(renderColumns(), "modSize");

    expect(cellText(column, row({ state: "downloaded", archiveId: "archive" }))).toBe("3.0 MB");
    expect(cellText(column, row({ state: "downloaded", archiveId: "gone" }))).toBe(
      "modsTable::values::unknown",
    );
  });

  it("shows the size as text, with nothing to click", () => {
    const column = columnById(renderColumns(), "modSize");
    const { container } = render(
      <>{column.cell(row({ state: "installed", attributes: { modSize: 2048 } }))}</>,
    );

    expect(container.querySelector("a, button")).toBeNull();
  });

  it("sorts sizes smallest first, with unknown sizes before any", () => {
    const sort = columnById(renderColumns(), "modSize").sort!;
    const rows = [
      row({ state: "installed", attributes: { modSize: 2048 } }),
      row({ state: "installed" }),
      row({ state: "installed", attributes: { modSize: 10 } }),
    ];

    expect([...rows].sort(sort).map(({ mod }) => mod.attributes.modSize)).toEqual([
      undefined,
      10,
      2048,
    ]);
  });
});

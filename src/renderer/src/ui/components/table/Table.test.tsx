import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React from "react";
import { createPortal } from "react-dom";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

// jsdom loads no pictures, so every picture's colour is the same, known one.
vi.mock("@/ui/components/image/useImageColour.hook", () => ({
  useImageColour: (src: string | undefined) => (src ? "rgb(1, 2, 3)" : undefined),
}));

import { Popover } from "@/ui/components/popover/Popover";
import { PopoverButton } from "@/ui/components/popover/PopoverButton";
import { PopoverPanel } from "@/ui/components/popover/PopoverPanel";
import type { IToolbarAction } from "@/ui/components/toolbar/ToolbarGroup";
import { Tooltip } from "@/ui/components/tooltip/Tooltip";

import { Table } from "./Table";
import type { ITableColumn } from "./Table.types";
import { tableGroupMenuSections } from "./TableGroupMenu";
import { useTableRowEngaged } from "./TableRow.context";

interface IRow {
  id: string;
  name: string;
  size: number;
}

const ROWS: IRow[] = [
  { id: "a", name: "Alpha", size: 1 },
  { id: "b", name: "Beta", size: 2 },
];

const COLUMNS: Array<ITableColumn<IRow>> = [
  { id: "name", header: "Name", cell: (row) => row.name },
  { id: "size", header: "Size", width: "80px", align: "end", cell: (row) => `${row.size} MB` },
];

const renderTable = () =>
  render(<Table columns={COLUMNS} getRowId={(row) => row.id} label="Files" rows={ROWS} />);

/** The element that lays the grid out, which carries its tracks and styles. */
const layoutOf = (grid: HTMLElement) => grid.parentElement as HTMLElement;

/** The last track: the right gutter, and room for an aside. */
const END_TRACK = "calc(var(--nxm-table-gutter) + var(--nxm-table-aside-width))";

describe("Table", () => {
  it("is a grid named by its label, with a header row and a row per item", () => {
    renderTable();

    const grid = screen.getByRole("grid", { name: "Files" });
    expect(within(grid).getAllByRole("row")).toHaveLength(ROWS.length + 1);
    expect(grid).toHaveAttribute("aria-rowcount", String(ROWS.length + 1));
    expect(within(grid).getAllByRole("columnheader")).toHaveLength(COLUMNS.length);
  });

  it("adds an item's own classes to its row", () => {
    render(
      <Table
        columns={COLUMNS}
        getRowClassName={(row) => (row.size > 1 ? "large" : undefined)}
        getRowId={(row) => row.id}
        label="Files"
        rows={ROWS}
      />,
    );

    const [, alpha, beta] = screen.getAllByRole("row");
    expect(alpha).toHaveClass("nxm-table-row");
    expect(alpha).not.toHaveClass("large");
    expect(beta).toHaveClass("nxm-table-row", "large");
  });

  it("marks an item's row muted when it asks", () => {
    render(
      <Table
        columns={COLUMNS}
        getRowId={(row) => row.id}
        isRowMuted={(row) => row.size > 1}
        label="Files"
        rows={ROWS}
      />,
    );

    const [, alpha, beta] = screen.getAllByRole("row");
    expect(alpha).not.toHaveAttribute("data-muted");
    expect(beta).toHaveAttribute("data-muted");
  });

  it("makes its tracks from the column widths, between the gutters", () => {
    renderTable();

    expect(layoutOf(screen.getByRole("grid")).style.gridTemplateColumns).toBe(
      `var(--nxm-table-gutter-start) minmax(280px, 1fr) 80px ${END_TRACK}`,
    );
  });

  it("marks a sticky column's cells, header and rows alike", () => {
    render(
      <Table
        columns={[COLUMNS[0], { ...COLUMNS[1], sticky: "end" }]}
        getRowId={(row) => row.id}
        label="Files"
        rows={ROWS}
      />,
    );

    const stuck = document.querySelectorAll('[data-sticky="end"]');
    expect(stuck).toHaveLength(ROWS.length + 1);
    expect(stuck[0]).toHaveTextContent("Size");
  });

  describe("a row's engagement", () => {
    const Engaged = ({ id }: { id: string }) => (
      <span data-testid={`engaged-${id}`}>{String(useTableRowEngaged())}</span>
    );

    const renderEngaged = () =>
      render(
        <Table
          columns={[
            COLUMNS[0],
            { id: "engaged", header: "Engaged", cell: (row) => <Engaged id={row.id} /> },
          ]}
          getRowId={(row) => row.id}
          label="Files"
          rows={ROWS}
        />,
      );

    const engagedIn = (id: string) => screen.getByTestId(`engaged-${id}`).textContent;
    const rowOf = (id: string) => screen.getByTestId(`engaged-${id}`).closest('[role="row"]')!;

    it("tells its cells once it's pointed at, and only that row's", async () => {
      renderEngaged();
      expect(engagedIn(ROWS[0].id)).toBe("false");

      await userEvent.hover(rowOf(ROWS[0].id));

      expect(engagedIn(ROWS[0].id)).toBe("true");
      expect(engagedIn(ROWS[1].id)).toBe("false");
    });

    it("tells its cells once something in it is focused, and stays so", async () => {
      renderEngaged();

      fireEvent.focus(rowOf(ROWS[1].id));
      fireEvent.blur(rowOf(ROWS[1].id));

      expect(engagedIn(ROWS[1].id)).toBe("true");
    });

    it("tells its cells while it's selected, though never pointed at, as a hovered row's", () => {
      render(
        <Table
          selectable
          columns={[
            COLUMNS[0],
            { id: "engaged", header: "Engaged", cell: (row) => <Engaged id={row.id} /> },
          ]}
          getRowId={(row) => row.id}
          label="Files"
          rows={ROWS}
          selectedIds={new Set([ROWS[1].id])}
        />,
      );

      expect(engagedIn(ROWS[0].id)).toBe("false");
      expect(engagedIn(ROWS[1].id)).toBe("true");
    });
  });

  // The width is CSS's to apply, on hover; the table only says how far.
  it("passes a sticky column's reveal width to its styles, only when it has one", () => {
    const { rerender } = render(
      <Table
        columns={[COLUMNS[0], { ...COLUMNS[1], sticky: "end", revealWidth: "72px" }]}
        getRowId={(row) => row.id}
        label="Files"
        rows={ROWS}
      />,
    );

    const table = layoutOf(screen.getByRole("grid"));
    expect(table).toHaveAttribute("data-sticky-reveal");
    expect(table.style.getPropertyValue("--nxm-table-sticky-reveal")).toBe("72px");

    rerender(
      <Table
        columns={[COLUMNS[0], { ...COLUMNS[1], sticky: "end" }]}
        getRowId={(row) => row.id}
        label="Files"
        rows={ROWS}
      />,
    );
    expect(layoutOf(screen.getByRole("grid"))).not.toHaveAttribute("data-sticky-reveal");
  });

  // A sticky column fades what passes under it, so the table's edge needn't.
  it("fades its right edge only without a sticky column", () => {
    const { rerender } = renderTable();
    expect(document.querySelector(".nxm-table-edge")).not.toBeNull();

    rerender(
      <Table
        columns={[COLUMNS[0], { ...COLUMNS[1], sticky: "end" }]}
        getRowId={(row) => row.id}
        label="Files"
        rows={ROWS}
      />,
    );
    expect(document.querySelector(".nxm-table-edge")).toBeNull();
  });

  it("renders each cell from its column, in column order", () => {
    renderTable();

    const [, firstRow] = screen.getAllByRole("row");
    const cells = within(firstRow).getAllByRole("gridcell");
    expect(cells.map((cell) => cell.textContent)).toEqual(["Alpha", "1 MB"]);
    expect(cells[1]).toHaveAttribute("data-align", "end");
  });
});

describe("Table sorted by a column", () => {
  const SORTABLE: Array<ITableColumn<IRow>> = [
    {
      ...COLUMNS[0],
      groupCell: (group) => group.label,
      sort: (a, b) => a.name.localeCompare(b.name),
    },
    COLUMNS[1],
  ];

  const names = () =>
    screen
      .getAllByRole("row")
      .slice(1)
      .map((row) => within(row).getAllByRole("gridcell")[0].textContent);

  it("marks the sorted column's cells, and only once a sort is chosen", async () => {
    render(<Table columns={SORTABLE} getRowId={(row) => row.id} label="Files" rows={ROWS} />);

    const sortedCells = () => document.querySelectorAll(".nxm-table-row [data-sorted]");
    expect(sortedCells()).toHaveLength(0);

    await userEvent.click(screen.getByRole("button", { name: "Name" }));

    expect(sortedCells()).toHaveLength(ROWS.length);
    expect([...sortedCells()].map((cell) => cell.textContent)).toEqual(["Alpha", "Beta"]);
  });

  it("makes a sortable header a button, and sorts by it from the default", async () => {
    render(
      <Table
        columns={SORTABLE}
        defaultSort={{ columnId: "name", direction: "ascending" }}
        getRowId={(row) => row.id}
        label="Files"
        rows={[ROWS[1], ROWS[0]]}
      />,
    );

    const [nameHeader, sizeHeader] = screen.getAllByRole("columnheader");
    const arrow = () => nameHeader.querySelector<HTMLElement>("[data-symbol]")?.style.rotate;

    expect(nameHeader).toHaveAttribute("aria-sort", "ascending");
    expect(arrow()).toBe("0deg");
    expect(sizeHeader).not.toHaveAttribute("aria-sort");
    expect(within(sizeHeader).queryByRole("button")).toBeNull();
    expect(names()).toEqual(["Alpha", "Beta"]);

    await userEvent.click(within(nameHeader).getByRole("button", { name: "Name" }));

    expect(nameHeader).toHaveAttribute("aria-sort", "descending");
    expect(arrow()).toBe("180deg");
    expect(names()).toEqual(["Beta", "Alpha"]);
  });

  it("sorts by the sort it's given, and reports a header click without sorting itself", async () => {
    const onSortChange = vi.fn();
    render(
      <Table
        columns={SORTABLE}
        getRowId={(row) => row.id}
        label="Files"
        rows={ROWS}
        sort={{ columnId: "name", direction: "descending" }}
        onSortChange={onSortChange}
      />,
    );

    expect(names()).toEqual(["Beta", "Alpha"]);

    await userEvent.click(within(screen.getAllByRole("columnheader")[0]).getByRole("button"));

    expect(onSortChange).toHaveBeenCalledWith({ columnId: "name", direction: "ascending" });
    expect(names()).toEqual(["Beta", "Alpha"]);
  });

  it("keeps the rows in their given order when sorted by a column it doesn't have", () => {
    render(
      <Table
        columns={SORTABLE}
        getRowId={(row) => row.id}
        label="Files"
        rows={[ROWS[1], ROWS[0]]}
        sort={{ columnId: "missing", direction: "ascending" }}
        onSortChange={vi.fn()}
      />,
    );

    const [nameHeader] = screen.getAllByRole("columnheader");
    expect(names()).toEqual(["Beta", "Alpha"]);
    expect(nameHeader).toHaveAttribute("aria-sort", "none");
  });

  it("keeps the rows a column calls blank last, whichever way it sorts", async () => {
    const blank: IRow = { id: "c", name: "", size: 0 };
    render(
      <Table
        columns={[{ ...SORTABLE[0], isBlank: (row) => !row.name }, COLUMNS[1]]}
        defaultSort={{ columnId: "name", direction: "ascending" }}
        getRowId={(row) => row.id}
        label="Files"
        rows={[blank, ROWS[1], ROWS[0]]}
      />,
    );

    expect(names()).toEqual(["Alpha", "Beta", ""]);

    await userEvent.click(screen.getByRole("button", { name: "Name" }));

    expect(names()).toEqual(["Beta", "Alpha", ""]);
  });

  it("sorts each group's rows, leaving the groups in their order", () => {
    render(
      <Table
        columns={SORTABLE}
        defaultSort={{ columnId: "name", direction: "descending" }}
        getRowId={(row) => row.id}
        groups={[
          { id: "first", label: "First", rows: [ROWS[0], ROWS[1]] },
          { id: "second", label: "Second", rows: [ROWS[0]] },
        ]}
        label="Files"
      />,
    );

    expect(names()).toEqual(["First", "Beta", "Alpha", "Second", "Alpha"]);
  });
});

describe("Table drawing its rows", () => {
  // The handlers inline, as a caller's usually are, so a row can't rely on them staying the
  // same; the columns kept, as a caller does, since new ones draw every row again.
  const renderRows = (rows: IRow[], columns: Array<ITableColumn<IRow>>) => (
    <Table
      selectable
      columns={columns}
      getRowId={(row) => row.id}
      label="Files"
      rowMenu={() => null}
      rows={rows}
      onRowDoubleClick={() => undefined}
    />
  );

  it("draws a row again only when its own item changes", () => {
    const cell = vi.fn((row: IRow) => row.name);
    const columns = [{ id: "name", header: "Name", cell }];
    const { rerender } = render(renderRows(ROWS, columns));
    cell.mockClear();

    rerender(renderRows([ROWS[0], { ...ROWS[1], name: "Bravo" }], columns));

    expect(cell.mock.calls.map(([row]) => row.id)).toEqual(["b"]);
  });

  it("still shows a row as selected once it's ticked", async () => {
    render(renderRows(ROWS, [{ id: "name", header: "Name", cell: (row) => row.name }]));
    const [, alpha, beta] = screen.getAllByRole("row");

    await userEvent.click(within(alpha).getByRole("checkbox"));

    expect(alpha).toHaveAttribute("aria-selected", "true");
    expect(beta).toHaveAttribute("aria-selected", "false");
  });
});

describe("Table with selectable rows", () => {
  const renderSelectable = () =>
    render(
      <Table
        selectable
        columns={COLUMNS}
        getRowId={(row) => row.id}
        getRowLabel={(row) => row.name}
        label="Files"
        rows={ROWS}
      />,
    );

  const headerCheckbox = () => within(screen.getAllByRole("columnheader")[0]).getByRole("checkbox");

  const rowCheckbox = (index: number) =>
    within(screen.getAllByRole("row")[index + 1]).getByRole("checkbox");

  it("has no checkboxes unless its rows are selectable", () => {
    renderTable();

    expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
  });

  it("takes focus from a click, out of the Tab order, only when its rows are selectable", () => {
    const { rerender } = renderTable();
    expect(layoutOf(screen.getByRole("grid"))).not.toHaveAttribute("tabindex");

    rerender(
      <Table selectable columns={COLUMNS} getRowId={(row) => row.id} label="Files" rows={ROWS} />,
    );
    expect(layoutOf(screen.getByRole("grid"))).toHaveAttribute("tabindex", "-1");
  });

  it("selects a row from its checkbox, leaving the header's part-ticked", async () => {
    renderSelectable();

    await userEvent.click(rowCheckbox(0));

    expect(screen.getAllByRole("row")[1]).toHaveAttribute("aria-selected", "true");
    expect(screen.getAllByRole("row")[2]).toHaveAttribute("aria-selected", "false");
    expect(headerCheckbox()).toHaveAttribute("aria-checked", "mixed");
  });

  it("selects every row from the header's checkbox, and clears them again", async () => {
    renderSelectable();

    await userEvent.click(headerCheckbox());
    expect(rowCheckbox(0)).toHaveAttribute("aria-checked", "true");
    expect(rowCheckbox(1)).toHaveAttribute("aria-checked", "true");

    await userEvent.click(headerCheckbox());
    expect(rowCheckbox(0)).toHaveAttribute("aria-checked", "false");
    expect(headerCheckbox()).toHaveAttribute("aria-checked", "false");
  });

  describe("by clicking rows", () => {
    const FIVE: IRow[] = ["Alpha", "Beta", "Gamma", "Delta", "Epsilon"].map((name, index) => ({
      id: name.toLowerCase(),
      name,
      size: index,
    }));

    const onOpen = vi.fn();

    const WITH_CONTROL: Array<ITableColumn<IRow>> = [
      COLUMNS[0],
      {
        id: "open",
        header: "Open",
        width: "80px",
        cell: (row) => (
          <button type="button" onClick={onOpen}>
            Open {row.name}
          </button>
        ),
      },
    ];

    const renderFive = (onRowDoubleClick?: (row: IRow) => void) =>
      render(
        <Table
          selectable
          columns={WITH_CONTROL}
          getRowId={(row) => row.id}
          getRowLabel={(row) => row.name}
          label="Files"
          rows={FIVE}
          onRowDoubleClick={onRowDoubleClick}
        />,
      );

    const cell = (name: string) => screen.getByText(name);

    const selected = () =>
      screen
        .getAllByRole("row")
        .filter((row) => row.getAttribute("aria-selected") === "true")
        .map((row) => within(row).getAllByRole("gridcell")[0].textContent);

    const clickWith = async (name: string, keys: string) => {
      const user = userEvent.setup();
      await user.keyboard(`{${keys}>}`);
      await user.click(cell(name));
      await user.keyboard(`{/${keys}}`);
    };

    it("selects only the row clicked", async () => {
      renderFive();

      await userEvent.click(cell("Alpha"));
      await userEvent.click(cell("Beta"));

      expect(selected()).toEqual(["Beta"]);
      expect(rowCheckbox(1)).toHaveAttribute("aria-checked", "true");
    });

    it("deselects the only selected row when it's clicked again", async () => {
      renderFive();

      await userEvent.click(cell("Alpha"));
      await userEvent.click(cell("Alpha"));

      expect(selected()).toEqual([]);
      expect(rowCheckbox(0)).toHaveAttribute("aria-checked", "false");
    });

    it("keeps just the row clicked from several selected", async () => {
      renderFive();

      await userEvent.click(cell("Alpha"));
      await clickWith("Beta", "Control");
      await userEvent.click(cell("Beta"));

      expect(selected()).toEqual(["Beta"]);
    });

    it("adds and removes a row with Ctrl held, leaving the rest", async () => {
      renderFive();

      await userEvent.click(cell("Alpha"));
      await clickWith("Beta", "Control");
      expect(selected()).toEqual(["Alpha", "Beta"]);

      await clickWith("Alpha", "Control");
      expect(selected()).toEqual(["Beta"]);
    });

    it("does the same with Cmd held", async () => {
      renderFive();

      await userEvent.click(cell("Alpha"));
      await clickWith("Gamma", "Meta");

      expect(selected()).toEqual(["Alpha", "Gamma"]);
    });

    it("selects the rows from the last clicked with Shift held, either way", async () => {
      renderFive();

      await userEvent.click(cell("Beta"));
      await clickWith("Delta", "Shift");
      expect(selected()).toEqual(["Beta", "Gamma", "Delta"]);

      // From the same row, so the range shrinks rather than grows.
      await clickWith("Alpha", "Shift");
      expect(selected()).toEqual(["Alpha", "Beta"]);
    });

    it("adds a range to the selection with Ctrl and Shift held", async () => {
      renderFive();

      await userEvent.click(cell("Alpha"));
      await clickWith("Delta", "Control");

      const user = userEvent.setup();
      await user.keyboard("{Control>}{Shift>}");
      await user.click(cell("Epsilon"));
      await user.keyboard("{/Shift}{/Control}");

      expect(selected()).toEqual(["Alpha", "Delta", "Epsilon"]);
    });

    it("runs a range from a row ticked by its checkbox", async () => {
      renderFive();

      await userEvent.click(rowCheckbox(1));
      await clickWith("Delta", "Shift");

      expect(selected()).toEqual(["Beta", "Gamma", "Delta"]);
    });

    it("adds rows from their checkboxes without clearing the others", async () => {
      renderFive();

      await userEvent.click(cell("Alpha"));
      await userEvent.click(rowCheckbox(2));
      await userEvent.click(rowCheckbox(4));
      expect(selected()).toEqual(["Alpha", "Gamma", "Epsilon"]);

      await userEvent.click(rowCheckbox(2));
      expect(selected()).toEqual(["Alpha", "Epsilon"]);
    });

    it("leaves the selection alone when a control in a row is used", async () => {
      renderFive();

      await userEvent.click(cell("Alpha"));
      await userEvent.click(screen.getByRole("button", { name: "Open Beta" }));

      expect(onOpen).toHaveBeenCalled();
      expect(selected()).toEqual(["Alpha"]);
    });

    it("clears the selection from a click on the table's empty space", async () => {
      renderFive();

      await userEvent.click(cell("Alpha"));
      await clickWith("Gamma", "Control");
      // On the element that lays the grid out, as a browser targets empty space: the grid adds
      // no box of its own.
      await userEvent.click(layoutOf(screen.getByRole("grid")));

      expect(selected()).toEqual([]);
    });

    it("leaves the selection to the page that controls it", async () => {
      const onSelectedIdsChange = vi.fn();
      render(
        <Table
          selectable
          columns={WITH_CONTROL}
          getRowId={(row) => row.id}
          label="Files"
          rows={FIVE}
          selectedIds={new Set(["beta"])}
          onSelectedIdsChange={onSelectedIdsChange}
        />,
      );
      expect(selected()).toEqual(["Beta"]);

      await clickWith("Delta", "Control");

      expect(onSelectedIdsChange).toHaveBeenCalledWith(new Set(["beta", "delta"]));
      // Not until the page passes it back.
      expect(selected()).toEqual(["Beta"]);
    });

    it("keeps the selection through a click on the header", async () => {
      renderFive();

      await userEvent.click(cell("Alpha"));
      await userEvent.click(screen.getByText("Name"));

      expect(selected()).toEqual(["Alpha"]);
    });

    const renderWithToolbarAndAside = () =>
      render(
        <Table
          selectable
          aside={
            <>
              <p>Notes</p>
              <button type="button">Panel</button>
            </>
          }
          columns={WITH_CONTROL}
          getRowId={(row) => row.id}
          label="Files"
          rows={FIVE}
          toolbar={
            <>
              <input aria-label="Filter" />
              <button type="button" onMouseDown={(event) => event.preventDefault()}>
                Clear
              </button>
              <input aria-label="Pinned only" type="checkbox" />
              <Popover>
                <PopoverButton>Options</PopoverButton>
                <PopoverPanel>
                  <button type="button">Inner action</button>
                </PopoverPanel>
              </Popover>
            </>
          }
        />,
      );

    // Selects a row, then presses the key twice, the second as a repeat, which it says was let
    // through or not.
    const holdDown = async (key: { key: string; ctrlKey?: boolean }) => {
      const onSelectedIdsChange = vi.fn();
      render(
        <Table
          selectable
          columns={COLUMNS}
          getRowId={(row) => row.id}
          label="Files"
          rows={FIVE}
          onSelectedIdsChange={onSelectedIdsChange}
        />,
      );

      await userEvent.click(cell("Beta"));
      onSelectedIdsChange.mockClear();
      fireEvent.keyDown(document.activeElement!, key);
      const repeatLetThrough = fireEvent.keyDown(document.activeElement!, { ...key, repeat: true });

      return { onSelectedIdsChange, repeatLetThrough };
    };

    describe("with Ctrl+A", () => {
      const onMacOS = () => {
        const platform = Object.getOwnPropertyDescriptor(process, "platform")!;
        Object.defineProperty(process, "platform", { value: "darwin" });
        onTestFinished(() => {
          Object.defineProperty(process, "platform", platform);
        });
      };

      it("selects every row once a row is clicked", async () => {
        renderFive();

        await userEvent.click(cell("Beta"));
        await userEvent.keyboard("{Control>}a{/Control}");

        expect(selected()).toEqual(["Alpha", "Beta", "Gamma", "Delta", "Epsilon"]);
      });

      it("does the same with Cmd on macOS", async () => {
        onMacOS();
        renderFive();

        await userEvent.click(cell("Beta"));
        await userEvent.keyboard("{Meta>}a{/Meta}");

        expect(selected()).toEqual(["Alpha", "Beta", "Gamma", "Delta", "Epsilon"]);
      });

      it("leaves Ctrl+A alone on macOS, where it moves to the line's start", async () => {
        onMacOS();
        renderFive();

        await userEvent.click(cell("Beta"));
        await userEvent.keyboard("{Control>}a{/Control}");

        expect(selected()).toEqual(["Beta"]);
      });

      it("changes nothing more while held down", async () => {
        const { onSelectedIdsChange, repeatLetThrough } = await holdDown({
          key: "a",
          ctrlKey: true,
        });

        expect(onSelectedIdsChange).toHaveBeenCalledTimes(1);
        expect(repeatLetThrough).toBe(false);
      });

      it("leaves out the rows of a collapsed group", async () => {
        const onSelectedIdsChange = vi.fn();
        render(
          <Table
            selectable
            columns={COLUMNS}
            getRowId={(row) => row.id}
            groups={[
              { id: "first", label: "First", rows: FIVE.slice(0, 2) },
              { id: "second", label: "Second", rows: FIVE.slice(2) },
            ]}
            label="Files"
            onSelectedIdsChange={onSelectedIdsChange}
          />,
        );

        await userEvent.click(screen.getByRole("button", { name: "Second" }));
        await userEvent.click(cell("Beta"));
        await userEvent.keyboard("{Control>}a{/Control}");

        expect(onSelectedIdsChange).toHaveBeenLastCalledWith(new Set(["alpha", "beta"]));
      });

      it("does the same with Caps Lock on", async () => {
        renderFive();

        await userEvent.click(cell("Beta"));
        fireEvent.keyDown(document.activeElement!, { key: "A", ctrlKey: true });

        expect(selected()).toEqual(["Alpha", "Beta", "Gamma", "Delta", "Epsilon"]);
      });

      it("does the same on a non-Latin layout", async () => {
        renderFive();

        await userEvent.click(cell("Beta"));
        fireEvent.keyDown(document.activeElement!, { key: "ф", code: "KeyA", ctrlKey: true });

        expect(selected()).toEqual(["Alpha", "Beta", "Gamma", "Delta", "Epsilon"]);
      });

      it("follows the letter, not the key, on a Latin layout", async () => {
        renderFive();

        await userEvent.click(cell("Beta"));
        // AZERTY puts Q where QWERTY has A.
        fireEvent.keyDown(document.activeElement!, { key: "q", code: "KeyA", ctrlKey: true });

        expect(selected()).toEqual(["Beta"]);
      });

      it("selects every row after a Ctrl+click from a text field", async () => {
        renderWithToolbarAndAside();

        await userEvent.click(screen.getByRole("textbox", { name: "Filter" }));
        await clickWith("Beta", "Control");
        await userEvent.keyboard("{Control>}a{/Control}");

        expect(selected()).toEqual(["Alpha", "Beta", "Gamma", "Delta", "Epsilon"]);
      });

      it("selects every row from a control in a row", async () => {
        renderFive();

        await userEvent.click(screen.getByRole("button", { name: "Open Beta" }));
        await userEvent.keyboard("{Control>}a{/Control}");

        expect(selected()).toEqual(["Alpha", "Beta", "Gamma", "Delta", "Epsilon"]);
      });

      it("selects every row from a checkbox, which has no text of its own", async () => {
        renderWithToolbarAndAside();

        await userEvent.click(screen.getByRole("checkbox", { name: "Pinned only" }));
        await userEvent.keyboard("{Control>}a{/Control}");

        expect(selected()).toEqual(["Alpha", "Beta", "Gamma", "Delta", "Epsilon"]);
      });

      it("leaves focus in a text field when a button that keeps it there is pressed", async () => {
        renderWithToolbarAndAside();
        const filter = screen.getByRole("textbox", { name: "Filter" });

        await userEvent.click(filter);
        await userEvent.pointer({
          keys: "[MouseLeft>]",
          target: screen.getByRole("button", { name: "Clear" }),
        });

        expect(filter).toHaveFocus();
      });

      it("leaves a text field's own Ctrl+A to it", async () => {
        renderWithToolbarAndAside();

        await userEvent.click(cell("Beta"));
        await userEvent.type(screen.getByRole("textbox", { name: "Filter" }), "be");
        await userEvent.keyboard("{Control>}a{/Control}");

        expect(selected()).toEqual(["Beta"]);
      });

      it("leaves the aside's Ctrl+A to it", async () => {
        renderWithToolbarAndAside();

        await userEvent.click(cell("Beta"));
        await userEvent.click(screen.getByRole("button", { name: "Panel" }));
        await userEvent.keyboard("{Control>}a{/Control}");

        expect(selected()).toEqual(["Beta"]);
      });

      it("leaves the aside's Ctrl+A to it after a click on its text", async () => {
        renderWithToolbarAndAside();

        await userEvent.click(cell("Beta"));
        await userEvent.click(screen.getByText("Notes"));
        await userEvent.keyboard("{Control>}a{/Control}");

        expect(selected()).toEqual(["Beta"]);
      });

      it("leaves a panel portalled out of the table to itself", async () => {
        render(
          <Table
            selectable
            columns={[
              {
                ...COLUMNS[0],
                cell: (row) => (
                  <>
                    {row.name}
                    {row.id === "alpha" &&
                      createPortal(<button type="button">Portalled</button>, document.body)}
                  </>
                ),
              },
            ]}
            getRowId={(row) => row.id}
            label="Files"
            rows={FIVE}
          />,
        );

        await userEvent.click(cell("Beta"));
        await userEvent.click(screen.getByRole("button", { name: "Portalled" }));
        await userEvent.keyboard("{Control>}a{/Control}");

        expect(selected()).toEqual(["Beta"]);
      });
    });

    describe("with Escape", () => {
      it("clears the selection", async () => {
        renderFive();

        await userEvent.click(cell("Beta"));
        await clickWith("Gamma", "Control");
        await userEvent.keyboard("{Escape}");

        expect(selected()).toEqual([]);
      });

      it("clears it from a control in a row", async () => {
        renderFive();

        await userEvent.click(cell("Beta"));
        await userEvent.click(screen.getByRole("button", { name: "Open Gamma" }));
        await userEvent.keyboard("{Escape}");

        expect(selected()).toEqual([]);
      });

      it("lets it through with nothing selected, held down too", async () => {
        renderFive();

        await userEvent.click(cell("Beta"));
        await userEvent.click(cell("Beta"));

        expect(fireEvent.keyDown(document.activeElement!, { key: "Escape" })).toBe(true);
        expect(fireEvent.keyDown(document.activeElement!, { key: "Escape", repeat: true })).toBe(
          true,
        );
      });

      it("lets it through when the selection holds only rows the table doesn't have", async () => {
        const onSelectedIdsChange = vi.fn();
        render(
          <Table
            selectable
            columns={WITH_CONTROL}
            getRowId={(row) => row.id}
            label="Files"
            rows={FIVE}
            selectedIds={new Set(["removed"])}
            onSelectedIdsChange={onSelectedIdsChange}
          />,
        );

        await userEvent.click(screen.getByRole("button", { name: "Open Beta" }));

        expect(fireEvent.keyDown(document.activeElement!, { key: "Escape" })).toBe(true);
        expect(onSelectedIdsChange).not.toHaveBeenCalled();
      });

      it("changes nothing more while held down, and keeps the repeats to itself", async () => {
        const { onSelectedIdsChange, repeatLetThrough } = await holdDown({ key: "Escape" });

        expect(onSelectedIdsChange).toHaveBeenCalledTimes(1);
        expect(repeatLetThrough).toBe(false);
      });

      it("leaves the selection with a modifier held", async () => {
        renderFive();

        await userEvent.click(cell("Beta"));

        for (const modifier of ["Shift", "Control", "Alt", "Meta"]) {
          await userEvent.keyboard(`{${modifier}>}{Escape}{/${modifier}}`);
        }

        expect(selected()).toEqual(["Beta"]);
      });

      // A tooltip's trigger keeps Escape to itself, but one open over a row under the pointer
      // closes from the same press that reaches the table.
      it("closes an open tooltip first, then clears the selection", async () => {
        render(
          <Table
            selectable
            columns={[
              COLUMNS[0],
              {
                id: "open",
                header: "Open",
                cell: (row) => (
                  <Tooltip content={`Opens ${row.name}`}>
                    <button type="button">Open {row.name}</button>
                  </Tooltip>
                ),
              },
            ]}
            getRowId={(row) => row.id}
            label="Files"
            rows={FIVE}
          />,
        );

        await userEvent.click(cell("Beta"));
        await userEvent.hover(screen.getByRole("button", { name: "Open Gamma" }));
        await screen.findByRole("tooltip");

        await userEvent.keyboard("{Escape}");

        await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
        expect(selected()).toEqual(["Beta"]);

        await userEvent.keyboard("{Escape}");

        expect(selected()).toEqual([]);
      });

      it("leaves a text field's Escape to it", async () => {
        renderWithToolbarAndAside();

        await userEvent.click(cell("Beta"));
        await userEvent.type(screen.getByRole("textbox", { name: "Filter" }), "be");
        await userEvent.keyboard("{Escape}");

        expect(selected()).toEqual(["Beta"]);
      });

      it("leaves the aside's Escape to it", async () => {
        renderWithToolbarAndAside();

        await userEvent.click(cell("Beta"));
        await userEvent.click(screen.getByRole("button", { name: "Panel" }));
        await userEvent.keyboard("{Escape}");

        expect(selected()).toEqual(["Beta"]);
      });

      it("closes an open popover and keeps the selection", async () => {
        renderWithToolbarAndAside();

        await userEvent.click(cell("Beta"));
        await userEvent.click(screen.getByRole("button", { name: "Options" }));
        await userEvent.click(screen.getByRole("button", { name: "Inner action" }));
        await userEvent.keyboard("{Escape}");

        expect(screen.queryByRole("button", { name: "Inner action" })).toBeNull();
        expect(selected()).toEqual(["Beta"]);
      });

      it("closes a row's menu and keeps the selection", async () => {
        render(
          <Table
            selectable
            columns={COLUMNS}
            getRowId={(row) => row.id}
            label="Files"
            rowMenu={(row) => <button type="button">Menu for {row.name}</button>}
            rows={FIVE}
          />,
        );

        await userEvent.click(cell("Beta"));
        fireEvent.contextMenu(cell("Beta"));
        await userEvent.keyboard("{Escape}");

        expect(screen.queryByRole("button", { name: "Menu for Beta" })).toBeNull();
        expect(selected()).toEqual(["Beta"]);
      });
    });

    describe("double-clicked", () => {
      // FIVE's rows come after the header row.
      const rowOf = (index: number) => screen.getAllByRole("row")[index + 1];

      it("reports a row's double-click, leaving only that row selected", async () => {
        const onRowDoubleClick = vi.fn();
        renderFive(onRowDoubleClick);

        await userEvent.click(rowOf(0));
        await clickWith("Gamma", "Control");
        await userEvent.dblClick(rowOf(1));

        expect(onRowDoubleClick).toHaveBeenCalledTimes(1);
        expect(onRowDoubleClick).toHaveBeenCalledWith(FIVE[1]);
        expect(selected()).toEqual(["Beta"]);
      });

      it("keeps a row that was the only one selected, though its first click deselects it", async () => {
        const onRowDoubleClick = vi.fn();
        renderFive(onRowDoubleClick);

        await userEvent.click(rowOf(1));
        await userEvent.dblClick(rowOf(1));

        expect(onRowDoubleClick).toHaveBeenCalledWith(FIVE[1]);
        expect(selected()).toEqual(["Beta"]);
      });

      it("never empties the selection on its second click", async () => {
        const onSelectedIdsChange = vi.fn();
        render(
          <Table
            selectable
            columns={WITH_CONTROL}
            getRowId={(row) => row.id}
            label="Files"
            rows={FIVE}
            onRowDoubleClick={vi.fn()}
            onSelectedIdsChange={onSelectedIdsChange}
          />,
        );

        await userEvent.dblClick(rowOf(1));

        expect(onSelectedIdsChange).not.toHaveBeenCalledWith(new Set());
        expect(onSelectedIdsChange).toHaveBeenLastCalledWith(new Set(["beta"]));
      });

      it("Ctrl+clicking a row twice quickly toggles it twice and opens nothing", async () => {
        const onRowDoubleClick = vi.fn();
        renderFive(onRowDoubleClick);
        await userEvent.click(rowOf(0));

        fireEvent.click(rowOf(1), { ctrlKey: true, detail: 1 });
        expect(selected()).toEqual(["Alpha", "Beta"]);
        fireEvent.click(rowOf(1), { ctrlKey: true, detail: 2 });
        fireEvent.doubleClick(rowOf(1), { ctrlKey: true });

        expect(selected()).toEqual(["Alpha"]);
        expect(onRowDoubleClick).not.toHaveBeenCalled();
      });

      it("Shift+double-click opens nothing", async () => {
        const onRowDoubleClick = vi.fn();
        renderFive(onRowDoubleClick);
        await userEvent.click(rowOf(0));

        fireEvent.doubleClick(rowOf(2), { shiftKey: true });

        expect(onRowDoubleClick).not.toHaveBeenCalled();
        expect(selected()).toEqual(["Alpha"]);
      });

      it("ignores a double-click on a control in the row", async () => {
        const onRowDoubleClick = vi.fn();
        renderFive(onRowDoubleClick);

        await userEvent.dblClick(screen.getByRole("button", { name: "Open Beta" }));

        expect(onRowDoubleClick).not.toHaveBeenCalled();
      });

      it("doesn't select the word under it", () => {
        renderFive(vi.fn());

        // fireEvent says false once the default, selecting the word, is prevented.
        expect(fireEvent.mouseDown(rowOf(1), { detail: 2 })).toBe(false);
        expect(fireEvent.mouseDown(rowOf(1), { detail: 1 })).toBe(true);
      });

      it("still deselects the only selected row on two slow clicks", async () => {
        renderFive(vi.fn());

        await userEvent.click(rowOf(0));
        await userEvent.click(rowOf(0));

        expect(selected()).toEqual([]);
      });
    });
  });
});

describe("Table with resizable columns", () => {
  const RESIZABLE: Array<ITableColumn<IRow>> = [{ ...COLUMNS[0], resizable: false }, COLUMNS[1]];

  type Widths = { [columnId: string]: number | undefined };

  const tracks = () => layoutOf(screen.getByRole("grid")).style.gridTemplateColumns;

  const renderResizable = ({
    columns = RESIZABLE,
    columnWidths,
    resizes = true,
  }: {
    columns?: Array<ITableColumn<IRow>>;
    columnWidths?: { [columnId: string]: number };
    resizes?: boolean;
  } = {}) => {
    const onColumnWidthsChange = vi.fn<(widths: Widths) => void>();
    render(
      <Table
        columnWidths={columnWidths}
        columns={columns}
        getRowId={(row) => row.id}
        label="Files"
        rows={ROWS}
        onColumnWidthsChange={resizes ? onColumnWidthsChange : undefined}
      />,
    );
    return onColumnWidthsChange;
  };

  /** Draws every element 120px wide, or as `widths` has it by the column whose header it is. */
  const drawWidths = (widths: { [columnId: string]: number } = {}) =>
    vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: HTMLElement) {
        return { width: widths[this.dataset.columnId ?? ""] ?? 120 } as DOMRect;
      });

  beforeEach(() => {
    drawWidths();
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1000);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("gives a resizable column's header a handle, down to 60px or its own least", () => {
    renderResizable({ columns: [{ ...COLUMNS[0], minWidth: 280 }, COLUMNS[1]] });

    const [nameHeader, sizeHeader] = screen.getAllByRole("columnheader");
    expect(within(nameHeader).getByRole("separator")).toHaveAttribute("aria-valuemin", "280");
    expect(within(sizeHeader).getByRole("separator")).toHaveAttribute("aria-valuemin", "60");
  });

  it("gives no handle to a column that can't be resized", () => {
    renderResizable();

    const [nameHeader] = screen.getAllByRole("columnheader");
    expect(within(nameHeader).queryByRole("separator")).toBeNull();
  });

  it("gives no handles, and no gap, to a table that doesn't resize its columns", () => {
    renderResizable({ columns: [COLUMNS[1]], resizes: false });

    expect(screen.queryByRole("separator")).toBeNull();
    expect(tracks()).toBe(`var(--nxm-table-gutter-start) 80px ${END_TRACK}`);
  });

  it("draws a column at the width it was resized to", () => {
    renderResizable({ columnWidths: { size: 200 } });

    expect(tracks()).toContain("200px");
  });

  it("resizes a column a step at a time from the keyboard, to its bounds, and resets it", () => {
    const onColumnWidthsChange = renderResizable();
    const handle = screen.getByRole("separator");

    for (const key of ["ArrowRight", "ArrowLeft", "Home", "End", "Enter"]) {
      fireEvent.keyDown(handle, { key });
    }

    expect(onColumnWidthsChange.mock.calls).toEqual([
      [{ size: 136 }],
      [{ size: 104 }],
      [{ size: 60 }],
      [{ size: 1000 }],
      [{ size: undefined }],
    ]);
  });

  it("resets a column on a double-click", () => {
    const onColumnWidthsChange = renderResizable({ columnWidths: { size: 200 } });

    fireEvent.doubleClick(screen.getByRole("separator"));

    expect(onColumnWidthsChange).toHaveBeenCalledWith({ size: undefined });
  });

  it("draws a drag as it goes and keeps its width once it's let go of", () => {
    const onColumnWidthsChange = renderResizable();
    const handle = screen.getByRole("separator");

    fireEvent.pointerDown(handle, { button: 0, clientX: 100 });
    fireEvent.pointerMove(handle, { clientX: 150 });

    expect(tracks()).toContain("170px");
    expect(handle).toHaveAttribute("aria-valuenow", "170");
    expect(onColumnWidthsChange).not.toHaveBeenCalled();

    fireEvent.pointerUp(handle, { clientX: 150 });

    expect(onColumnWidthsChange.mock.calls).toEqual([[{ size: 170 }]]);
  });

  it("keeps nothing from a drag that's cancelled, and draws the kept widths again", () => {
    const onColumnWidthsChange = renderResizable();
    const handle = screen.getByRole("separator");
    const kept = tracks();

    fireEvent.pointerDown(handle, { button: 0, clientX: 100 });
    fireEvent.pointerMove(handle, { clientX: 150 });
    fireEvent.pointerCancel(handle);

    expect(onColumnWidthsChange).not.toHaveBeenCalled();
    expect(tracks()).toBe(kept);
  });

  it("drags a column narrower than its width, but never below 60px", () => {
    const onColumnWidthsChange = renderResizable();
    const handle = screen.getByRole("separator");

    fireEvent.pointerDown(handle, { button: 0, clientX: 100 });
    fireEvent.pointerMove(handle, { clientX: 0 });

    expect(tracks()).toContain("60px");

    fireEvent.pointerUp(handle, { clientX: 0 });

    expect(onColumnWidthsChange.mock.calls).toEqual([[{ size: 60 }]]);
  });

  it("keeps nothing when a column is dragged back to its width", () => {
    const onColumnWidthsChange = renderResizable();
    const handle = screen.getByRole("separator");

    fireEvent.pointerDown(handle, { button: 0, clientX: 100 });
    fireEvent.pointerMove(handle, { clientX: 60 });

    expect(tracks()).toContain("80px");

    fireEvent.pointerUp(handle, { clientX: 60 });

    expect(onColumnWidthsChange).toHaveBeenCalledWith({ size: undefined });
  });

  it("holds a column that shares what's left at its drawn width, kept with the resize in one change", () => {
    drawWidths({ name: 500 });
    const onColumnWidthsChange = renderResizable({ columns: COLUMNS });
    const [, sizeHandle] = screen.getAllByRole("separator");

    fireEvent.pointerDown(sizeHandle, { button: 0, clientX: 100 });
    fireEvent.pointerMove(sizeHandle, { clientX: 120 });

    expect(tracks()).toContain("500px 140px");
    expect(onColumnWidthsChange).not.toHaveBeenCalled();

    fireEvent.pointerUp(sizeHandle, { clientX: 120 });

    expect(onColumnWidthsChange.mock.calls).toEqual([[{ name: 500, size: 140 }]]);
  });

  it("holds nothing while a column is narrower, so the one that shares what's left takes it", () => {
    drawWidths({ name: 500 });
    const onColumnWidthsChange = renderResizable({ columns: COLUMNS });
    const [, sizeHandle] = screen.getAllByRole("separator");

    fireEvent.pointerDown(sizeHandle, { button: 0, clientX: 100 });
    fireEvent.pointerMove(sizeHandle, { clientX: 150 });

    expect(tracks()).toContain("500px 170px");

    fireEvent.pointerMove(sizeHandle, { clientX: 90 });

    expect(tracks()).toContain("minmax(280px, 1fr) 110px");

    fireEvent.pointerUp(sizeHandle, { clientX: 90 });
    fireEvent.keyDown(sizeHandle, { key: "ArrowLeft" });

    expect(onColumnWidthsChange.mock.calls).toEqual([[{ size: 110 }], [{ size: 104 }]]);
  });

  it("keeps one that shares what's left at least its saved width while a column is narrower", () => {
    drawWidths({ name: 500, size: 170 });
    const onColumnWidthsChange = renderResizable({
      columns: COLUMNS,
      columnWidths: { name: 500, size: 170 },
    });
    const [, sizeHandle] = screen.getAllByRole("separator");

    fireEvent.pointerDown(sizeHandle, { button: 0, clientX: 100 });
    fireEvent.pointerMove(sizeHandle, { clientX: 80 });

    expect(tracks()).toContain("minmax(500px, 1fr) 150px");

    fireEvent.pointerUp(sizeHandle, { clientX: 80 });

    expect(onColumnWidthsChange.mock.calls).toStrictEqual([[{ size: 150 }]]);
  });

  it("lets one that shares what's left do so again once a narrower column frees more than it overflowed", () => {
    const widths = { name: 500, size: 170 };
    drawWidths(widths);
    const onColumnWidthsChange = renderResizable({
      columns: COLUMNS,
      columnWidths: { name: 500, size: 170 },
    });
    const [, sizeHandle] = screen.getAllByRole("separator");

    fireEvent.pointerDown(sizeHandle, { button: 0, clientX: 100 });
    fireEvent.pointerMove(sizeHandle, { clientX: 20 });
    widths.name = 530;
    fireEvent.pointerUp(sizeHandle, { clientX: 20 });
    fireEvent.keyDown(sizeHandle, { key: "ArrowLeft" });

    expect(onColumnWidthsChange.mock.calls).toStrictEqual([
      [{ name: undefined, size: 90 }],
      [{ name: undefined, size: 154 }],
    ]);
  });

  it("holds nothing whose header can't be measured", () => {
    drawWidths({ name: 0 });
    const onColumnWidthsChange = renderResizable({ columns: COLUMNS });
    const [, sizeHandle] = screen.getAllByRole("separator");

    fireEvent.keyDown(sizeHandle, { key: "ArrowRight" });

    expect(onColumnWidthsChange.mock.calls).toEqual([[{ size: 136 }]]);
  });
});

describe("Table with a toolbar", () => {
  it("puts it in the head above the header row, which counts it among the rows", () => {
    render(
      <Table
        columns={COLUMNS}
        getRowId={(row) => row.id}
        label="Files"
        rows={ROWS}
        toolbar={<button type="button">Search</button>}
      />,
    );

    const grid = screen.getByRole("grid");
    const [toolbar, header, first] = within(grid).getAllByRole("row");
    expect(within(toolbar).getByRole("gridcell")).toHaveAttribute("aria-colspan", "2");
    expect(within(toolbar).getByRole("button", { name: "Search" })).toBeInTheDocument();
    expect(header).toHaveAttribute("aria-rowindex", "2");
    expect(first).toHaveAttribute("aria-rowindex", "3");
    expect(grid).toHaveAttribute("aria-rowcount", String(ROWS.length + 2));
  });

  it("leaves the room it's given at the columns' right for an aside", () => {
    const renderWith = (asideWidth?: `${number}rem`) => (
      <Table
        asideWidth={asideWidth}
        columns={COLUMNS}
        getRowId={(row) => row.id}
        label="Files"
        rows={ROWS}
      />
    );
    const { rerender } = render(renderWith("27rem"));

    const layout = () => layoutOf(screen.getByRole("grid"));
    expect(layout().style.getPropertyValue("--nxm-table-aside-width")).toBe("27rem");
    expect(layout()).toHaveAttribute("data-aside");

    rerender(renderWith());
    expect(layout().style.getPropertyValue("--nxm-table-aside-width")).toBe("");
    expect(layout()).not.toHaveAttribute("data-aside");
  });

  it("lays its aside out with it but outside the grid", () => {
    render(
      <Table
        aside={<button type="button">Close</button>}
        columns={COLUMNS}
        getRowId={(row) => row.id}
        label="Files"
        rows={ROWS}
      />,
    );

    const grid = screen.getByRole("grid");
    const close = screen.getByRole("button", { name: "Close" });
    expect(grid).not.toContainElement(close);
    expect(layoutOf(grid)).toContainElement(close);
  });

  it("keeps the selection when its aside is clicked", async () => {
    const onSelectedIdsChange = vi.fn();
    render(
      <Table
        aside={<button type="button">Close</button>}
        columns={COLUMNS}
        getRowId={(row) => row.id}
        label="Files"
        rows={ROWS}
        selectable
        selectedIds={new Set(["a"])}
        onSelectedIdsChange={onSelectedIdsChange}
      />,
    );

    await userEvent.click(screen.getByRole("button", { name: "Close" }));

    expect(onSelectedIdsChange).not.toHaveBeenCalled();
  });

  it("tells how far below its top the header row starts, under the toolbar", () => {
    // Nothing is laid out here, so the head is at 0 and the header row where the toolbar ends.
    const rect = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: HTMLElement) {
        return { top: this.classList.contains("nxm-table-header") ? 52 : 0 } as DOMRect;
      });
    const onHeaderOffsetChange = vi.fn();

    render(
      <Table
        columns={COLUMNS}
        getRowId={(row) => row.id}
        label="Files"
        rows={ROWS}
        toolbar={<button type="button">Search</button>}
        onHeaderOffsetChange={onHeaderOffsetChange}
      />,
    );
    rect.mockRestore();

    expect(onHeaderOffsetChange).toHaveBeenLastCalledWith(52);
  });
});

describe("Table with a footer", () => {
  it("puts it after the rows, as the last of them", () => {
    render(
      <Table
        columns={COLUMNS}
        footer={<button type="button">Deselect all</button>}
        getRowId={(row) => row.id}
        label="Files"
        rows={ROWS}
      />,
    );

    const grid = screen.getByRole("grid");
    const footer = within(grid).getAllByRole("row").at(-1) as HTMLElement;
    expect(within(footer).getByRole("button", { name: "Deselect all" })).toBeInTheDocument();
    expect(footer).toHaveAttribute("aria-rowindex", String(ROWS.length + 2));
    expect(grid).toHaveAttribute("aria-rowcount", String(ROWS.length + 2));
  });
});

describe("Table with nothing to show", () => {
  it("shows what it's given in place of the rows", () => {
    render(
      <Table
        columns={COLUMNS}
        empty={<p>No files match</p>}
        getRowId={(row) => row.id}
        label="Files"
        rows={[]}
      />,
    );

    const grid = screen.getByRole("grid");
    const [, empty] = within(grid).getAllByRole("row");
    expect(within(empty).getByText("No files match")).toBeInTheDocument();
    expect(grid).toHaveAttribute("aria-rowcount", "2");
  });

  it("leaves it out while there are rows", () => {
    render(
      <Table
        columns={COLUMNS}
        empty={<p>No files match</p>}
        getRowId={(row) => row.id}
        label="Files"
        rows={ROWS}
      />,
    );

    expect(screen.queryByText("No files match")).toBeNull();
  });
});

describe("Table with groups", () => {
  const GROUPS = [
    { id: "first", label: "First", rows: [ROWS[0], ROWS[1]] },
    { id: "second", label: "Second", rows: [ROWS[1]] },
  ];

  const GROUPED_COLUMNS: Array<ITableColumn<IRow>> = [
    { ...COLUMNS[0], groupCell: (group) => <span data-testid="group-name">{group.label}</span> },
    COLUMNS[1],
  ];

  const renderGrouped = () =>
    render(
      <Table columns={GROUPED_COLUMNS} getRowId={(row) => row.id} groups={GROUPS} label="Files" />,
    );

  // Its solid background would hide the group's tint, so it takes the group's colour itself.
  it("gives a sticky column's cells their group's colour", () => {
    render(
      <Table
        columns={[GROUPED_COLUMNS[0], { ...GROUPED_COLUMNS[1], sticky: "end" }]}
        getRowId={(row) => row.id}
        groups={[{ ...GROUPS[0], image: "first.png" }, GROUPS[1]]}
        label="Files"
      />,
    );

    const colours = [...document.querySelectorAll<HTMLElement>('[data-sticky="end"]')].map(
      (cell) =>
        cell
          .closest<HTMLElement>(".nxm-table-group")
          ?.style.getPropertyValue("--nxm-table-group-colour") ?? "header",
    );
    // The header, the first group's row and its two rows, then the second group's.
    expect(colours).toEqual(["header", ...Array(3).fill("rgb(1, 2, 3)"), "", ""]);
  });

  it("is a treegrid of group rows, each above its own rows, a row in two groups in both", () => {
    renderGrouped();

    const grid = screen.getByRole("treegrid", { name: "Files" });
    const rows = within(grid).getAllByRole("row");
    expect(rows.map((row) => row.getAttribute("aria-level"))).toEqual([
      null,
      "1",
      "2",
      "2",
      "1",
      "2",
    ]);
    expect(screen.getAllByTestId("group-name").map((name) => name.textContent)).toEqual([
      "First",
      "Second",
    ]);
  });

  it("tints a group from its image, when it has one", () => {
    render(
      <Table
        columns={GROUPED_COLUMNS}
        getRowId={(row) => row.id}
        groups={[{ ...GROUPS[0], image: "first.png" }, GROUPS[1]]}
        label="Files"
      />,
    );

    const groupOf = (name: string) =>
      screen.getByRole("button", { name }).closest('[role="rowgroup"]') as HTMLElement;

    expect(groupOf("First").style.getPropertyValue("--nxm-table-group-colour")).toBe(
      "rgb(1, 2, 3)",
    );
    expect(groupOf("Second").style.getPropertyValue("--nxm-table-group-colour")).toBe("");
  });

  it("collapses a group's rows from its button, and opens them again", async () => {
    renderGrouped();
    const toggle = screen.getByRole("button", { name: "First" });

    await userEvent.click(toggle);

    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.getAllByRole("row")).toHaveLength(4);
    expect(screen.getByRole("treegrid")).toHaveAttribute("aria-rowcount", "4");

    await userEvent.click(toggle);

    expect(screen.getAllByRole("row")).toHaveLength(6);
  });

  // So the sticky column's shadow runs on under the last row, whatever that row is.
  it("has a strip for the sticky column's shadow below its rows, only with a sticky column", () => {
    const { unmount } = renderGrouped();
    expect(document.querySelector(".nxm-table-end")).toBeNull();
    unmount();

    render(
      <Table
        columns={[GROUPED_COLUMNS[0], { ...GROUPED_COLUMNS[1], sticky: "end" }]}
        getRowId={(row) => row.id}
        groups={GROUPS}
        label="Files"
      />,
    );

    const strip = document.querySelector(".nxm-table-end");
    expect(strip).toHaveAttribute("aria-hidden");
    expect(screen.getByRole("treegrid")).not.toContainElement(strip as HTMLElement);
  });
});

describe("Table in a scrolling page", () => {
  const MANY: IRow[] = Array.from({ length: 200 }, (_, index) => ({
    id: String(index),
    name: `Row ${index}`,
    size: index,
  }));

  const FOCUSABLE: Array<ITableColumn<IRow>> = [
    { id: "name", header: "Name", cell: (row) => <button type="button">{row.name}</button> },
  ];

  // jsdom has no layout: give the page's scroller a height, and the rows a place in it.
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(
      function (this: HTMLElement) {
        return this.dataset.testid === "page" ? 400 : 0;
      },
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const renderInPage = () =>
    render(
      <div data-testid="page" style={{ overflowY: "auto" }}>
        <Table columns={FOCUSABLE} getRowId={(row) => row.id} label="Files" rows={MANY} />
      </div>,
    );

  const scrollTo = (page: HTMLElement, top: number) => {
    Object.defineProperty(page, "scrollTop", { configurable: true, value: top });
    fireEvent.scroll(page);
  };

  it("renders only the rows in view, counting them all", () => {
    renderInPage();

    const grid = screen.getByRole("grid");
    const rows = within(grid).getAllByRole("row").slice(1);
    expect(rows.length).toBeLessThan(30);
    expect(rows[0]).toHaveAttribute("aria-rowindex", "2");
    expect(grid).toHaveAttribute("aria-rowcount", String(MANY.length + 1));
  });

  it("renders the rows scrolled to, keeping the focused one", () => {
    renderInPage();
    act(() => screen.getByRole("button", { name: "Row 0" }).focus());

    scrollTo(screen.getByTestId("page"), 4000);

    expect(screen.getByRole("button", { name: "Row 100" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Row 0" })).toHaveFocus();
    expect(screen.queryByRole("button", { name: "Row 1" })).toBeNull();
  });

  const renderGroupedInPage = () =>
    render(
      <div data-testid="page" style={{ overflowY: "auto" }}>
        <Table
          columns={FOCUSABLE}
          getRowId={(row) => row.id}
          groups={[
            { id: "first", label: "First", rows: MANY.slice(0, 100) },
            { id: "second", label: "Second", rows: MANY.slice(100) },
          ]}
          label="Files"
        />
      </div>,
    );

  const groupOf = (name: string) =>
    screen.getByRole("button", { name }).closest('[role="rowgroup"]') as HTMLElement;

  // A heading's height with the gap above it, a row's, and the spacers' between them.
  const heightOf = (group: HTMLElement) =>
    [...group.children].reduce((height, child) => {
      if (child.getAttribute("role") === "row") {
        return height + (child.getAttribute("aria-expanded") === null ? 40 : 52);
      }
      return height + parseFloat((child as HTMLElement).style.height || "0");
    }, 0);

  it("keeps the heading of the group scrolled into, which sticks over its rows", () => {
    renderGroupedInPage();

    scrollTo(screen.getByTestId("page"), 2000);

    expect(screen.getByRole("button", { name: "First" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Row 1" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Second" })).toBeNull();
  });

  it("puts a group's heading and rows in a rowgroup as tall as all its rows", () => {
    renderGroupedInPage();

    scrollTo(screen.getByTestId("page"), 2000);

    const first = groupOf("First");
    expect(within(first).getByRole("button", { name: "Row 50" })).toBeInTheDocument();
    expect(heightOf(first)).toBe(52 + 100 * 40);
  });

  it("starts each group's rowgroup where its heading is", () => {
    renderGroupedInPage();

    expect(within(groupOf("First")).getByRole("button", { name: "Row 0" })).toBeInTheDocument();
  });
});

describe("Table's context menus", () => {
  const GROUPS = [
    { id: "first", label: "First", rows: [ROWS[0]] },
    { id: "second", label: "Second", rows: [ROWS[1]] },
  ];

  const groupRow = (name: string) =>
    screen.getByRole("button", { name }).closest('[role="row"]') as HTMLElement;
  const row = (name: string) => screen.getByText(name).closest('[role="row"]') as HTMLElement;
  const menuItems = () => screen.getAllByRole("menuitem").map((item) => item.textContent);
  // Hidden too: an open menu hides the rest of the page from assistive tech, as it holds focus.
  const checkbox = (name: string) => within(row(name)).getByRole("checkbox", { hidden: true });
  const checked = (name: string) => checkbox(name).getAttribute("aria-checked") === "true";

  const renderGrouped = (selectable = true) =>
    render(
      <Table
        columns={COLUMNS}
        getRowId={(r) => r.id}
        getRowLabel={(r) => r.name}
        groups={GROUPS}
        label="Files"
        selectable={selectable}
      />,
    );

  it("offers to collapse an open group, or every one, and to select its rows", () => {
    renderGrouped();

    fireEvent.contextMenu(groupRow("First"));

    expect(menuItems()).toEqual(["Collapse", "Collapse all", "Select all in group"]);
  });

  describe("a group heading's …", () => {
    const more = (name: string) =>
      within(groupRow(name)).getByRole("button", { name: "More actions" });
    const separators = () => screen.getAllByRole("separator").length;

    const tracking = () => ({
      onActionClick: vi.fn(),
      onPinChange: vi.fn(),
      onPinsReset: vi.fn(),
    });

    const renderWithMenu = ({
      groupMenu,
      groupTracking,
      sticky = false,
    }: {
      groupMenu?: (group: { id: string }) => IToolbarAction[];
      groupTracking?: ReturnType<typeof tracking>;
      sticky?: boolean;
    } = {}) =>
      render(
        <Table
          columns={[
            { ...COLUMNS[0], groupCell: () => <span>start</span> },
            { ...COLUMNS[1], sticky: sticky ? "end" : undefined },
            { id: "last", header: "Last", width: "40px", cell: () => null },
          ]}
          getRowId={(r) => r.id}
          groupMenu={groupMenu}
          groupTracking={groupTracking}
          groups={GROUPS}
          label="Files"
          selectable
        />,
      );

    const open = (onClick = vi.fn()): IToolbarAction => ({
      id: "open",
      label: "Open",
      onClick,
      section: "own",
    });

    it("is on every group heading, at the end of the last column's cell", () => {
      renderWithMenu();

      for (const name of ["First", "Second"]) {
        const cells = within(groupRow(name)).getAllByRole("gridcell");
        expect(cells[cells.length - 1].lastElementChild).toContainElement(more(name));
      }
    });

    it("is in the sticky column's cell, where there is one", () => {
      renderWithMenu({ sticky: true });

      const stuck = groupRow("First").querySelector('[data-sticky="end"]') as HTMLElement;
      expect(within(stuck).getByRole("button", { name: "More actions" })).toBeInTheDocument();
    });

    it("lists exactly the context menu's items, the group's own after the built-in ones", async () => {
      renderWithMenu({ groupMenu: (group) => (group.id === "first" ? [open()] : []) });

      fireEvent.contextMenu(groupRow("First"));
      const contextItems = menuItems();
      const contextSeparators = separators();
      await userEvent.keyboard("{Escape}");

      await userEvent.click(more("First"));

      expect(menuItems()).toEqual(contextItems);
      expect(separators()).toBe(contextSeparators);
      expect(contextItems).toEqual(["Collapse", "Collapse all", "Select all in group", "Open"]);
      expect(contextSeparators).toBe(2);
    });

    const clicks = (groupTracking: ReturnType<typeof tracking>) =>
      groupTracking.onActionClick.mock.calls.map(([{ id, properties }, surface]) => [
        id,
        properties,
        surface,
      ]);

    it("counts a built-in item once from either, with the state it moves to", async () => {
      const groupTracking = tracking();
      renderWithMenu({ groupTracking });

      await userEvent.click(more("First"));
      await userEvent.click(screen.getByRole("menuitem", { name: "Collapse" }));

      expect(clicks(groupTracking)).toEqual([["collapse", { expanded: false }, "overflow"]]);
      expect(groupRow("First").getAttribute("aria-expanded")).toBe("false");
      expect(screen.queryByRole("menu")).toBeNull();

      fireEvent.contextMenu(groupRow("Second"));
      await userEvent.click(screen.getByRole("menuitem", { name: "Collapse" }));

      expect(groupRow("Second").getAttribute("aria-expanded")).toBe("false");
      expect(screen.queryByRole("menu")).toBeNull();

      await userEvent.click(more("First"));
      await userEvent.click(screen.getByRole("menuitem", { name: "Expand" }));

      expect(clicks(groupTracking)).toEqual([
        ["collapse", { expanded: false }, "overflow"],
        ["collapse", { expanded: false }, "menu"],
        ["collapse", { expanded: true }, "overflow"],
      ]);
      expect(groupRow("First").getAttribute("aria-expanded")).toBe("true");
    });

    it("counts Collapse all and Select all in group by id, with the state they move to", async () => {
      const groupTracking = tracking();
      renderWithMenu({ groupTracking });

      await userEvent.click(more("First"));
      await userEvent.click(screen.getByRole("menuitem", { name: "Collapse all" }));
      fireEvent.contextMenu(groupRow("Second"));
      await userEvent.click(screen.getByRole("menuitem", { name: "Expand all" }));
      fireEvent.contextMenu(groupRow("Second"));
      await userEvent.click(screen.getByRole("menuitem", { name: "Select all in group" }));
      await userEvent.click(more("Second"));
      await userEvent.click(screen.getByRole("menuitem", { name: "Deselect all in group" }));

      expect(clicks(groupTracking)).toEqual([
        ["collapse-all", { expanded: false }, "overflow"],
        ["collapse-all", { expanded: true }, "menu"],
        ["select-all", { selected: true }, "menu"],
        ["select-all", { selected: false }, "overflow"],
      ]);
    });

    it("counts the group's own action through groupTracking, as menu or overflow", async () => {
      const groupTracking = tracking();
      const onClick = vi.fn();
      renderWithMenu({ groupMenu: () => [open(onClick)], groupTracking });

      fireEvent.contextMenu(groupRow("First"));
      await userEvent.click(screen.getByRole("menuitem", { name: "Open" }));
      await userEvent.click(more("Second"));
      await userEvent.click(screen.getByRole("menuitem", { name: "Open" }));

      expect(onClick).toHaveBeenCalledTimes(2);
      expect(groupTracking.onActionClick.mock.calls).toEqual([
        [expect.objectContaining({ id: "open" }), "menu"],
        [expect.objectContaining({ id: "open" }), "overflow"],
      ]);
    });

    it("neither collapses the group nor selects its rows when clicked", async () => {
      renderWithMenu();

      await userEvent.click(more("First"));

      expect(groupRow("First").getAttribute("aria-expanded")).toBe("true");
      expect(checked("Alpha")).toBe(false);
    });
  });

  it("adds a group's own actions after its built-in ones", async () => {
    const open = vi.fn();
    render(
      <Table
        columns={COLUMNS}
        getRowId={(r) => r.id}
        groupMenu={(group) => (group.id === "first" ? [{ label: "Open", onClick: open }] : [])}
        groups={GROUPS}
        label="Files"
        selectable
      />,
    );

    fireEvent.contextMenu(groupRow("First"));
    expect(menuItems()).toEqual(["Collapse", "Collapse all", "Select all in group", "Open"]);

    await userEvent.click(screen.getByRole("menuitem", { name: "Open" }));
    expect(open).toHaveBeenCalledTimes(1);
  });

  it("adds nothing to a group without actions of its own", () => {
    render(
      <Table
        columns={COLUMNS}
        getRowId={(r) => r.id}
        groupMenu={() => []}
        groups={GROUPS}
        label="Files"
        selectable
      />,
    );

    fireEvent.contextMenu(groupRow("Second"));

    expect(menuItems()).toEqual(["Collapse", "Collapse all", "Select all in group"]);
  });

  it("collapses the group, then offers to expand it", async () => {
    renderGrouped();

    fireEvent.contextMenu(groupRow("First"));
    await userEvent.click(screen.getByRole("menuitem", { name: "Collapse" }));

    expect(screen.getByRole("button", { name: "First" })).toHaveAttribute("aria-expanded", "false");
    fireEvent.contextMenu(groupRow("First"));
    expect(menuItems()).toEqual(["Expand", "Expand all", "Select all in group"]);
  });

  it("collapses every group, and expands them all again", async () => {
    renderGrouped();

    fireEvent.contextMenu(groupRow("First"));
    await userEvent.click(screen.getByRole("menuitem", { name: "Collapse all" }));
    expect(screen.getByRole("button", { name: "Second" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );

    fireEvent.contextMenu(groupRow("Second"));
    await userEvent.click(screen.getByRole("menuitem", { name: "Expand all" }));
    expect(screen.getByRole("button", { name: "First" })).toHaveAttribute("aria-expanded", "true");
  });

  it("adds the group's rows to the selection", async () => {
    renderGrouped();
    await userEvent.click(checkbox("Beta"));

    fireEvent.contextMenu(groupRow("First"));
    await userEvent.click(screen.getByRole("menuitem", { name: "Select all in group" }));

    expect([checked("Alpha"), checked("Beta")]).toEqual([true, true]);
  });

  it("offers to deselect the group's rows once they're all selected, leaving the rest", async () => {
    renderGrouped();
    await userEvent.click(checkbox("Alpha"));
    await userEvent.click(checkbox("Beta"));

    fireEvent.contextMenu(groupRow("First"));
    expect(menuItems()).toEqual(["Collapse", "Collapse all", "Deselect all in group"]);
    await userEvent.click(screen.getByRole("menuitem", { name: "Deselect all in group" }));

    expect([checked("Alpha"), checked("Beta")]).toEqual([false, true]);
  });

  it("expands every group from a collapsed one, though others are open", async () => {
    renderGrouped();
    fireEvent.contextMenu(groupRow("First"));
    await userEvent.click(screen.getByRole("menuitem", { name: "Collapse" }));

    fireEvent.contextMenu(groupRow("First"));
    await userEvent.click(screen.getByRole("menuitem", { name: "Expand all" }));

    expect(screen.getByRole("button", { name: "First" })).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("button", { name: "Second" })).toHaveAttribute("aria-expanded", "true");
  });

  it("selects the group's rows as they are when chosen, not when it opened", async () => {
    const { rerender } = renderGrouped();
    fireEvent.contextMenu(groupRow("First"));

    rerender(
      <Table
        selectable
        columns={COLUMNS}
        getRowId={(r) => r.id}
        getRowLabel={(r) => r.name}
        groups={[{ id: "first", label: "First", rows: ROWS }]}
        label="Files"
      />,
    );
    await userEvent.click(screen.getByRole("menuitem", { name: "Select all in group" }));

    expect([checked("Alpha"), checked("Beta")]).toEqual([true, true]);
  });

  it("closes once its group is gone", () => {
    const { rerender } = renderGrouped();
    fireEvent.contextMenu(groupRow("First"));

    rerender(
      <Table
        selectable
        columns={COLUMNS}
        getRowId={(r) => r.id}
        getRowLabel={(r) => r.name}
        groups={[GROUPS[1]]}
        label="Files"
      />,
    );

    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("offers no selecting where rows can't be selected", () => {
    renderGrouped(false);

    fireEvent.contextMenu(groupRow("First"));

    expect(menuItems()).toEqual(["Collapse", "Collapse all"]);
  });

  describe("a row's", () => {
    const renderWithMenu = () =>
      render(
        <Table
          selectable
          columns={COLUMNS}
          getRowId={(r) => r.id}
          getRowLabel={(r) => r.name}
          label="Files"
          rowMenu={(r, close) => (
            <button type="button" onClick={close}>
              Menu for {r.name}
            </button>
          )}
          rows={ROWS}
        />,
      );

    it("opens its menu, selecting just it when it wasn't selected", async () => {
      renderWithMenu();
      await userEvent.click(checkbox("Beta"));

      fireEvent.contextMenu(row("Alpha"));

      expect(screen.getByRole("button", { name: "Menu for Alpha" })).toBeInTheDocument();
      expect([checked("Alpha"), checked("Beta")]).toEqual([true, false]);
    });

    it("keeps the selection when it's one of those selected", async () => {
      renderWithMenu();
      await userEvent.click(checkbox("Alpha"));
      await userEvent.click(checkbox("Beta"));

      fireEvent.contextMenu(row("Alpha"));

      expect([checked("Alpha"), checked("Beta")]).toEqual([true, true]);
    });

    it("builds its menu from the row as it is now, and closes once it's gone", () => {
      const menuFor = (r: IRow) => <span>Menu for {r.name}</span>;
      const { rerender } = render(
        <Table
          columns={COLUMNS}
          getRowId={(r) => r.id}
          label="Files"
          rowMenu={menuFor}
          rows={ROWS}
        />,
      );
      fireEvent.contextMenu(row("Alpha"));

      rerender(
        <Table
          columns={COLUMNS}
          getRowId={(r) => r.id}
          label="Files"
          rowMenu={menuFor}
          rows={[{ ...ROWS[0], name: "Renamed" }, ROWS[1]]}
        />,
      );
      expect(screen.getByText("Menu for Renamed")).toBeInTheDocument();

      rerender(
        <Table
          columns={COLUMNS}
          getRowId={(r) => r.id}
          label="Files"
          rowMenu={menuFor}
          rows={[ROWS[1]]}
        />,
      );
      expect(screen.queryByRole("menu")).toBeNull();
    });

    it("opens from the keyboard under the focused control, handing focus back to it", async () => {
      renderWithMenu();
      const control = checkbox("Alpha");
      act(() => control.focus());

      fireEvent.contextMenu(control, { button: -1 });
      expect(
        screen.getByRole("button", { name: "Menu for Alpha", hidden: true }),
      ).toBeInTheDocument();
      await userEvent.keyboard("{Escape}");

      expect(control).toHaveFocus();
    });

    it("opens none from a right-click in something its row portalled out", () => {
      render(
        <Table
          selectable
          columns={[
            {
              id: "name",
              header: "Name",
              cell: (r) => (
                <>
                  {r.name}
                  {r.id === "a" && createPortal(<span>Portalled</span>, document.body)}
                </>
              ),
            },
          ]}
          getRowId={(r) => r.id}
          label="Files"
          rowMenu={(r) => <span>Menu for {r.name}</span>}
          rows={ROWS}
        />,
      );

      fireEvent.contextMenu(screen.getByText("Portalled"));

      expect(screen.queryByText(/Menu for/)).toBeNull();
    });

    it("leaves the browser's menu alone without one", () => {
      renderTable();

      expect(fireEvent.contextMenu(row("Alpha"))).toBe(true);
    });
  });

  // The table reports, through callbacks, what's done with its menus; what's made of that is
  // the page's, so the table itself stays free of analytics.
  describe("reporting", () => {
    const renderReporting = () => {
      const onMenuOpen = vi.fn();

      render(
        <Table
          selectable
          columns={COLUMNS}
          getRowId={(r) => r.id}
          getRowLabel={(r) => r.name}
          groups={GROUPS}
          label="Files"
          rowMenu={(r) => <span>Menu for {r.name}</span>}
          onMenuOpen={onMenuOpen}
        />,
      );

      return { onMenuOpen };
    };

    it("says a menu opened on a group header, from the pointer", () => {
      const { onMenuOpen } = renderReporting();

      fireEvent.contextMenu(groupRow("First"), { clientX: 10, clientY: 10 });

      expect(onMenuOpen).toHaveBeenCalledWith("group", "pointer");
    });

    it("says a menu opened on a row, from the keyboard", () => {
      const { onMenuOpen } = renderReporting();

      fireEvent.contextMenu(row("Alpha"), { button: -1 });

      expect(onMenuOpen).toHaveBeenCalledWith("row", "keyboard");
    });

    it("says a menu opened on a row of a multi-selection", async () => {
      const { onMenuOpen } = renderReporting();
      await userEvent.click(checkbox("Alpha"));
      await userEvent.click(checkbox("Beta"));

      fireEvent.contextMenu(row("Alpha"), { clientX: 10, clientY: 10 });

      expect(onMenuOpen).toHaveBeenCalledWith("selection", "pointer");
    });
  });
});

describe("Table's focused row", () => {
  const GROUPS = [
    { id: "first", label: "First", rows: [ROWS[0]] },
    { id: "second", label: "Second", rows: [ROWS[1]] },
  ];
  const scrollIntoView = vi.fn();

  beforeEach(() => {
    scrollIntoView.mockClear();
    Element.prototype.scrollIntoView = scrollIntoView;
  });

  afterEach(() => {
    delete (Element.prototype as Partial<Element>).scrollIntoView;
  });

  const table = (props: {
    focusRowId?: string;
    onRowFocused?: () => void;
    onSelectedIdsChange?: (ids: ReadonlySet<string>) => void;
  }) => (
    <Table
      selectable
      columns={COLUMNS}
      focusRowId={props.focusRowId}
      getRowId={(r) => r.id}
      groups={GROUPS}
      label="Files"
      onRowFocused={props.onRowFocused}
      onSelectedIdsChange={props.onSelectedIdsChange}
    />
  );

  it("opens the row's group, scrolls to it, selects it alone and says so", async () => {
    const onRowFocused = vi.fn();
    const onSelectedIdsChange = vi.fn();
    const { rerender } = render(table({}));
    await userEvent.click(screen.getByRole("button", { name: "Second" }));

    rerender(table({ focusRowId: "b", onRowFocused, onSelectedIdsChange }));

    expect(screen.getByRole("button", { name: "Second" })).toHaveAttribute("aria-expanded", "true");
    expect(onSelectedIdsChange).toHaveBeenCalledWith(new Set(["b"]));
    expect(onRowFocused).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(scrollIntoView).toHaveBeenCalled());
    expect(scrollIntoView.mock.contexts[0]).toBe(screen.getByText("Beta").closest('[role="row"]'));
  });

  it("waits for a row it doesn't have yet", () => {
    const onRowFocused = vi.fn();
    render(table({ focusRowId: "c", onRowFocused }));

    expect(onRowFocused).not.toHaveBeenCalled();
  });
});

describe("tableGroupMenuSections", () => {
  const folding = (expanded: boolean) =>
    tableGroupMenuSections({
      expanded,
      onToggle: vi.fn(),
      onSetAllExpanded: vi.fn(),
      t: ((text: string) => text) as never,
    })[0];

  it("gives Collapse all Collapse's icon, and Expand all Expand's", () => {
    expect(folding(true).map(({ label, icon }) => [label, icon])).toEqual([
      ["Collapse", "unfold_less"],
      ["Collapse all", "unfold_less"],
    ]);
    expect(folding(false).map(({ label, icon }) => [label, icon])).toEqual([
      ["Expand", "unfold_more"],
      ["Expand all", "unfold_more"],
    ]);
  });

  it("gives each built-in item its id, whichever way its label reads", () => {
    for (const expanded of [true, false]) {
      for (const allSelected of [true, false]) {
        const ids = tableGroupMenuSections({
          allSelected,
          expanded,
          onDeselectAll: vi.fn(),
          onSelectAll: vi.fn(),
          onSetAllExpanded: vi.fn(),
          onToggle: vi.fn(),
          t: ((text: string) => text) as never,
        })
          .flat()
          .map(({ id }) => id);

        expect(ids).toEqual(["collapse", "collapse-all", "select-all"]);
      }
    }
  });
});

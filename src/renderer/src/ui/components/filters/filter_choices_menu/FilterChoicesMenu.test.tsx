import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React, { type ComponentProps } from "react";
import { describe, expect, it, vi } from "vitest";

import { Popover } from "@/ui/components/popover/Popover";
import { PopoverButton } from "@/ui/components/popover/PopoverButton";
import { PopoverPanel } from "@/ui/components/popover/PopoverPanel";

import { FilterChoicesMenu, type IFilterChoice } from "./FilterChoicesMenu";

const choices: IFilterChoice[] = [
  { id: "a", label: "Armour", count: 3 },
  { id: "b", label: "Animation", count: 2 },
  { id: "c", label: "Bug fixes", count: 1 },
];

type IMenuProps = ComponentProps<typeof FilterChoicesMenu>;

const props = (change: Partial<IMenuProps> = {}): IMenuProps => ({
  label: "Category",
  choices,
  ticked: [],
  onChange: vi.fn<(ticked: string[]) => void>(),
  onSelect: vi.fn<() => void>(),
  ...change,
});

/** The rows' accessible names, in order. */
const rowNames = () =>
  screen
    .getAllByRole("menuitemcheckbox")
    .map((row) => row.getAttribute("aria-label") ?? row.textContent);

/** Matches rows that start with these labels, in order. */
const rowsLabelled = (labels: string[]) => labels.map((label) => expect.stringContaining(label));

const search = {
  label: "Filter categories",
  placeholder: "Type to filter…",
  noMatchesLabel: "No matches",
};

describe("FilterChoicesMenu", () => {
  it("puts what was ticked when it opened at the top, and keeps rows in place while it's open", () => {
    const { rerender } = render(<FilterChoicesMenu {...props({ ticked: ["b"] })} />);
    expect(rowNames()).toEqual(rowsLabelled(["Animation", "Armour", "Bug fixes"]));

    rerender(<FilterChoicesMenu {...props({ ticked: ["b", "c"] })} />);
    expect(rowNames()).toEqual(rowsLabelled(["Animation", "Armour", "Bug fixes"]));
  });

  it("narrows the choices to what's typed, leaving static ones", async () => {
    render(
      <FilterChoicesMenu
        {...props({ search, staticChoices: [{ id: "none", label: "No category", count: 4 }] })}
      />,
    );

    await userEvent.type(screen.getByTestId("filter-search"), "arm");

    expect(rowNames()).toEqual(rowsLabelled(["No category", "Armour"]));
  });

  it("shows no matches when nothing matches", async () => {
    render(<FilterChoicesMenu {...props({ search })} />);

    await userEvent.type(screen.getByTestId("filter-search"), "zzz");

    expect(screen.getByTestId("filter-no-matches")).toBeInTheDocument();
  });

  it("says nothing matches only once something's typed", () => {
    render(
      <FilterChoicesMenu
        {...props({ search, choices: [], staticChoices: [{ id: "none", label: "No category" }] })}
      />,
    );

    expect(screen.queryByTestId("filter-no-matches")).not.toBeInTheDocument();
  });

  it("says why there's nothing to pick from when there's nothing", () => {
    render(<FilterChoicesMenu {...props({ choices: [], emptyLabel: "Nothing in use" })} />);

    expect(screen.getByTestId("filter-no-matches")).toBeInTheDocument();
  });

  it("shows how the choices are loading in their place, rather than why there are none", () => {
    render(
      <FilterChoicesMenu
        {...props({
          choices: [],
          emptyLabel: "Nothing in use",
          loadStatus: { status: "loading", label: "Loading" },
        })}
      />,
    );

    expect(screen.getByTestId("filter-load-status")).toHaveAttribute("data-status", "loading");
    expect(screen.queryByTestId("filter-no-matches")).toBeNull();
  });

  it("says only why there's nothing to pick from when there's nothing to search", async () => {
    render(<FilterChoicesMenu {...props({ search, choices: [], emptyLabel: "Nothing in use" })} />);

    await userEvent.type(screen.getByTestId("filter-search"), "zz");

    expect(screen.getAllByRole("status")).toHaveLength(1);
  });

  it("says nothing matches a search when only static choices are left", async () => {
    render(
      <FilterChoicesMenu
        {...props({ search, choices: [], staticChoices: [{ id: "none", label: "No category" }] })}
      />,
    );

    await userEvent.type(screen.getByTestId("filter-search"), "xyz");

    expect(screen.getByTestId("filter-no-matches")).toBeInTheDocument();
  });

  it("draws no divider under static choices with no list below them", () => {
    render(
      <FilterChoicesMenu
        {...props({ choices: [], staticChoices: [{ id: "none", label: "No category" }] })}
      />,
    );

    expect(screen.queryAllByRole("separator")).toHaveLength(0);
  });

  it("toggles a choice on and off", async () => {
    const onChange = vi.fn<(ticked: string[]) => void>();
    const { rerender } = render(<FilterChoicesMenu {...props({ onChange })} />);

    await userEvent.click(screen.getAllByRole("menuitemcheckbox")[0]);
    expect(onChange).toHaveBeenLastCalledWith(["a"]);

    rerender(<FilterChoicesMenu {...props({ onChange, ticked: ["a"] })} />);
    await userEvent.click(screen.getAllByRole("menuitemcheckbox")[0]);
    expect(onChange).toHaveBeenLastCalledWith([]);
  });

  it("includes from the row, clearing an exclusion", async () => {
    const onChange = vi.fn<(ticked: string[]) => void>();
    const onExcludedChange = vi.fn<(excluded: string[]) => void>();
    render(<FilterChoicesMenu {...props({ onChange, excluded: ["a"], onExcludedChange })} />);

    await userEvent.click(screen.getAllByRole("menuitemcheckbox")[0]);

    expect(onChange).toHaveBeenLastCalledWith(["a"]);
    expect(onExcludedChange).toHaveBeenLastCalledWith([]);
  });

  it("reports no exclusion change from including a row that wasn't excluded", async () => {
    const onExcludedChange = vi.fn<(excluded: string[]) => void>();
    render(<FilterChoicesMenu {...props({ excluded: [], onExcludedChange })} />);

    await userEvent.click(screen.getAllByRole("menuitemcheckbox")[0]);

    expect(onExcludedChange).not.toHaveBeenCalled();
  });

  it("reports no inclusion change from excluding a row that wasn't included", async () => {
    const onChange = vi.fn<(ticked: string[]) => void>();
    render(
      <FilterChoicesMenu
        {...props({
          onChange,
          excluded: [],
          onExcludedChange: vi.fn<(excluded: string[]) => void>(),
          excludeLabel: (choice) => `Exclude ${choice.label}`,
        })}
      />,
    );

    await userEvent.click(screen.getByRole("button", { name: "Exclude Armour" }));

    expect(onChange).not.toHaveBeenCalled();
  });

  it("offers a reset only when given one", async () => {
    const onReset = vi.fn<() => void>();
    const { rerender } = render(<FilterChoicesMenu {...props()} />);
    expect(screen.queryByTestId("filter-menu-reset")).not.toBeInTheDocument();

    rerender(<FilterChoicesMenu {...props({ reset: { label: "Reset", onReset } })} />);
    await userEvent.click(screen.getByTestId("filter-menu-reset"));

    expect(onReset).toHaveBeenCalledTimes(1);
  });

  it("gives each row its choice's test id", () => {
    render(
      <FilterChoicesMenu
        {...props({ choices: [{ id: "a", label: "Armour", testId: "row-a" }] })}
      />,
    );

    expect(screen.getByTestId("row-a")).toHaveAttribute("role", "menuitemcheckbox");
  });

  it("has no search box without a search", () => {
    render(<FilterChoicesMenu {...props()} />);

    expect(screen.queryByTestId("filter-search")).not.toBeInTheDocument();
  });
});

const nested: IFilterChoice[] = [
  {
    id: "a",
    label: "Armour",
    count: 3,
    children: [
      { id: "h", label: "Heavy", count: 2 },
      { id: "l", label: "Light", count: 1 },
    ],
  },
  { id: "c", label: "Bug fixes", count: 1 },
];

/** Opens the menu in a popover, so its submenus can open. */
const renderNested = async (change: Partial<IMenuProps> = {}) => {
  const menuProps = props({ choices: nested, ...change });
  render(
    <Popover>
      <PopoverButton>Open</PopoverButton>

      <PopoverPanel>{() => <FilterChoicesMenu {...menuProps} />}</PopoverPanel>
    </Popover>,
  );
  await userEvent.click(screen.getByRole("button", { name: "Open" }));
  return menuProps;
};

/** The rows of the menu with this name, by their text. */
const rowsOf = (menu: string) =>
  [...screen.getByRole("menu", { name: menu }).querySelectorAll('[role^="menuitem"]')].map(
    (row) => row.textContent,
  );

/** Opens the submenu of the row with this name. */
const openSubmenu = async (name: string) => {
  await userEvent.click(screen.getByRole("menuitem", { name }));
  return screen.findByRole("menu", { name });
};

describe("FilterChoicesMenu, nested", () => {
  it("opens a choice with choices under it as a submenu, with no count, the choice itself first", async () => {
    await renderNested();

    const parent = screen.getByRole("menuitem", { name: "Armour" });
    expect(parent).toHaveAttribute("aria-haspopup", "menu");
    expect(parent.textContent).not.toMatch(/\d/);

    await openSubmenu("Armour");

    expect(rowsOf("Armour")).toEqual(rowsLabelled(["Armour", "Heavy", "Light"]));
  });

  it("sets a submenu's own choice apart from those under it with a divider", async () => {
    await renderNested();

    const submenu = await openSubmenu("Armour");
    const [own, ...under] = submenu.querySelectorAll('[role^="menuitem"]');
    const divider = submenu.querySelector('[role="separator"]');

    expect(divider).not.toBeNull();
    expect(own.compareDocumentPosition(divider!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(
      under.every(
        (row) => divider!.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING,
      ),
    ).toBe(true);
  });

  it("ticks a choice in a submenu", async () => {
    const { onChange } = await renderNested();

    await openSubmenu("Armour");
    await userEvent.click(screen.getByRole("menuitemcheckbox", { name: /Heavy/ }));

    expect(onChange).toHaveBeenLastCalledWith(["h"]);
  });

  it("keeps a parent while something under it matches, showing only the matches", async () => {
    await renderNested({ search });

    await userEvent.type(screen.getByTestId("filter-search"), "hea");
    await openSubmenu("Armour");

    expect(rowsOf("Armour")).toEqual(rowsLabelled(["Heavy"]));
  });

  it("makes a parent that matches with nothing under it matching a plain row", async () => {
    await renderNested({ search });

    await userEvent.type(screen.getByTestId("filter-search"), "arm");

    expect(screen.queryByRole("menuitem", { name: "Armour" })).not.toBeInTheDocument();
    expect(rowNames()).toEqual(rowsLabelled(["Armour"]));
  });

  it("pins what was ticked when it opened at the top, from anywhere under it", async () => {
    await renderNested({ ticked: ["h"] });

    expect(rowsOf("Category")).toEqual(rowsLabelled(["Heavy", "Armour", "Bug fixes"]));
  });
});

import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React, { type ComponentProps } from "react";
import { describe, expect, it, vi } from "vitest";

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
  noMatchesLabel: "No matches",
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

const search = { label: "Filter categories", placeholder: "Type to filter…" };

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

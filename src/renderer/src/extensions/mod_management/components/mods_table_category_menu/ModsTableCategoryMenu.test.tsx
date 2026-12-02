import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React from "react";
import { Provider } from "react-redux";
import { describe, expect, it, vi } from "vitest";

import type { ICategoryDictionary } from "@/extensions/category_management/types/ICategoryDictionary";
import type { IModWithState } from "@/extensions/mod_management/types/IModProps";
import { NO_CATEGORY } from "@/extensions/mod_management/util/mods_table_filters/modsTableFilters";
import { makeModsTableStore } from "@/test-utils/modsTableStore";

import { ModsTableCategoryMenu } from "./ModsTableCategoryMenu";

const CATEGORIES: ICategoryDictionary = {
  "1": { name: "Characters", parentCategory: undefined, order: 0 },
  "2": { name: "New Characters", parentCategory: "1", order: 1 },
  "3": { name: "Unused", parentCategory: undefined, order: 2 },
};

const mod = (id: string, category?: string) =>
  ({
    id,
    state: "installed",
    attributes: category === undefined ? {} : { category },
  }) as IModWithState;

const MODS = {
  parent: mod("parent", "1"),
  child: mod("child", "2"),
  none: mod("none"),
  unknown: mod("unknown", "99"),
};

interface IRenderMenuOptions {
  /** The ids ticked. */
  category?: string[];
  /** The game's categories; `null` while not fetched. */
  categories?: ICategoryDictionary | null;
  /** Whether they're being fetched. */
  fetchingCategories?: boolean;
  /** The game's mods. */
  mods?: { [id: string]: IModWithState };
}

const renderMenu = ({
  category = [],
  categories = CATEGORIES,
  fetchingCategories = false,
  mods = MODS,
}: IRenderMenuOptions = {}) => {
  const onChange = vi.fn<(category: string[]) => void>();
  render(
    <Provider store={makeModsTableStore({ categories, fetchingCategories })}>
      <ModsTableCategoryMenu
        category={category}
        mods={mods}
        onChange={onChange}
        onSelect={vi.fn<() => void>()}
      />
    </Provider>,
  );

  return { onChange };
};

const ROW = "mods-table-category-";

/** The rows' category ids, in order. */
const rowIds = () =>
  screen
    .queryAllByRole("menuitemcheckbox")
    .map((row) => row.getAttribute("data-testid")?.slice(ROW.length));

describe("ModsTableCategoryMenu", () => {
  it("lists the categories the mods use, with No category first", () => {
    renderMenu();

    expect(rowIds()).toEqual([NO_CATEGORY, "1", "2"]);
  });

  it("counts the mods in each, unknown categories under No category", () => {
    renderMenu();

    expect(screen.getByTestId(`${ROW}${NO_CATEGORY}`).textContent).toMatch(/2$/);
    expect(screen.getByTestId(`${ROW}1`).textContent).toMatch(/1$/);
  });

  it("keeps a ticked category no mod uses, so it can be unticked", () => {
    renderMenu({ category: ["3"] });

    expect(rowIds()).toContain("3");
  });

  it("leaves No category out while no mod counts under it", () => {
    renderMenu({ mods: { parent: MODS.parent } });

    expect(rowIds()).not.toContain(NO_CATEGORY);
  });

  it("keeps No category while it's ticked", () => {
    renderMenu({ mods: { parent: MODS.parent }, category: [NO_CATEGORY] });

    expect(rowIds()).toContain(NO_CATEGORY);
  });

  it("shows loading while the game's categories are being fetched", () => {
    renderMenu({ categories: null, fetchingCategories: true });

    expect(screen.getByTestId("mods-table-category-menu")).toHaveAttribute("data-state", "loading");
    expect(rowIds()).toEqual([]);
  });

  it("says categories aren't available when none are saved or coming", () => {
    renderMenu({ categories: null });

    expect(screen.getByTestId("mods-table-category-menu")).toHaveAttribute(
      "data-state",
      "unavailable",
    );
    expect(rowIds()).toEqual([]);
  });

  it("ticks a category", async () => {
    const { onChange } = renderMenu();

    await userEvent.click(screen.getByTestId(`${ROW}1`));

    expect(onChange).toHaveBeenLastCalledWith(["1"]);
  });
});

import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React from "react";
import { Provider } from "react-redux";
import { describe, expect, it, vi } from "vitest";

import { loadCategories } from "@/extensions/category_management/actions/category";
import type { ICategoryDictionary } from "@/extensions/category_management/types/ICategoryDictionary";
import type { IModWithState } from "@/extensions/mod_management/types/IModProps";
import { NO_CATEGORY } from "@/extensions/mod_management/util/mods_table_filters/modsTableFilters";
import { MODS_TABLE_TEST_GAME, makeModsTableStore } from "@/test-utils/modsTableStore";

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
  const store = makeModsTableStore({ categories, fetchingCategories });
  const menu = (ticked: string[]) => (
    <Provider store={store}>
      <ModsTableCategoryMenu
        category={ticked}
        mods={mods}
        onChange={onChange}
        onSelect={vi.fn<() => void>()}
      />
    </Provider>
  );
  const { rerender } = render(menu(category));

  return { onChange, store, retick: (ticked: string[]) => rerender(menu(ticked)) };
};

const ROW = "mods-table-category-";

/** The id of the one row for ticked categories the game no longer has. */
const GONE_ROW = ":gone";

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

  it("keeps the rows ticked when it opened once they're unticked", () => {
    const { retick } = renderMenu({
      mods: { parent: MODS.parent },
      category: ["3", NO_CATEGORY, "12"],
    });

    retick([]);

    expect(rowIds()).toEqual([NO_CATEGORY, "3", GONE_ROW, "1"]);
  });

  it("keeps ticked categories the game no longer has as one row, which unticks them all", async () => {
    const { onChange } = renderMenu({ category: ["1", "12", "57"] });

    expect(rowIds().filter((id) => id === GONE_ROW)).toHaveLength(1);

    await userEvent.click(screen.getByTestId(`${ROW}${GONE_ROW}`));

    expect(onChange).toHaveBeenLastCalledWith(["1"]);
  });

  it("starts afresh once the categories arrive while it's open", () => {
    const { store } = renderMenu({ categories: null, fetchingCategories: true, category: ["12"] });

    act(() => {
      store.dispatch(loadCategories(MODS_TABLE_TEST_GAME, CATEGORIES));
    });

    expect(screen.getByTestId(`${ROW}${GONE_ROW}`)).not.toHaveAttribute("data-shows-box-on-hover");
  });

  it("says there are no categories in use when no mod has one", () => {
    renderMenu({ mods: {} });

    expect(rowIds()).toEqual([]);
    expect(screen.getByRole("status")).toBeInTheDocument();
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
    expect(screen.getByRole("status")).toBeInTheDocument();
  });

  it("says categories aren't available when none are saved or coming", () => {
    renderMenu({ categories: null });

    expect(screen.getByTestId("mods-table-category-menu")).toHaveAttribute(
      "data-state",
      "unavailable",
    );
    expect(rowIds()).toEqual([]);
    expect(screen.getByRole("status")).toBeInTheDocument();
  });

  it("ticks a category", async () => {
    const { onChange } = renderMenu();

    await userEvent.click(screen.getByTestId(`${ROW}1`));

    expect(onChange).toHaveBeenLastCalledWith(["1"]);
  });
});

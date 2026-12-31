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
import { Popover } from "@/ui/components/popover/Popover";
import { PopoverButton } from "@/ui/components/popover/PopoverButton";
import { PopoverPanel } from "@/ui/components/popover/PopoverPanel";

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

/** Opens the menu in a popover, so its submenus can open. */
const renderMenu = async ({
  category = [],
  categories = CATEGORIES,
  fetchingCategories = false,
  mods = MODS,
}: IRenderMenuOptions = {}) => {
  const onChange = vi.fn<(category: string[]) => void>();
  const store = makeModsTableStore({ categories, fetchingCategories });
  const menu = (ticked: string[]) => (
    <Provider store={store}>
      <Popover>
        <PopoverButton>Open</PopoverButton>

        <PopoverPanel>
          {() => (
            <ModsTableCategoryMenu
              category={ticked}
              mods={mods}
              onChange={onChange}
              onSelect={vi.fn<() => void>()}
            />
          )}
        </PopoverPanel>
      </Popover>
    </Provider>
  );
  const { rerender } = render(menu(category));
  await userEvent.click(screen.getByRole("button", { name: "Open" }));

  return { onChange, store, retick: (ticked: string[]) => rerender(menu(ticked)) };
};

const ROW = "mods-table-category-";

/** The id of the one row for ticked categories the game no longer has. */
const GONE_ROW = ":gone";

/** The rows' category ids, in order, a submenu's row's ending in "-menu". */
const rowIds = () =>
  [...document.querySelectorAll(`[role^="menuitem"][data-testid^="${ROW}"]`)].map((row) =>
    row.getAttribute("data-testid")?.slice(ROW.length),
  );

/** Opens the submenu of the row with this name. */
const openSubmenu = async (name: string) => {
  await userEvent.click(screen.getByRole("menuitem", { name }));
  return screen.findByRole("menu", { name });
};

describe("ModsTableCategoryMenu", () => {
  it("lists the categories the mods use as nested menus, with No category first", async () => {
    await renderMenu();

    expect(rowIds()).toEqual([NO_CATEGORY, "1-menu"]);

    await openSubmenu("Characters");

    expect(rowIds()).toEqual([NO_CATEGORY, "1-menu", "1", "2"]);
  });

  it("counts the mods in each, unknown categories under No category", async () => {
    await renderMenu();

    expect(screen.getByTestId(`${ROW}${NO_CATEGORY}`).textContent).toMatch(/2$/);

    await openSubmenu("Characters");

    expect(screen.getByTestId(`${ROW}1`).textContent).toMatch(/1$/);
    expect(screen.getByTestId(`${ROW}2`).textContent).toMatch(/1$/);
  });

  it("keeps a parent no mod is in, to reach those under it, counting none for itself", async () => {
    await renderMenu({ mods: { child: MODS.child } });

    await openSubmenu("Characters");

    expect(screen.getByTestId(`${ROW}1`).textContent).toMatch(/0$/);
  });

  it("puts the game's sole top level first, then what's under it in its place", async () => {
    await renderMenu({
      categories: {
        "1": { name: "Skyrim", parentCategory: undefined, order: 0 },
        "2": { name: "Armour", parentCategory: "1", order: 1 },
        "3": { name: "Heavy", parentCategory: "2", order: 2 },
        "4": { name: "Audio", parentCategory: "1", order: 3 },
      },
      mods: { armour: mod("armour", "2"), heavy: mod("heavy", "3") },
    });

    expect(rowIds()).toEqual(["1", "2-menu"]);
  });

  it("says there are no categories in use under the game's sole top level when no mod has one", async () => {
    await renderMenu({
      categories: {
        "1": { name: "Skyrim", parentCategory: undefined, order: 0 },
        "2": { name: "Armour", parentCategory: "1", order: 1 },
      },
      mods: {},
    });

    expect(rowIds()).toEqual([]);
    expect(screen.getByRole("status")).toBeInTheDocument();
  });

  it("keeps a category whose parent is gone as its own submenu beside the sole top level", async () => {
    await renderMenu({
      categories: {
        "1": { name: "Skyrim", parentCategory: undefined, order: 0 },
        "2": { name: "Armour", parentCategory: "1", order: 1 },
        "5": { name: "Weapons", parentCategory: "gone", order: 2 },
        "6": { name: "Swords", parentCategory: "5", order: 3 },
      },
      mods: { armour: mod("armour", "2"), swords: mod("swords", "6") },
    });

    expect(rowIds()).toEqual(["1", "2", "5-menu"]);
  });

  it("pins what was ticked when it opened by its own name, from inside the tree", async () => {
    await renderMenu({ category: ["2"] });

    expect(rowIds()).toEqual([NO_CATEGORY, "2", "1-menu"]);
    expect(screen.getByTestId(`${ROW}2`).textContent).toMatch(/^New Characters/);
  });

  it("keeps a ticked category no mod uses, so it can be unticked", async () => {
    await renderMenu({ category: ["3"] });

    expect(rowIds()).toContain("3");
  });

  it("keeps the rows ticked when it opened once they're unticked", async () => {
    const { retick } = await renderMenu({
      mods: { parent: MODS.parent },
      category: ["3", NO_CATEGORY, "12"],
    });

    retick([]);

    expect(rowIds()).toEqual([NO_CATEGORY, "3", GONE_ROW, "1"]);
  });

  it("keeps ticked categories the game no longer has as one row, which unticks them all", async () => {
    const { onChange } = await renderMenu({ category: ["1", "12", "57"] });

    expect(rowIds().filter((id) => id === GONE_ROW)).toHaveLength(1);

    await userEvent.click(screen.getByTestId(`${ROW}${GONE_ROW}`));

    expect(onChange).toHaveBeenLastCalledWith(["1"]);
  });

  it("starts afresh once the categories arrive while it's open", async () => {
    const { store } = await renderMenu({
      categories: null,
      fetchingCategories: true,
      category: ["12"],
    });

    act(() => {
      store.dispatch(loadCategories(MODS_TABLE_TEST_GAME, CATEGORIES));
    });

    expect(screen.getByTestId(`${ROW}${GONE_ROW}`)).not.toHaveAttribute("data-shows-box-on-hover");
  });

  it("says there are no categories in use when no mod has one", async () => {
    await renderMenu({ mods: {} });

    expect(rowIds()).toEqual([]);
    expect(screen.getByRole("status")).toBeInTheDocument();
  });

  it("leaves No category out while no mod counts under it", async () => {
    await renderMenu({ mods: { parent: MODS.parent } });

    expect(rowIds()).not.toContain(NO_CATEGORY);
  });

  it("keeps No category while it's ticked", async () => {
    await renderMenu({ mods: { parent: MODS.parent }, category: [NO_CATEGORY] });

    expect(rowIds()).toContain(NO_CATEGORY);
  });

  it("shows loading while the game's categories are being fetched", async () => {
    await renderMenu({ categories: null, fetchingCategories: true });

    expect(screen.getByTestId("mods-table-category-menu")).toHaveAttribute("data-state", "loading");
    expect(rowIds()).toEqual([]);
    expect(screen.getByRole("status")).toBeInTheDocument();
  });

  it("says categories aren't available when none are saved or coming", async () => {
    await renderMenu({ categories: null });

    expect(screen.getByTestId("mods-table-category-menu")).toHaveAttribute(
      "data-state",
      "unavailable",
    );
    expect(rowIds()).toEqual([]);
    expect(screen.getByRole("status")).toBeInTheDocument();
  });

  it("ticks a category", async () => {
    const { onChange } = await renderMenu();

    await openSubmenu("Characters");
    await userEvent.click(screen.getByTestId(`${ROW}1`));

    expect(onChange).toHaveBeenLastCalledWith(["1"]);
  });
});

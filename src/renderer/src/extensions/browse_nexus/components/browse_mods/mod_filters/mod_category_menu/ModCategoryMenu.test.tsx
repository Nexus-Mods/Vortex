import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React from "react";
import { describe, expect, it, vi } from "vitest";

import type { ModCategory } from "@/extensions/nexus_integration/queries/mod_categories/modCategories.query";
import { GONE_CHOICE } from "@/ui/components/filters/use_gone_choice/useGoneChoice.hook";
import { Popover } from "@/ui/components/popover/Popover";
import { PopoverButton } from "@/ui/components/popover/PopoverButton";
import { PopoverPanel } from "@/ui/components/popover/PopoverPanel";

import type { IModCategories } from "../../../../hooks/use_mod_search/useModSearch.hook";
import { MAX_CATEGORIES } from "../../../../util/mod_filters/category/category";
import { ModCategoryMenu } from "./ModCategoryMenu";

const sendNotification = vi.fn();

vi.mock("@/contexts", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useMainContext: () => ({ api: { sendNotification } }),
}));

const category = (id: string, name: string, parent_id: string | null = null): ModCategory => ({
  id,
  game_scoped_id: id,
  name,
  parent_id,
});

/** The game's categories, without asking for them, which the menu does. */
type ICategoriesShown = Omit<IModCategories, "load">;

const LOADED: ICategoriesShown = {
  status: "success",
  list: [
    category("1", "Armour"),
    category("2", "Heavy", "1"),
    category("3", "Light", "1"),
    category("4", "Weapons"),
  ],
};

interface IRenderMenuOptions {
  /** The game's categories, as they load. */
  categories?: ICategoriesShown;
  /** The names ticked. */
  names?: string[];
}

/** Opens the menu in a popover, so its submenus can open. */
const renderMenu = async ({ categories = LOADED, names = [] }: IRenderMenuOptions = {}) => {
  const onChange = vi.fn<(names: string[]) => void>();
  const load = vi.fn<() => void>();
  const menu = (shown: ICategoriesShown) => (
    <Popover>
      <PopoverButton>Open</PopoverButton>

      <PopoverPanel>
        {() => (
          <ModCategoryMenu
            categories={{ ...shown, load }}
            names={names}
            onChange={onChange}
            onSelect={vi.fn<() => void>()}
          />
        )}
      </PopoverPanel>
    </Popover>
  );

  const { rerender } = render(menu(categories));
  await userEvent.click(screen.getByRole("button", { name: "Open" }));

  return { onChange, load, showCategories: (shown: ICategoriesShown) => rerender(menu(shown)) };
};

const ROW = "browse-mods-category-";

/** The rows' category ids, in order, a submenu's row's ending in "-menu". */
const rowIds = () =>
  [...document.querySelectorAll(`[role^="menuitem"][data-testid^="${ROW}"]`)].map((row) =>
    row.getAttribute("data-testid")?.slice(ROW.length),
  );

/** Opens a category's submenu. */
const openSubmenu = async (id: string) => {
  await userEvent.click(screen.getByTestId(`${ROW}${id}-menu`));
};

describe("ModCategoryMenu", () => {
  it("asks for the categories as it opens", async () => {
    const { load } = await renderMenu({ categories: { status: "pending", list: [] } });

    expect(load).toHaveBeenCalled();
  });

  it("lists the game's categories, a parent opening its own and those under it", async () => {
    await renderMenu();

    expect(rowIds()).toEqual(["1-menu", "4"]);

    await openSubmenu("1");

    expect(rowIds()).toEqual(["1-menu", "4", "1", "2", "3"]);
  });

  it("leaves out the game's own top level where it's the only one, listing what's under it", async () => {
    await renderMenu({
      categories: {
        status: "success",
        list: [
          category("0", "Skyrim"),
          category("1", "Armour", "0"),
          category("2", "Weapons", "0"),
        ],
      },
    });

    expect(rowIds()).toEqual(["1", "2"]);
  });

  it("ticks a category by its name", async () => {
    const { onChange } = await renderMenu();

    await userEvent.click(screen.getByTestId(`${ROW}4`));

    expect(onChange).toHaveBeenCalledExactlyOnceWith(["Weapons"]);
  });

  it("shows everything under a ticked category ticked", async () => {
    await renderMenu({ names: ["Armour"] });

    await openSubmenu("1");

    expect(
      ["1", "2", "3"].map((id) =>
        screen.getAllByTestId(`${ROW}${id}`).at(-1)?.getAttribute("aria-checked"),
      ),
    ).toEqual(["true", "true", "true"]);
  });

  it("unticking one under a ticked category unticks that, ticking the rest under it", async () => {
    const { onChange } = await renderMenu({ names: ["Armour"] });

    await openSubmenu("1");
    const [heavy] = screen.getAllByTestId(`${ROW}2`).slice(-1);
    await userEvent.click(heavy);

    expect(onChange).toHaveBeenCalledExactlyOnceWith(["Light"]);
  });

  it.each(["pending", "error"] as const)("says so while the categories are %s", async (status) => {
    await renderMenu({ categories: { status, list: [] } });

    expect(screen.getByTestId("browse-mods-category-menu")).toHaveAttribute("data-state", status);
    expect(rowIds()).toEqual([]);
  });

  it("shows the categories loading, then failing, in their place", async () => {
    await renderMenu({ categories: { status: "pending", list: [] } });
    expect(screen.getByTestId("filter-load-status")).toHaveAttribute("data-status", "loading");

    cleanup();
    await renderMenu({ categories: { status: "error", list: [] } });
    expect(screen.getByTestId("filter-load-status")).toHaveAttribute("data-status", "error");
  });

  it("has one row for ticked categories the game no longer has, which unticks them all", async () => {
    const { onChange } = await renderMenu({ names: ["Weapons", "Old", "Older"] });

    expect(rowIds().filter((id) => id === GONE_CHOICE)).toHaveLength(1);

    const [row] = screen.getAllByTestId(`${ROW}${GONE_CHOICE}`).slice(-1);
    await userEvent.click(row);

    expect(onChange).toHaveBeenCalledExactlyOnceWith(["Weapons"]);
  });

  it("shows no count on the row for ticked categories the game no longer has", async () => {
    await renderMenu({ names: ["Old"] });

    const [row] = screen.getAllByTestId(`${ROW}${GONE_CHOICE}`).slice(-1);

    expect(row.querySelector(".nxm-dropdown-item-count")).toBeNull();
  });

  it("keeps the ticked categories the game no longer has when another's toggled", async () => {
    const { onChange } = await renderMenu({ names: ["Old"] });

    await userEvent.click(screen.getByTestId(`${ROW}4`));

    expect(onChange).toHaveBeenCalledExactlyOnceWith(["Weapons", "Old"]);
  });

  it("puts the ticked categories at the top once they come, not those under them", async () => {
    const { showCategories } = await renderMenu({
      categories: { status: "pending", list: [] },
      names: ["Armour"],
    });

    showCategories(LOADED);

    expect(rowIds()).toEqual(["1", "1-menu", "4"]);
  });

  it("keeps the search focused but read-only until the categories come", async () => {
    const { showCategories } = await renderMenu({ categories: { status: "pending", list: [] } });
    expect(screen.getByTestId("filter-search")).toHaveAttribute("readonly");
    expect(screen.getByTestId("filter-search")).toHaveFocus();

    showCategories(LOADED);
    expect(screen.getByTestId("filter-search")).not.toHaveAttribute("readonly");
  });

  describe("with as many ticked as a search takes", () => {
    const many = Array.from({ length: MAX_CATEGORIES + 1 }, (_, index) =>
      category(`${index + 1}`, `Category ${index + 1}`),
    );
    const names = many.slice(0, MAX_CATEGORIES).map(({ name }) => name);

    it("ticks no more, saying so in a toast", async () => {
      sendNotification.mockClear();
      const { onChange } = await renderMenu({
        categories: { status: "success", list: many },
        names,
      });

      await userEvent.click(screen.getByTestId(`${ROW}${MAX_CATEGORIES + 1}`));

      expect(onChange).not.toHaveBeenCalled();
      expect(sendNotification).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ type: "warning" }),
      );
    });

    it("leaves one under a ticked parent ticked where unticking it would go over", async () => {
      sendNotification.mockClear();
      const others = many.slice(0, MAX_CATEGORIES - 1);
      const list = [
        ...others,
        category("p", "Parent"),
        category("c1", "Child 1", "p"),
        category("c2", "Child 2", "p"),
        category("c3", "Child 3", "p"),
      ];
      const { onChange } = await renderMenu({
        categories: { status: "success", list },
        names: [...others.map(({ name }) => name), "Parent"],
      });

      await openSubmenu("p");
      await userEvent.click(screen.getAllByTestId(`${ROW}c1`).at(-1)!);

      expect(onChange).not.toHaveBeenCalled();
      expect(sendNotification).toHaveBeenCalledOnce();
    });

    it("still unticks one", async () => {
      const { onChange } = await renderMenu({
        categories: { status: "success", list: many },
        names,
      });

      await userEvent.click(screen.getAllByTestId(`${ROW}1`).at(-1)!);

      expect(onChange).toHaveBeenCalledExactlyOnceWith(names.slice(1));
    });
  });

  it("lists a category whose parent isn't there at the top level", async () => {
    await renderMenu({ categories: { status: "success", list: [category("2", "Heavy", "9")] } });

    expect(rowIds()).toEqual(["2"]);
  });

  it("lists categories whose parents loop without looping itself", async () => {
    await renderMenu({
      categories: {
        status: "success",
        list: [category("1", "Armour"), category("2", "Heavy", "3"), category("3", "Light", "2")],
      },
    });

    expect(rowIds()).toEqual(["1", "2-menu"]);
  });

  it("has no such row until the categories come", async () => {
    await renderMenu({ categories: { status: "pending", list: [] }, names: ["Old"] });

    expect(rowIds()).toEqual([]);
  });
});

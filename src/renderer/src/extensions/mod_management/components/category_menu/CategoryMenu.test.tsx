import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React from "react";
import { describe, expect, it, vi } from "vitest";

import type { ICategoryDictionary } from "@/extensions/category_management/types/ICategoryDictionary";
import { Popover } from "@/ui/components/popover/Popover";
import { PopoverButton } from "@/ui/components/popover/PopoverButton";
import { PopoverPanel } from "@/ui/components/popover/PopoverPanel";

import { CategoryMenu } from "./CategoryMenu";

// A game's categories as Nexus Mods gives them, the game at the top, with a user's own nested
// a level further, and one whose parent has since gone.
const CATEGORIES = {
  "1": { name: "Skyrim Special Edition", parentCategory: undefined, order: 0 },
  "3": { name: "Gameplay", parentCategory: "1", order: 2 },
  "2": { name: "Buildings", parentCategory: "1", order: 1 },
  "4": { name: "Combat", parentCategory: "3", order: 0 },
  "5": { name: "Orphan", parentCategory: "gone", order: 3 },
} as unknown as ICategoryDictionary;

const renderMenu = async (
  value: string | undefined,
  {
    onPick = vi.fn(),
    hideTopLevel,
    categories = CATEGORIES,
  }: { onPick?: () => void; hideTopLevel?: boolean; categories?: ICategoryDictionary } = {},
) => {
  const onSelect = vi.fn();
  render(
    <Popover>
      <PopoverButton>Open</PopoverButton>

      <PopoverPanel className="nxm-popover-panel-dropdown">
        {() => (
          <CategoryMenu
            categories={categories}
            hideTopLevel={hideTopLevel}
            value={value}
            onPick={onPick}
            onSelect={onSelect}
          />
        )}
      </PopoverPanel>
    </Popover>,
  );
  await userEvent.click(screen.getByRole("button", { name: "Open" }));
  return { onPick, onSelect };
};

/** The rows of the menu with this name, by their names. */
const rowsOf = (menu: string) =>
  [...screen.getByRole("menu", { name: menu }).querySelectorAll('[role^="menuitem"]')].map(
    (row) => row.textContent,
  );

/** Opens the submenu of the row with this name. */
const openSubmenu = async (name: string) => {
  await userEvent.click(screen.getByRole("menuitem", { name }));
  return screen.findByRole("menu", { name });
};

describe("CategoryMenu", () => {
  it("offers No category, then the top-level categories by their order", async () => {
    await renderMenu("");

    expect(rowsOf("modsTable::actions::assignCategory")).toEqual([
      "modsTable::categoryMenu::none",
      "Skyrim Special Edition",
      "Orphan",
    ]);
  });

  it("opens a category with children as a submenu, the category itself first", async () => {
    await renderMenu("");

    expect(screen.getByRole("menuitem", { name: "Skyrim Special Edition" })).toHaveAttribute(
      "aria-haspopup",
      "menu",
    );
    await openSubmenu("Skyrim Special Edition");

    expect(rowsOf("Skyrim Special Edition")).toEqual([
      "Skyrim Special Edition",
      "Buildings",
      "Gameplay",
    ]);
  });

  it("nests a user's own categories as deep as they go", async () => {
    await renderMenu("");

    await openSubmenu("Skyrim Special Edition");
    await openSubmenu("Gameplay");

    expect(rowsOf("Gameplay")).toEqual(["Gameplay", "Combat"]);
  });

  it("checks the category the mods have", async () => {
    await renderMenu("2");
    await openSubmenu("Skyrim Special Edition");

    expect(screen.getByRole("menuitemradio", { name: "Buildings" })).toBeChecked();
    expect(screen.getByRole("menuitemradio", { name: "Skyrim Special Edition" })).not.toBeChecked();
    expect(
      screen.getByRole("menuitemradio", { name: "modsTable::categoryMenu::none" }),
    ).not.toBeChecked();
  });

  it("checks No category for mods without one", async () => {
    await renderMenu("");

    expect(
      screen.getByRole("menuitemradio", { name: "modsTable::categoryMenu::none" }),
    ).toBeChecked();
  });

  it("checks nothing while the mods differ", async () => {
    await renderMenu(undefined);
    await openSubmenu("Skyrim Special Edition");

    expect(
      screen.getAllByRole("menuitemradio").filter((row) => row.ariaChecked === "true"),
    ).toEqual([]);
  });

  it("picks a category from a submenu, putting the whole menu away", async () => {
    const { onPick, onSelect } = await renderMenu("");
    await openSubmenu("Skyrim Special Edition");

    await userEvent.click(screen.getByRole("menuitemradio", { name: "Buildings" }));

    expect(onPick).toHaveBeenCalledWith("2");
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it("picks the parent of a submenu from its first row", async () => {
    const { onPick } = await renderMenu("");
    await openSubmenu("Skyrim Special Edition");

    await userEvent.click(screen.getByRole("menuitemradio", { name: "Skyrim Special Edition" }));

    expect(onPick).toHaveBeenCalledWith("1");
  });

  it("picks nothing on the category the mods already have", async () => {
    const { onPick, onSelect } = await renderMenu("2");
    await openSubmenu("Skyrim Special Edition");

    await userEvent.click(screen.getByRole("menuitemradio", { name: "Buildings" }));

    expect(onPick).not.toHaveBeenCalled();
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it("picks any category while the mods differ", async () => {
    const { onPick } = await renderMenu(undefined);

    await userEvent.click(
      screen.getByRole("menuitemradio", { name: "modsTable::categoryMenu::none" }),
    );

    expect(onPick).toHaveBeenCalledWith("");
  });

  it("shows a hidden top level's categories in its place, headed by itself", async () => {
    await renderMenu("", { hideTopLevel: true });

    expect(rowsOf("modsTable::actions::assignCategory")).toEqual([
      "modsTable::categoryMenu::none",
      "Skyrim Special Edition",
      "Buildings",
      "Gameplay",
      "Orphan",
    ]);
    expect(screen.getByRole("menuitemradio", { name: "Skyrim Special Edition" })).toBeEnabled();
    // Deeper levels still open as submenus.
    expect(await openSubmenu("Gameplay")).toBeInTheDocument();
    expect(rowsOf("Gameplay")).toEqual(["Gameplay", "Combat"]);
  });

  it("keeps a category whose parent is gone as its own submenu where the top level is hidden", async () => {
    await renderMenu("", {
      hideTopLevel: true,
      categories: {
        ...CATEGORIES,
        "6": { name: "Swords", parentCategory: "5", order: 4 },
      } as unknown as ICategoryDictionary,
    });

    expect(rowsOf("modsTable::actions::assignCategory")).toEqual([
      "modsTable::categoryMenu::none",
      "Skyrim Special Edition",
      "Buildings",
      "Gameplay",
      "Orphan",
    ]);
    expect(await openSubmenu("Orphan")).toBeInTheDocument();
    expect(rowsOf("Orphan")).toEqual(["Orphan", "Swords"]);
  });

  it("picks No category as no category", async () => {
    const { onPick } = await renderMenu("2");

    await userEvent.click(
      screen.getByRole("menuitemradio", { name: "modsTable::categoryMenu::none" }),
    );

    expect(onPick).toHaveBeenCalledWith("");
  });

  it("offers a category that is its own parent at the top level", async () => {
    await renderMenu("", {
      categories: {
        ...CATEGORIES,
        "6": { name: "Itself", parentCategory: "6", order: 4 },
      } as unknown as ICategoryDictionary,
    });

    expect(rowsOf("modsTable::actions::assignCategory")).toEqual([
      "modsTable::categoryMenu::none",
      "Skyrim Special Edition",
      "Orphan",
      "Itself",
    ]);
  });

  it("offers each of a loop of parents at the top level, and what's under them in place", async () => {
    await renderMenu("", {
      categories: {
        ...CATEGORIES,
        "6": { name: "Loop A", parentCategory: "7", order: 4 },
        "7": { name: "Loop B", parentCategory: "6", order: 5 },
        "8": { name: "Under A", parentCategory: "6", order: 6 },
      } as unknown as ICategoryDictionary,
    });

    expect(rowsOf("modsTable::actions::assignCategory")).toEqual([
      "modsTable::categoryMenu::none",
      "Skyrim Special Edition",
      "Orphan",
      "Loop A",
      "Loop B",
    ]);
    await openSubmenu("Loop A");
    expect(rowsOf("Loop A")).toEqual(["Loop A", "Under A"]);
  });
});

import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React from "react";
import { describe, expect, it, vi } from "vitest";

import type { ICategoryDictionary } from "@/extensions/category_management/types/ICategoryDictionary";

import type { ModProperty } from "../../hooks/use_mod_properties/useModProperties.hook";
import { ModPropertyCategory } from "./ModPropertyCategory";

const CATEGORIES = {
  "1": { name: "Kenshi", parentCategory: undefined, order: 0 },
  "2": { name: "Gameplay", parentCategory: "1", order: 1 },
  "3": { name: "Audio", parentCategory: "1", order: 2 },
} as unknown as ICategoryDictionary;

type CategoryProperty = Extract<ModProperty, { kind: "category" }>;

const category = (overrides: Partial<CategoryProperty> = {}): CategoryProperty => ({
  kind: "category",
  id: "category",
  label: "Category",
  value: "2",
  valueLabel: "Kenshi --> Gameplay",
  isVarious: false,
  categories: CATEGORIES,
  hideTopLevel: false,
  onChange: vi.fn(),
  ...overrides,
});

const trigger = () => screen.getByTestId("mod-property-category-menu");

/** Opens the menu, then the game's submenu. */
const openGame = async () => {
  await userEvent.click(trigger());
  await userEvent.click(await screen.findByRole("menuitem", { name: "Kenshi" }));
};

describe("ModPropertyCategory", () => {
  it("shows the mods' category by its path, under its label with its hint", () => {
    render(<ModPropertyCategory property={category({ hint: "For your mod list" })} />);

    expect(screen.getByText("Category")).toBeInTheDocument();
    expect(trigger()).toHaveTextContent("Kenshi --> Gameplay");
    expect(screen.getByText("For your mod list")).toBeInTheDocument();
  });

  it("says None for mods without a category", () => {
    render(<ModPropertyCategory property={category({ value: "", valueLabel: undefined })} />);

    expect(trigger()).toHaveTextContent("modsTable::properties::none");
  });

  it("says Various while the mods' categories differ", () => {
    render(<ModPropertyCategory property={category({ value: "", isVarious: true })} />);

    expect(trigger()).toHaveTextContent("modsTable::properties::various");
  });

  it("opens the categories as cascading menus, the mods' own checked", async () => {
    render(<ModPropertyCategory property={category()} />);

    expect(trigger()).toHaveAttribute("aria-haspopup", "menu");

    await openGame();

    expect(screen.getByRole("menuitemradio", { name: "Gameplay" })).toBeChecked();
    expect(screen.getByRole("menuitemradio", { name: "Audio" })).not.toBeChecked();
  });

  it("saves a pick and puts the menus away", async () => {
    const onChange = vi.fn();
    render(<ModPropertyCategory property={category({ onChange })} />);

    await openGame();
    await userEvent.click(screen.getByRole("menuitemradio", { name: "Audio" }));

    expect(onChange).toHaveBeenCalledWith("3");
    await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());
  });

  it("saves nothing on picking the category the mods already have", async () => {
    const onChange = vi.fn();
    render(<ModPropertyCategory property={category({ onChange })} />);

    await openGame();
    await userEvent.click(screen.getByRole("menuitemradio", { name: "Gameplay" }));

    expect(onChange).not.toHaveBeenCalled();
  });

  it("saves any pick while the mods differ, None among them", async () => {
    const onChange = vi.fn();
    render(<ModPropertyCategory property={category({ value: "", isVarious: true, onChange })} />);

    await userEvent.click(trigger());
    await userEvent.click(
      await screen.findByRole("menuitemradio", { name: "modsTable::categoryMenu::none" }),
    );

    expect(onChange).toHaveBeenCalledWith("");
  });

  it("lists a hidden top level's categories in its place", async () => {
    render(<ModPropertyCategory property={category({ hideTopLevel: true })} />);

    await userEvent.click(trigger());

    expect(await screen.findByRole("menuitemradio", { name: "Gameplay" })).toBeChecked();
    expect(screen.queryByRole("menuitem", { name: "Kenshi" })).toBeNull();
  });

  it("has its action beside it, named for what it does", async () => {
    const onClick = vi.fn();
    render(
      <ModPropertyCategory
        property={category({ action: { icon: "sell", label: "Manage", onClick } })}
      />,
    );

    const action = screen.getByTestId("mod-property-category-action");
    expect(action).toHaveAccessibleName("Manage");
    await userEvent.click(action);

    expect(onClick).toHaveBeenCalledTimes(1);
  });

  // As Headless UI's Listbox is: by the label, then the button's own text. jsdom doesn't follow
  // a reference back to the button itself, so the references are checked rather than the name.
  it("is named by its label and what it says, as the panel's other dropdowns are", () => {
    render(<ModPropertyCategory property={category()} />);

    const label = screen.getByText("Category").closest("label")!;
    expect(trigger().getAttribute("aria-labelledby")?.split(" ")).toEqual([label.id, trigger().id]);
  });

  // The panel is against the window's right edge: submenus opening right would run out of room.
  it("opens every submenu to the left", async () => {
    render(<ModPropertyCategory property={category()} />);

    await openGame();

    expect(screen.getByRole("menu", { name: "Kenshi" }).closest("[data-anchor]")).toHaveAttribute(
      "data-anchor",
      "left start",
    );
  });
});

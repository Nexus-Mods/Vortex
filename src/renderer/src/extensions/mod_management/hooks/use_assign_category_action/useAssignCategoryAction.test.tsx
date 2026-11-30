import { render, renderHook, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React, { type ReactNode } from "react";
import { Provider } from "react-redux";
import { describe, expect, it, vi } from "vitest";

import type { ICategoryDictionary } from "@/extensions/category_management/types/ICategoryDictionary";
import { MODS_TABLE_TEST_GAME, makeModsTableStore } from "@/test-utils/modsTableStore";
import type { IToolbarAction } from "@/ui/components/toolbar/ToolbarGroup";

import type { IModWithState } from "../../types/IModProps";
import {
  ASSIGN_CATEGORY,
  DETAILS_SECTION,
  useAssignCategoryAction,
} from "./useAssignCategoryAction.hook";

const CATEGORIES = {
  "1": { name: "Gameplay", parentCategory: undefined, order: 0 },
  "2": { name: "Audio", parentCategory: undefined, order: 1 },
} as unknown as ICategoryDictionary;

const installed = (id: string, category?: string) =>
  ({ id, state: "installed", attributes: { category } }) as unknown as IModWithState;

const MODS = { a: installed("a", "1"), b: installed("b", "1"), c: installed("c", "2") };

const renderAction = (categories: ICategoryDictionary = CATEGORIES) => {
  const store = makeModsTableStore({ mods: MODS, categories });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <Provider store={store}>{children}</Provider>
  );
  const { result } = renderHook(() => useAssignCategoryAction(), { wrapper });
  return { assignCategory: result.current, store };
};

/** Draws the action's panel, as a menu row or the bar's button would open it. */
const openPanel = (action: IToolbarAction | undefined, dismiss = vi.fn()) => {
  render(<>{action?.panel?.({ close: vi.fn(), dismiss })}</>);
  return { dismiss };
};

describe("useAssignCategoryAction", () => {
  it("offers nothing while the game has no categories", () => {
    const { assignCategory } = renderAction({});

    expect(assignCategory([MODS.a], { pinnable: false })).toBeUndefined();
  });

  it("opens the categories as a submenu, in the details section", () => {
    const { assignCategory } = renderAction();

    expect(assignCategory([MODS.a], { pinnable: false })).toMatchObject({
      label: "modsTable::actions::assignCategory",
      icon: "sell",
      section: DETAILS_SECTION,
      panelRole: "menu",
    });
  });

  it("can be pinned to the selection bar, unpinned until the user pins it", () => {
    const { assignCategory } = renderAction();

    expect(assignCategory([MODS.a], { pinnable: true })).toMatchObject({
      id: ASSIGN_CATEGORY,
      pinned: false,
    });
    expect(assignCategory([MODS.a], { pinnable: false })?.id).toBeUndefined();
  });

  it("checks the category the mods share", () => {
    const { assignCategory } = renderAction();

    openPanel(assignCategory([MODS.a, MODS.b], { pinnable: false }));

    expect(screen.getByRole("menuitemradio", { name: "Gameplay" })).toBeChecked();
  });

  it("checks nothing while the mods' categories differ", () => {
    const { assignCategory } = renderAction();

    openPanel(assignCategory([MODS.a, MODS.c], { pinnable: false }));

    expect(screen.getAllByRole("menuitemradio").some((row) => row.ariaChecked === "true")).toBe(
      false,
    );
  });

  it("saves the pick to every mod and puts the menus away", async () => {
    const { assignCategory, store } = renderAction();

    const { dismiss } = openPanel(assignCategory([MODS.a, MODS.c], { pinnable: false }));
    await userEvent.click(screen.getByRole("menuitemradio", { name: "Audio" }));

    const mods = store.getState().persistent.mods[MODS_TABLE_TEST_GAME];
    expect([mods.a.attributes?.category, mods.c.attributes?.category]).toEqual(["2", "2"]);
    expect(dismiss).toHaveBeenCalledTimes(1);
  });
});

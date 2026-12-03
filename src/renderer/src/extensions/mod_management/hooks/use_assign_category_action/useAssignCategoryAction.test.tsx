import { render, renderHook, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React, { type ReactNode } from "react";
import { Provider } from "react-redux";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { emit } = vi.hoisted(() => ({ emit: vi.fn() }));

vi.mock("@/contexts", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useMainContext: () => ({ api: { events: { emit } } }),
}));

import { setActionPinned } from "@/actions/toolbars";
import type { ICategoryDictionary } from "@/extensions/category_management/types/ICategoryDictionary";
import { MODS_TABLE_TEST_GAME, makeModsTableStore } from "@/test-utils/modsTableStore";
import type { IToolbarAction } from "@/ui/components/toolbar/ToolbarGroup";

import type { IModWithState } from "../../types/IModProps";
import {
  DETAILS_SECTION,
  MOD_ROW_PINNING_ID,
  MOD_SELECTION_PINNING_ID,
} from "../use_mod_actions/useModActions.hook";
import { ASSIGN_CATEGORY, useAssignCategoryAction } from "./useAssignCategoryAction.hook";

const CATEGORIES = {
  "1": { name: "Gameplay", parentCategory: undefined, order: 0 },
  "2": { name: "Audio", parentCategory: undefined, order: 1 },
} as unknown as ICategoryDictionary;

const installed = (id: string, category?: string) =>
  ({ id, state: "installed", attributes: { category } }) as unknown as IModWithState;

const MODS = { a: installed("a", "1"), b: installed("b", "1"), c: installed("c", "2") };

/** Where the user pinned Assign category: the selected mods' bar, or the rows. */
type PinnedTo = "bar" | "rows";

const renderAction = (categories: ICategoryDictionary = CATEGORIES, pinnedTo?: PinnedTo) => {
  const store = makeModsTableStore({ mods: MODS, categories });
  if (pinnedTo !== undefined) {
    store.dispatch(
      setActionPinned({
        toolbarId: pinnedTo === "bar" ? MOD_SELECTION_PINNING_ID : MOD_ROW_PINNING_ID,
        actionId: ASSIGN_CATEGORY,
        pinned: true,
      }),
    );
  }
  // Watched before the hook takes hold of it.
  const dispatch = vi.spyOn(store, "dispatch");
  const wrapper = ({ children }: { children: ReactNode }) => (
    <Provider store={store}>{children}</Provider>
  );
  const { result } = renderHook(() => useAssignCategoryAction(), { wrapper });
  return { assignCategory: result.current, store, dispatch };
};

/** Draws the action's panel, as a menu row or the bar's button would open it. */
const openPanel = (action: IToolbarAction | undefined, dismiss = vi.fn()) => {
  render(<>{action?.panel?.({ close: vi.fn(), dismiss })}</>);
  return { dismiss };
};

describe("useAssignCategoryAction", () => {
  beforeEach(() => {
    emit.mockReset();
  });

  it("offers nothing while the game has no categories", () => {
    const { assignCategory } = renderAction({});

    expect(assignCategory([MODS.a], "row")).toBeUndefined();
    expect(assignCategory([MODS.a, MODS.b], "selection")).toBeUndefined();
  });

  it("stays on the bar, greyed out, where the user pinned it and the game has no categories", () => {
    const { assignCategory } = renderAction({}, "bar");

    expect(assignCategory([MODS.a, MODS.b], "selection")).toMatchObject({
      id: ASSIGN_CATEGORY,
      disabled: true,
    });
    expect(assignCategory([MODS.a], "row")).toBeUndefined();
  });

  it("stays on the rows, greyed out, where the user pinned it and the game has no categories", () => {
    const { assignCategory } = renderAction({}, "rows");

    expect(assignCategory([MODS.a], "row")).toMatchObject({
      id: ASSIGN_CATEGORY,
      disabled: true,
    });
    expect(assignCategory([MODS.a, MODS.b], "selection")).toBeUndefined();
  });

  it("opens the categories as a submenu, in the details section", () => {
    const { assignCategory } = renderAction();

    expect(assignCategory([MODS.a], "row")).toMatchObject({
      label: "modsTable::actions::assignCategory",
      icon: "label",
      section: DETAILS_SECTION,
      disabled: false,
      panelRole: "menu",
    });
  });

  it("can be pinned to the selection bar and the rows, unpinned until the user pins it", () => {
    const { assignCategory } = renderAction();

    expect(assignCategory([MODS.a], "selection")).toMatchObject({
      id: ASSIGN_CATEGORY,
      pinned: false,
    });
    expect(assignCategory([MODS.a], "row")).toMatchObject({
      id: ASSIGN_CATEGORY,
      pinned: false,
    });
  });

  it("checks the category the mods share", () => {
    const { assignCategory } = renderAction();

    openPanel(assignCategory([MODS.a, MODS.b], "selection"));

    expect(screen.getByRole("menuitemradio", { name: "Gameplay" })).toBeChecked();
  });

  it("keeps a top level's children in its submenu once there are top levels of the user's own", () => {
    const { assignCategory } = renderAction({
      "1": { name: "Gameplay", parentCategory: undefined, order: 0 },
      "2": { name: "Heavy", parentCategory: "1", order: 1 },
      "3": { name: "Mine", parentCategory: undefined, order: 2 },
    } as unknown as ICategoryDictionary);

    openPanel(assignCategory([MODS.a], "selection"));

    expect(screen.queryByRole("menuitemradio", { name: "Heavy" })).toBeNull();
  });

  it("lists the categories below their top level while it's the only one, as the Properties panel does", () => {
    const { assignCategory } = renderAction({
      "1": { name: "Gameplay", parentCategory: undefined, order: 0 },
      "2": { name: "Heavy", parentCategory: "1", order: 1 },
    } as unknown as ICategoryDictionary);

    openPanel(assignCategory([MODS.a], "selection"));

    expect(screen.getByRole("menuitemradio", { name: "Heavy" })).toBeInTheDocument();
  });

  it("checks nothing while the mods' categories differ", () => {
    const { assignCategory } = renderAction();

    openPanel(assignCategory([MODS.a, MODS.c], "selection"));

    expect(screen.getAllByRole("menuitemradio").some((row) => row.ariaChecked === "true")).toBe(
      false,
    );
  });

  it("saves the pick to every mod and puts the menus away", async () => {
    const { assignCategory, store } = renderAction();

    const { dismiss } = openPanel(assignCategory([MODS.a, MODS.c], "selection"));
    await userEvent.click(screen.getByRole("menuitemradio", { name: "Audio" }));

    const mods = store.getState().persistent.mods[MODS_TABLE_TEST_GAME];
    expect([mods.a.attributes?.category, mods.c.attributes?.category]).toEqual(["2", "2"]);
    expect(dismiss).toHaveBeenCalledTimes(1);
  });

  it("reports the pick, from where and for how many mods", async () => {
    const { assignCategory } = renderAction();

    openPanel(assignCategory([MODS.a, MODS.c], "selection"));
    await userEvent.click(screen.getByRole("menuitemradio", { name: "Audio" }));

    expect(emit).toHaveBeenCalledExactlyOnceWith("analytics-track-mixpanel-event", {
      eventName: "app_mods_table_category_assigned",
      properties: { via: "selection", mod_count: 2 },
    });
  });

  it("saves and reports nothing on picking the category the mods already have", async () => {
    const { assignCategory, dispatch } = renderAction();

    openPanel(assignCategory([MODS.a], "row"));
    await userEvent.click(screen.getByRole("menuitemradio", { name: "Gameplay" }));

    expect(dispatch).not.toHaveBeenCalled();
    expect(emit).not.toHaveBeenCalled();
  });
});

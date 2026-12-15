import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React from "react";
import { Provider } from "react-redux";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/contexts", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useMainContext: () => ({ api: { events: { emit: vi.fn() } } }),
}));

import type { ICategoryDictionary } from "@/extensions/category_management/types/ICategoryDictionary";
import { makeModsTableStore } from "@/test-utils/modsTableStore";

import type { IModWithState } from "../../types/IModProps";
import {
  changedFilterKeys,
  type IModsTableFilters,
  NO_MODS_TABLE_FILTERS,
} from "../../util/mods_table_filters/modsTableFilters";
import { NEW_VIEW_DEFAULTS, type IModsTableView } from "../../util/mods_table_views/modsTableViews";
import { ModsTableToolbar } from "./ModsTableToolbar";

const BUILT_IN: IModsTableView = {
  id: "all",
  label: "modsTable::views::all",
  defaults: NEW_VIEW_DEFAULTS,
};
const MINE: IModsTableView = {
  id: "custom-1",
  label: "Mine",
  defaults: NEW_VIEW_DEFAULTS,
  isCustom: true,
};

interface IToolbarStoreOptions {
  /** The game's categories in the store; `null` while not fetched. */
  categories?: ICategoryDictionary | null;
  /** The game's mods, its collections among them. */
  mods?: { [id: string]: IModWithState };
}

const renderToolbar = (
  selectedView: string,
  isEdited: boolean,
  overrides: Partial<IModsTableFilters> = {},
  {
    categories = { "1": { name: "Characters", parentCategory: undefined, order: 0 } },
    mods = {},
  }: IToolbarStoreOptions = {},
) => {
  const filters = { ...NO_MODS_TABLE_FILTERS, ...overrides };
  const onAddView = vi.fn<(name: string, source: string) => void>();
  const onResetFilters = vi.fn();
  const onUpdateView = vi.fn();
  const onFiltersChange = vi.fn();
  const { unmount } = render(
    <Provider store={makeModsTableStore({ categories })}>
      <ModsTableToolbar
        changedFilters={isEdited ? changedFilterKeys(filters, NO_MODS_TABLE_FILTERS) : []}
        memberships={{}}
        mods={mods}
        displayOptions={{
          id: "view-options",
          label: "View options",
          icon: "tune",
          onClick: vi.fn(),
        }}
        filters={filters}
        isEdited={isEdited}
        propertiesOpen={false}
        search=""
        selectedView={selectedView}
        views={[BUILT_IN, MINE]}
        onAddView={onAddView}
        onFiltersChange={onFiltersChange}
        onRemoveView={vi.fn()}
        onRenameView={vi.fn()}
        onResetFilters={onResetFilters}
        onSearchChange={vi.fn()}
        onSelectView={vi.fn()}
        onToggleProperties={vi.fn()}
        onUpdateView={onUpdateView}
      />
    </Provider>,
  );
  return { onAddView, onFiltersChange, onResetFilters, onUpdateView, unmount };
};

/** Names a new view in the open naming modal and submits it. */
const nameView = async (name: string) => {
  const dialog = await screen.findByRole("dialog");
  await userEvent.type(within(dialog).getByRole("textbox"), `${name}{Enter}`);
};

describe("ModsTableToolbar", () => {
  it.each<[string, string, boolean, boolean]>([
    ["an unedited built-in view", "all", false, false],
    ["an edited built-in view", "all", true, true],
    ["an unedited view of the user's own", "custom-1", false, false],
    ["an edited view of the user's own", "custom-1", true, true],
  ])("shows the edited bar for %s only while it's edited", (_, view, edited, shown) => {
    renderToolbar(view, edited);

    expect(!!screen.queryByTestId("edited-view-save")).toBe(shown);
  });

  it("resets from the bar", async () => {
    const { onResetFilters } = renderToolbar("all", true);

    await userEvent.click(screen.getByTestId("edited-view-reset"));

    expect(onResetFilters).toHaveBeenCalledWith("edited_strip", undefined);
  });

  it("saves from the bar, saying so", async () => {
    const { onAddView } = renderToolbar("all", true);

    await userEvent.click(screen.getByTestId("edited-view-save"));
    await nameView("Mine too");

    expect(onAddView).toHaveBeenCalledWith("Mine too", "edited_strip");
  });

  it("clears a view of the user's own's changes from the bar", async () => {
    const { onResetFilters, onUpdateView } = renderToolbar("custom-1", true);

    await userEvent.click(screen.getByTestId("edited-view-reset"));

    expect(onResetFilters).toHaveBeenCalledWith("edited_strip", undefined);
    expect(onUpdateView).not.toHaveBeenCalled();
  });

  it("updates a view of the user's own from the bar, without naming a new one", async () => {
    const { onAddView, onUpdateView } = renderToolbar("custom-1", true);

    await userEvent.click(screen.getByTestId("edited-view-save"));

    expect(onUpdateView).toHaveBeenCalledExactlyOnceWith("edited_strip");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(onAddView).not.toHaveBeenCalled();
  });

  it("saves from the picker's add as from the bar, saying so", async () => {
    const { onAddView } = renderToolbar("all", true);

    await userEvent.click(screen.getByTestId("view-picker-add"));
    await nameView("Mine too");

    expect(onAddView).toHaveBeenCalledWith("Mine too", "picker");
  });

  describe("status filter", () => {
    it("shows no chip while nothing is ticked", () => {
      renderToolbar("all", false);

      expect(screen.queryByTestId("filter-chip-status")).toBeNull();
    });

    it("clears status from the chip's ×, as a change of filter", async () => {
      const { onFiltersChange, onResetFilters } = renderToolbar("all", true, {
        status: ["enabled"],
      });

      await userEvent.click(screen.getByTestId("filter-chip-status-remove"));

      expect(onFiltersChange).toHaveBeenCalledWith({ status: [] });
      expect(onResetFilters).not.toHaveBeenCalled();
    });

    it("opens the chip's choices without a reset, as Browse's chips do", async () => {
      renderToolbar("all", true, { status: ["enabled"] });

      await userEvent.click(screen.getByTestId("filter-chip-status"));

      expect(await screen.findAllByRole("menuitemcheckbox")).toHaveLength(3);
      expect(screen.queryByTestId("filter-menu-reset")).toBeNull();
    });

    it("offers the menu's reset on an edited built-in view", async () => {
      renderToolbar("all", true, { status: ["enabled"] });

      await userEvent.click(screen.getByTestId("mods-table-filter"));

      expect(await screen.findByTestId("filter-menu-reset")).toBeInTheDocument();
    });

    it("shows the chip on the user's own view, without the bar or the menu's reset", async () => {
      renderToolbar("custom-1", false, { status: ["enabled"] });

      expect(screen.getByTestId("filter-chip-status")).toBeInTheDocument();
      expect(screen.queryByTestId("edited-view-reset")).toBeNull();

      await userEvent.click(screen.getByTestId("mods-table-filter"));

      expect(await screen.findByRole("menu")).toBeInTheDocument();
      expect(screen.queryByTestId("filter-menu-reset")).toBeNull();
    });
  });

  describe("update filter", () => {
    afterEach(() => {
      vi.restoreAllMocks();
    });

    it("shows no chip while every update status shows", () => {
      renderToolbar("all", false);

      expect(screen.queryByTestId("filter-chip-update")).toBeNull();
    });

    it("clears the update status from the chip's ×, as a change of filter", async () => {
      const { onFiltersChange, onResetFilters } = renderToolbar("all", true, {
        update: "available",
      });

      await userEvent.click(screen.getByTestId("filter-chip-update-remove"));

      expect(onFiltersChange).toHaveBeenCalledWith({ update: "all" });
      expect(onResetFilters).not.toHaveBeenCalled();
    });

    it("opens the chip's choices without a reset", async () => {
      renderToolbar("all", true, { update: "current" });

      await userEvent.click(screen.getByTestId("filter-chip-update"));

      expect(await screen.findAllByRole("menuitemradio")).toHaveLength(3);
      expect(screen.queryByTestId("filter-menu-reset")).toBeNull();
    });

    it("shows both chips while both filters narrow the mods", () => {
      renderToolbar("all", true, { status: ["enabled"], update: "available" });

      expect(screen.getByTestId("filter-chip-status")).toBeInTheDocument();
      expect(screen.getByTestId("filter-chip-update")).toBeInTheDocument();
    });

    it("clears both filters together from the +N more chip's ×", async () => {
      // jsdom has no layout: every chip is 100 wide, in a row too narrow for one.
      vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(100);
      vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(150);
      const { onFiltersChange } = renderToolbar("all", true, {
        status: ["enabled"],
        update: "available",
      });

      await userEvent.click(screen.getByTestId("filter-chip-more-remove"));

      expect(onFiltersChange).toHaveBeenCalledExactlyOnceWith({ status: [], update: "all" });
    });

    it("picks an update status from the Filter menu, which offers no reset while unchanged", async () => {
      const { onFiltersChange } = renderToolbar("all", false);

      await userEvent.click(screen.getByTestId("mods-table-filter"));
      await userEvent.click(await screen.findByTestId("mods-table-filter-update"));
      const choices = await screen.findAllByRole("menuitemradio");

      expect(screen.queryByTestId("filter-menu-reset")).toBeNull();

      await userEvent.click(choices[2]);

      expect(onFiltersChange).toHaveBeenCalledWith({ update: "current" });
    });

    it("resets a changed update status from the Filter menu", async () => {
      const { onResetFilters } = renderToolbar("all", true, { update: "available" });

      await userEvent.click(screen.getByTestId("mods-table-filter"));
      await userEvent.click(await screen.findByTestId("mods-table-filter-update"));
      const resets = await screen.findAllByTestId("filter-menu-reset");
      await userEvent.click(resets[resets.length - 1]);

      expect(onResetFilters).toHaveBeenCalledWith("filter_menu", ["update"]);
    });

    it("words the Filter menu's resets apart on a view of the user's own", async () => {
      /** The Filter menu's resets' text, with Update status opened, on the given view. */
      const resetTexts = async (view: string) => {
        const { unmount } = renderToolbar(view, true, { update: "available" });
        await userEvent.click(screen.getByTestId("mods-table-filter"));
        await userEvent.click(await screen.findByTestId("mods-table-filter-update"));
        const texts = (await screen.findAllByTestId("filter-menu-reset")).map(
          (reset) => reset.textContent,
        );
        unmount();
        return texts;
      };

      const builtIn = await resetTexts("all");
      const own = await resetTexts("custom-1");

      expect(own).toHaveLength(builtIn.length);
      own.forEach((text, index) => expect(text).not.toBe(builtIn[index]));
    });
  });

  describe("category filter", () => {
    afterEach(() => {
      vi.restoreAllMocks();
    });

    it("offers Category in the Filter menu", async () => {
      renderToolbar("all", false);

      await userEvent.click(screen.getByTestId("mods-table-filter"));

      expect(await screen.findByTestId("mods-table-filter-category")).toBeInTheDocument();
    });

    it("shows a Category chip while any category is ticked", () => {
      renderToolbar("all", true, { category: ["1"] });

      expect(screen.getByTestId("filter-chip-category")).toBeInTheDocument();
    });

    it("names one ticked category by its own name, not its path", () => {
      renderToolbar(
        "all",
        true,
        { category: ["2"] },
        {
          categories: {
            "1": { name: "Armour", parentCategory: undefined, order: 0 },
            "2": { name: "Heavy", parentCategory: "1", order: 1 },
            "3": { name: "Audio", parentCategory: undefined, order: 2 },
          },
        },
      );

      const chip = screen.getByTestId("filter-chip-category").textContent;
      expect(chip).toContain("Heavy");
      expect(chip).not.toContain("Armour");
    });

    it("doesn't name a ticked category the game no longer has by its id", () => {
      renderToolbar("all", true, { category: ["57"] });

      expect(screen.getByTestId("filter-chip-category").textContent).not.toContain("57");
    });

    it("doesn't call a ticked category unknown before the game's categories are known", () => {
      const chipText = (categories: ICategoryDictionary | null, category: string[]) => {
        const { unmount } = renderToolbar("all", true, { category }, { categories });
        const text = screen.getByTestId("filter-chip-category").textContent;
        unmount();
        return text;
      };

      expect(chipText(null, ["1"])).not.toEqual(chipText({}, ["57"]));
    });

    it("shows no Category chip while none is ticked", () => {
      renderToolbar("all", false);

      expect(screen.queryByTestId("filter-chip-category")).toBeNull();
    });

    it("clears the categories from the chip's ×, as a change of filter", async () => {
      const { onFiltersChange } = renderToolbar("all", true, { category: ["1"] });

      await userEvent.click(screen.getByTestId("filter-chip-category-remove"));

      expect(onFiltersChange).toHaveBeenCalledWith({ category: [] });
    });

    it("clears the categories with the other chips from the +N more chip's ×", async () => {
      vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(100);
      vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(150);
      const { onFiltersChange } = renderToolbar("all", true, {
        status: ["enabled"],
        category: ["1"],
      });

      await userEvent.click(screen.getByTestId("filter-chip-more-remove"));

      expect(onFiltersChange).toHaveBeenCalledExactlyOnceWith({ status: [], category: [] });
    });
  });

  describe("collection filter", () => {
    const GATE = {
      id: "gate",
      type: "collection",
      state: "installed",
      attributes: { name: "Gate to Sovngarde" },
    } as IModWithState;

    afterEach(() => {
      vi.restoreAllMocks();
    });

    it("offers Collection in the Filter menu while the game has a collection", async () => {
      renderToolbar("all", false, {}, { mods: { gate: GATE } });

      await userEvent.click(screen.getByTestId("mods-table-filter"));

      expect(await screen.findByTestId("mods-table-filter-collection")).toBeInTheDocument();
    });

    it("leaves Collection out of the Filter menu while the game has none", async () => {
      renderToolbar("all", false);

      await userEvent.click(screen.getByTestId("mods-table-filter"));

      expect(await screen.findByTestId("mods-table-filter-category")).toBeInTheDocument();
      expect(screen.queryByTestId("mods-table-filter-collection")).toBeNull();
    });

    it("names one ticked collection by its name", () => {
      renderToolbar("all", true, { collection: ["gate"] }, { mods: { gate: GATE } });

      expect(screen.getByTestId("filter-chip-collection").textContent).toContain(
        "Gate to Sovngarde",
      );
    });

    it("doesn't name a ticked collection that's no longer there by its id", () => {
      renderToolbar("all", true, { collection: ["removed"] });

      expect(screen.getByTestId("filter-chip-collection").textContent).not.toContain("removed");
    });

    it("shows no Collection chip while none is ticked", () => {
      renderToolbar("all", false);

      expect(screen.queryByTestId("filter-chip-collection")).toBeNull();
    });

    it("clears the collections from the chip's ×, as a change of filter", async () => {
      const { onFiltersChange } = renderToolbar("all", true, { collection: ["gate"] });

      await userEvent.click(screen.getByTestId("filter-chip-collection-remove"));

      expect(onFiltersChange).toHaveBeenCalledWith({ collection: [] });
    });

    it("clears the collections with the other chips from the +N more chip's ×", async () => {
      vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(100);
      vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(150);
      const { onFiltersChange } = renderToolbar("all", true, {
        status: ["enabled"],
        collection: ["gate"],
      });

      await userEvent.click(screen.getByTestId("filter-chip-more-remove"));

      expect(onFiltersChange).toHaveBeenCalledExactlyOnceWith({ status: [], collection: [] });
    });
  });
});

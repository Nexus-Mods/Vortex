import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { FilterChips, type IFilterChipsItem } from "./FilterChips";

const chip = (id: string, onRemove = vi.fn<() => void>()): IFilterChipsItem => ({
  id,
  name: id,
  icon: "sell",
  label: `${id} on`,
  removeLabel: `Clear ${id}`,
  panel: () => <div data-testid={`${id}-choices`} />,
  onRemove,
});

const renderChips = (chips: IFilterChipsItem[]) =>
  render(
    <FilterChips
      chips={chips}
      moreLabel={(count) => `+${count} more`}
      moreMenuLabel="More filters"
      moreRemoveLabel={(count) => `Clear ${count} more`}
    />,
  );

describe("FilterChips", () => {
  it("shows a chip for each filter when they fit", () => {
    renderChips([chip("status"), chip("tags")]);

    expect(screen.getByTestId("filter-chip-status")).toBeInTheDocument();
    expect(screen.getByTestId("filter-chip-tags")).toBeInTheDocument();
    expect(screen.queryByTestId("filter-chip-more")).toBeNull();
  });

  describe("with too little room", () => {
    // jsdom has no layout: each chip is 100 wide, the +N more chip 80, in a row 300 wide.
    beforeEach(() => {
      vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(
        function (this: HTMLElement) {
          return this.textContent?.startsWith("+") ? 80 : 100;
        },
      );
      vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(300);
    });

    afterEach(() => {
      vi.restoreAllMocks();
    });

    it("collapses the chips that don't fit into a +N more chip", () => {
      renderChips([chip("status"), chip("category"), chip("language"), chip("tags")]);

      expect(screen.getByTestId("filter-chip-status")).toBeInTheDocument();
      expect(screen.getByTestId("filter-chip-category")).toBeInTheDocument();
      expect(screen.queryByTestId("filter-chip-language")).toBeNull();
      expect(screen.getByTestId("filter-chip-more")).toHaveAccessibleName("+2 more");
    });

    it("opens a menu of the hidden filters, each opening its choices", async () => {
      renderChips([chip("status"), chip("category"), chip("language"), chip("tags")]);

      await userEvent.click(screen.getByTestId("filter-chip-more"));

      const menu = screen.getByRole("menu", { name: "More filters" });
      expect(
        within(menu)
          .getAllByRole("menuitem")
          .map((row) => row.textContent),
      ).toEqual(["language", "tags"]);

      await userEvent.click(within(menu).getByRole("menuitem", { name: "tags" }));
      expect(screen.getByTestId("tags-choices")).toBeInTheDocument();
    });

    it("clears every hidden filter from the +N more chip's ×", async () => {
      const shown = vi.fn<() => void>();
      const hiddenLanguage = vi.fn<() => void>();
      const hiddenTags = vi.fn<() => void>();
      renderChips([
        chip("status", shown),
        chip("category"),
        chip("language", hiddenLanguage),
        chip("tags", hiddenTags),
      ]);

      await userEvent.click(screen.getByTestId("filter-chip-more-remove"));

      expect(hiddenLanguage).toHaveBeenCalledOnce();
      expect(hiddenTags).toHaveBeenCalledOnce();
      expect(shown).not.toHaveBeenCalled();
    });
  });
});

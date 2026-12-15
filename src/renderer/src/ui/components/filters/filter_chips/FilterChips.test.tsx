import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React, { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { IOverflowMetrics } from "@/ui/utils/fit_visible/fitVisible";

import { FilterChips, type IFilterChipsItem } from "./FilterChips";

const chip = (id: string): IFilterChipsItem => ({
  id,
  name: id,
  icon: "sell",
  label: `${id} on`,
  removeLabel: `Clear ${id}`,
  panel: () => <div data-testid={`${id}-choices`} />,
  onRemove: vi.fn<() => void>(),
});

interface IChipsRowOptions {
  /** The active filters. */
  chips: IFilterChipsItem[];
  /** Takes the ids the "+N more" chip's × clears. */
  onRemoveMany?: (ids: string[]) => void;
  /** What the row leads with, which always shows. */
  leading?: React.ReactNode;
  /** Changes with what the row leads with. */
  leadingKey?: string;
  /** The width it's given. */
  width?: number;
  /** Takes what it measured. */
  onMeasure?: (metrics: IOverflowMetrics) => void;
}

/** The chips' row, with the labels the tests read. */
const chipsRow = ({
  chips,
  onRemoveMany = () => {},
  leading,
  leadingKey,
  width,
  onMeasure,
}: IChipsRowOptions) => (
  <FilterChips
    chips={chips}
    leading={leading}
    leadingKey={leadingKey}
    width={width}
    onMeasure={onMeasure}
    moreLabel={(count) => `+${count} more`}
    moreMenuLabel="More filters"
    moreRemoveLabel={(count) => `Clear ${count} more`}
    onRemoveMany={onRemoveMany}
  />
);

const renderChips = (options: IChipsRowOptions) => render(chipsRow(options));

describe("FilterChips", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("shows a chip for each filter when they fit", () => {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1000);
    renderChips({ chips: [chip("status"), chip("tags")] });

    expect(screen.getByTestId("filter-chip-status")).toBeInTheDocument();
    expect(screen.getByTestId("filter-chip-tags")).toBeInTheDocument();
    expect(screen.queryByTestId("filter-chip-more")).toBeNull();
  });

  describe("with too little room", () => {
    // jsdom has no layout: each chip is 100 wide, or 10 labelled "short", the +N more chip 80, in a
    // row 300 wide.
    beforeEach(() => {
      vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(
        function (this: HTMLElement) {
          if (this.textContent?.startsWith("+")) {
            return 80;
          }

          return this.textContent === "short" ? 10 : 100;
        },
      );
      vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(300);
    });

    afterEach(() => {
      vi.restoreAllMocks();
    });

    it("waits to measure until the row has width, so the chips collapse once it's shown", () => {
      let reportResize: (() => void) | undefined;
      vi.stubGlobal(
        "ResizeObserver",
        class {
          constructor(callback: () => void) {
            reportResize = callback;
          }
          observe() {}
          disconnect() {}
        },
      );
      const width = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(0);
      renderChips({ chips: [chip("status"), chip("category"), chip("language"), chip("tags")] });

      width.mockReturnValue(300);
      act(() => reportResize?.());

      expect(screen.getByTestId("filter-chip-more")).toHaveAccessibleName("+2 more");
    });

    it("fits the width it's given rather than its own, sized to it", () => {
      renderChips({ chips: [chip("status"), chip("tags"), chip("language")], width: 190 });

      expect(screen.getByTestId("filter-chip-status")).toBeInTheDocument();
      expect(screen.queryByTestId("filter-chip-tags")).toBeNull();
      expect(screen.getByTestId("filter-chip-status").closest("[data-split-room]")).toHaveStyle({
        width: "190px",
      });
    });

    it("hands over what it measured", () => {
      const onMeasure = vi.fn<(metrics: IOverflowMetrics) => void>();
      renderChips({ chips: [chip("status"), chip("tags")], onMeasure });

      expect(onMeasure).toHaveBeenCalledWith(expect.objectContaining({ itemWidths: [100, 100] }));
    });

    it("keeps what it leads with in the row as the chips collapse", () => {
      renderChips({
        chips: [chip("status"), chip("tags"), chip("language")],
        leading: <span data-testid="lead">short</span>,
      });

      expect(screen.getByTestId("lead")).toBeInTheDocument();
      expect(screen.getByTestId("filter-chip-tags")).toBeInTheDocument();
      expect(screen.queryByTestId("filter-chip-language")).toBeNull();
      expect(screen.getByTestId("filter-chip-more")).toBeInTheDocument();
    });

    it("measures what it leads with again as it changes", () => {
      const chips = [chip("status"), chip("tags"), chip("language")];
      const { rerender } = renderChips({
        chips,
        leading: <span data-testid="lead">short</span>,
        leadingKey: "short",
      });

      rerender(
        chipsRow({ chips, leading: <span data-testid="lead">longer</span>, leadingKey: "longer" }),
      );

      expect(screen.queryByTestId("filter-chip-tags")).toBeNull();
    });

    it("collapses the chips that don't fit into a +N more chip", () => {
      renderChips({ chips: [chip("status"), chip("category"), chip("language"), chip("tags")] });

      expect(screen.getByTestId("filter-chip-status")).toBeInTheDocument();
      expect(screen.getByTestId("filter-chip-category")).toBeInTheDocument();
      expect(screen.queryByTestId("filter-chip-language")).toBeNull();
      expect(screen.getByTestId("filter-chip-more")).toHaveAccessibleName("+2 more");
    });

    it("opens a menu of the hidden filters, each opening its choices", async () => {
      renderChips({ chips: [chip("status"), chip("category"), chip("language"), chip("tags")] });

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

    it("keeps a hidden filter's choices open when its label changes", async () => {
      const chips = [chip("status"), chip("category"), chip("language"), chip("tags")];
      const { rerender } = renderChips({ chips });

      await userEvent.click(screen.getByTestId("filter-chip-more"));
      await userEvent.click(screen.getByRole("menuitem", { name: "tags" }));

      rerender(chipsRow({ chips: [...chips.slice(0, 3), { ...chips[3], label: "2 tags" }] }));

      expect(screen.getByTestId("tags-choices")).toBeInTheDocument();
    });

    it("keeps the +N more menu while it's open, even once every chip would fit", async () => {
      const chips = [chip("status"), chip("category"), chip("language"), chip("tags")];
      const { rerender } = renderChips({ chips });

      await userEvent.click(screen.getByTestId("filter-chip-more"));
      await userEvent.click(screen.getByRole("menuitem", { name: "tags" }));

      rerender(
        chipsRow({
          chips: [
            ...chips.slice(0, 2),
            { ...chips[2], label: "short" },
            { ...chips[3], label: "short" },
          ],
        }),
      );

      expect(screen.getByTestId("tags-choices")).toBeInTheDocument();
      expect(screen.queryByTestId("filter-chip-tags")).toBeNull();
    });

    it("closes the +N more menu when a filter it holds is taken off", async () => {
      const chips = [chip("status"), chip("category"), chip("language"), chip("tags")];
      const { rerender } = renderChips({ chips });

      await userEvent.click(screen.getByTestId("filter-chip-more"));
      await userEvent.click(screen.getByRole("menuitem", { name: "tags" }));

      rerender(chipsRow({ chips: chips.slice(0, 3) }));

      await waitFor(() => expect(screen.queryByRole("menu", { name: "More filters" })).toBeNull());
      expect(document.activeElement).not.toBe(document.body);
    });

    it("moves focus to the last chip once the +N more chip goes", async () => {
      const chips = [chip("status"), chip("category"), chip("language"), chip("tags")];
      const { rerender } = renderChips({ chips });

      await userEvent.click(screen.getByTestId("filter-chip-more"));
      await userEvent.click(screen.getByRole("menuitem", { name: "tags" }));

      rerender(chipsRow({ chips: chips.slice(0, 3) }));

      await waitFor(() => expect(screen.queryByTestId("filter-chip-more")).toBeNull());
      expect(screen.getByTestId("filter-chip-language")).toHaveFocus();
    });

    it("moves focus to the last chip once the +N more chip's × clears what it held", async () => {
      const Stateful = () => {
        const [chips, setChips] = useState([
          chip("status"),
          chip("category"),
          chip("language"),
          chip("tags"),
        ]);

        return chipsRow({
          chips,
          onRemoveMany: (ids) => setChips((all) => all.filter((each) => !ids.includes(each.id))),
        });
      };
      render(<Stateful />);

      await userEvent.click(screen.getByTestId("filter-chip-more-remove"));

      expect(screen.queryByTestId("filter-chip-more")).toBeNull();
      expect(screen.getByTestId("filter-chip-category")).toHaveFocus();
    });

    it("moves focus to what it leads with once the +N more chip's × leaves no filter chip", async () => {
      const Stateful = () => {
        const [chips, setChips] = useState([chip("status"), chip("tags")]);

        return chipsRow({
          chips,
          leading: (
            <>
              <button type="button">lead</button>
              <button data-testid="last-lead" type="button">
                lead
              </button>
            </>
          ),
          onRemoveMany: (ids) => setChips((all) => all.filter((each) => !ids.includes(each.id))),
        });
      };
      render(<Stateful />);
      expect(screen.queryByTestId("filter-chip-status")).toBeNull();

      await userEvent.click(screen.getByTestId("filter-chip-more-remove"));

      expect(screen.queryByTestId("filter-chip-more")).toBeNull();
      expect(screen.getByTestId("last-lead")).toHaveFocus();
    });

    it("clears every hidden filter together from the +N more chip's ×", async () => {
      const onRemoveMany = vi.fn<(ids: string[]) => void>();
      renderChips({
        chips: [chip("status"), chip("category"), chip("language"), chip("tags")],
        onRemoveMany,
      });

      await userEvent.click(screen.getByTestId("filter-chip-more-remove"));

      expect(onRemoveMany).toHaveBeenCalledExactlyOnceWith(["language", "tags"]);
    });
  });
});

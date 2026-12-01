import { describe, expect, it } from "vitest";

import { fitVisibleItems, type IOverflowMetrics } from "./fitVisible";

interface IFitOptions {
  /** The room the row has, or null before it's been measured. */
  availableWidth: number | null;
  /** The most controls to show, the overflow control among them. */
  maxVisible?: number;
}

describe("fitVisibleItems", () => {
  // A mixed row: four icon-only controls and one wide labelled one.
  const metrics: IOverflowMetrics = {
    itemWidths: [28, 28, 28, 92, 28],
    overflowWidth: 28,
    gap: 8,
    padding: 8,
  };

  /** Visible indices, ascending, so the expectations read as positions. */
  const fit = ({ availableWidth, maxVisible }: IFitOptions) =>
    [
      ...fitVisibleItems({
        itemCount: metrics.itemWidths.length,
        availableWidth,
        maxVisible,
        metrics,
      }),
    ].toSorted((a, b) => a - b);

  it("shows everything when it all fits", () => {
    // 204px of controls + 32px of gaps + 8px of padding = 244px.
    expect(fit({ availableWidth: 300 })).toEqual([0, 1, 2, 3, 4]);
    expect(fit({ availableWidth: 244 })).toEqual([0, 1, 2, 3, 4]);
  });

  it("drops actions from the end as the budget tightens", () => {
    expect(fit({ availableWidth: 243 })).toEqual([0, 1, 2]); // 4 actions include the 92px one, so it skips to 3.
    expect(fit({ availableWidth: 144 })).toEqual([0, 1, 2]);
    expect(fit({ availableWidth: 143 })).toEqual([0, 1]);
    expect(fit({ availableWidth: 100 })).toEqual([0]);
  });

  it("keeps only the overflow control when nothing fits alongside it", () => {
    expect(fit({ availableWidth: 50 })).toEqual([]);
    expect(fit({ availableWidth: 0 })).toEqual([]);
  });

  it("ignores width when it hasn't been measured", () => {
    expect(fit({ availableWidth: null })).toEqual([0, 1, 2, 3, 4]);
    expect(fit({ availableWidth: null, maxVisible: 3 })).toEqual([0, 1]);
  });

  it("takes whichever of width and maxVisible is more restrictive", () => {
    expect(fit({ availableWidth: 300, maxVisible: 3 })).toEqual([0, 1]); // The cap wins: 2 actions plus the overflow control is 3 slots.
    expect(fit({ availableWidth: 100, maxVisible: 3 })).toEqual([0]); // The width wins.
  });

  it("treats missing metrics as unconstrained", () => {
    expect([
      ...fitVisibleItems({
        itemCount: metrics.itemWidths.length,
        availableWidth: 10,
        metrics: null,
      }),
    ]).toEqual([0, 1, 2, 3, 4]);
  });

  describe("a menu that is always there", () => {
    /** As a toolbar offering pinning is: its menu holds the full list regardless. */
    const fitBesideMenu = ({ availableWidth, maxVisible }: IFitOptions) =>
      [
        ...fitVisibleItems({
          itemCount: metrics.itemWidths.length,
          alwaysReserveOverflow: true,
          availableWidth,
          maxVisible,
          metrics,
        }),
      ].toSorted((a, b) => a - b);

    it("spends part of the budget on the overflow control even when everything would fit", () => {
      // Without an overflow control, all five come to 204 + 32 gaps + 8 padding = 244px. With one
      // they need 280, so at 244 the last action goes: four plus the overflow control is exactly
      // 176 + 28 + 32 + 8 = 244, and a pixel less drops the 92px one too.
      expect(fit({ availableWidth: 244 })).toEqual([0, 1, 2, 3, 4]);
      expect(fitBesideMenu({ availableWidth: 280 })).toEqual([0, 1, 2, 3, 4]);
      expect(fitBesideMenu({ availableWidth: 244 })).toEqual([0, 1, 2, 3]);
      expect(fitBesideMenu({ availableWidth: 243 })).toEqual([0, 1, 2]);
    });

    it("counts the overflow control against the maxVisible ceiling", () => {
      expect(fitBesideMenu({ availableWidth: null, maxVisible: 3 })).toEqual([0, 1]);
    });

    it("gives up every action when the budget only covers the overflow control", () => {
      expect(fitBesideMenu({ availableWidth: 40 })).toEqual([]);
    });
  });
});

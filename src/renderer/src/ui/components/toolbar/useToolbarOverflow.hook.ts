import { useCallback, useLayoutEffect, useRef, useState } from "react";

import type { IOverflowMetrics } from "@/ui/utils/fit_visible/fitVisible";
import { useOverflowItems } from "@/ui/utils/use_overflow_items/useOverflowItems.hook";

import { useToolbarContext } from "./Toolbar.context";

interface IOverflowParams {
  /** How many actions the group has. */
  actionCount: number;
  /** Keeps room for the kebab even when every action fits, for a group offering pinning. */
  alwaysReserveOverflow?: boolean;
  /** The most controls to show, the kebab among them. */
  maxVisible?: number;
  /** The controls the group renders, which re-measures them when it changes. */
  signature: string;
}

const parsePx = (value: string): number => {
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

interface IAvailableWidthOptions {
  /** The group whose room this is. */
  group: HTMLElement | null;
  /** The toolbar row the group shares with its siblings. */
  row: HTMLElement | null;
  /** The row's width. */
  rowWidth: number | null;
  /** What each group after this one keeps for itself: its kebab and padding. */
  minimumFootprint: number;
}

/**
 * Width left for `group` once everything ahead of it in the row is placed, less a
 * reserve for what comes after it.
 *
 * Only the *measured* width of preceding siblings counts, so a group's budget
 * never depends on its own width — that's what stops one collapse from feeding
 * another. Following siblings can't be measured without that circularity, so each
 * is reserved `minimumFootprint`: a group always keeps its overflow menu, and
 * claiming the whole row would push a later group out of it. Every group uses the
 * same control size, so its own footprint is a good estimate of a sibling's.
 */
const measureAvailableWidth = ({
  group,
  row,
  rowWidth,
  minimumFootprint,
}: IAvailableWidthOptions): number | null => {
  if (!group || !row || rowWidth === null) {
    return null;
  }

  const gap = parsePx(getComputedStyle(row).columnGap);
  let used = 0;

  for (let ahead = group.previousElementSibling; ahead; ahead = ahead.previousElementSibling) {
    used += (ahead as HTMLElement).offsetWidth + gap;
  }

  for (let after = group.nextElementSibling; after; after = after.nextElementSibling) {
    used += minimumFootprint + gap;
  }

  return Math.max(0, rowWidth - used);
};

/** The room a group keeps whatever fits: its kebab and its padding. */
const footprintOf = (metrics: IOverflowMetrics) => metrics.overflowWidth + metrics.padding;

/**
 * Decides which of a group's actions render as buttons, collapsing the rest into
 * the overflow menu once they no longer fit the width the toolbar has.
 *
 * The measuring is {@link useOverflowItems}'s: every control is drawn once, before paint, and
 * its width cached against `signature`, so unpinning one, which takes it off the bar,
 * re-measures. What's the toolbar's own is the room: not the group's width but what the row
 * leaves it beside its sibling groups.
 */
export const useToolbarOverflow = ({
  actionCount,
  alwaysReserveOverflow,
  maxVisible,
  signature,
}: IOverflowParams) => {
  const { element: row, signature: rowSignature, width: rowWidth } = useToolbarContext();

  const groupRef = useRef<HTMLDivElement>(null);
  const [availableWidth, setAvailableWidth] = useState<number | null>(null);

  // The row's width as it is now, with every control rendered, not as last recorded: a
  // toolbar sized by its content was only as wide as its old action list, and fitting
  // a longer list into that collapsed it, for good, as the collapsed row then measured
  // as narrow.
  const onMeasure = useCallback(
    (metrics: IOverflowMetrics) =>
      setAvailableWidth(
        measureAvailableWidth({
          group: groupRef.current,
          row,
          rowWidth: row?.clientWidth ?? null,
          minimumFootprint: footprintOf(metrics),
        }),
      ),
    [row],
  );

  const { isMeasuring, visibleCount, metrics } = useOverflowItems({
    rowRef: groupRef,
    itemCount: actionCount,
    signature,
    availableWidth,
    alwaysReserveOverflow,
    maxVisible,
    onMeasure,
  });

  const minimumFootprint = metrics ? footprintOf(metrics) : 0;

  useLayoutEffect(() => {
    setAvailableWidth(
      measureAvailableWidth({ group: groupRef.current, row, rowWidth, minimumFootprint }),
    );
  }, [minimumFootprint, row, rowSignature, rowWidth]);

  const visible = new Set(Array.from({ length: visibleCount }, (_, index) => index));

  return { groupRef, isMeasuring, visible };
};

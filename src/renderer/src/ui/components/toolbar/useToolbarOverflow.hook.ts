import { useLayoutEffect, useRef, useState } from "react";

import { fitVisibleItems, type IOverflowMetrics } from "@/ui/utils/fit_visible/fitVisible";

import { useToolbarContext } from "./Toolbar.context";

interface IToolbarMeasurement {
  /** The controls the group rendered when measured, to tell when they've changed. */
  signature: string;
  /** Their widths. */
  metrics: IOverflowMetrics;
}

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

/**
 * Marks the elements a group measures: one per action, and its overflow button.
 *
 * Measuring goes by these rather than by position among the group's children,
 * because a control is not always the only node it renders — Headless UI's
 * `Popover` puts a hidden sentinel span beside its element until it has resolved
 * its root container, so an action that opens a panel briefly occupies two slots.
 * Indexing past the actions to find the overflow button landed on that span, read
 * its width as 0, and left the group one control too wide.
 */
export const TOOLBAR_CONTROL_ATTRIBUTE = "data-toolbar-control";
export const TOOLBAR_OVERFLOW_ATTRIBUTE = "data-toolbar-overflow";

const parsePx = (value: string): number => {
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

/**
 * Reads the intrinsic width of every control in the group. Only valid while the
 * group renders all of its actions plus the kebab, and relies on
 * `.nxm-toolbar-group > *` being `flex-shrink: 0` so the widths hold even in the
 * frame where the row is too narrow to hold them all.
 */
const measureGroup = (group: HTMLElement): IOverflowMetrics => {
  const children = Array.from(group.children) as HTMLElement[];
  const style = getComputedStyle(group);

  return {
    itemWidths: children
      .filter((child) => child.hasAttribute(TOOLBAR_CONTROL_ATTRIBUTE))
      .map((child) => child.offsetWidth),
    // Laid out ones only: a hidden sentinel Headless UI puts beside a popover takes no room.
    fixedWidths: children
      .filter(
        (child) =>
          !child.hasAttribute(TOOLBAR_CONTROL_ATTRIBUTE) &&
          !child.hasAttribute(TOOLBAR_OVERFLOW_ATTRIBUTE),
      )
      .map((child) => child.offsetWidth)
      .filter((width) => width > 0),
    overflowWidth:
      children.find((child) => child.hasAttribute(TOOLBAR_OVERFLOW_ATTRIBUTE))?.offsetWidth ?? 0,
    gap: parsePx(style.columnGap),
    padding: parsePx(style.paddingLeft) + parsePx(style.paddingRight),
  };
};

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
const measureAvailableWidth = (
  group: HTMLElement | null,
  row: HTMLElement | null,
  rowWidth: number | null,
  minimumFootprint: number,
): number | null => {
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

/**
 * Decides which of a group's actions render as buttons, collapsing the rest into
 * the overflow menu once they no longer fit the width the toolbar has.
 *
 * Control widths are measured once, in a pass where the group renders everything
 * (`isMeasuring`), and cached against `signature`; resizing then only re-runs the
 * arithmetic in {@link fitVisibleItems}. Both passes happen in layout effects,
 * so the un-collapsed row is never painted.
 *
 * `signature` covers the controls the group renders, so unpinning one — which takes
 * it off the bar — re-measures, where the widths of those left are unchanged.
 */
export const useToolbarOverflow = ({
  actionCount,
  alwaysReserveOverflow,
  maxVisible,
  signature,
}: IOverflowParams) => {
  const { element: row, signature: rowSignature, width: rowWidth } = useToolbarContext();

  const groupRef = useRef<HTMLDivElement>(null);
  const [measurement, setMeasurement] = useState<IToolbarMeasurement | null>(null);
  const [availableWidth, setAvailableWidth] = useState<number | null>(null);

  const isMeasuring = !!actionCount && measurement?.signature !== signature;

  useLayoutEffect(() => {
    if (!isMeasuring || !groupRef.current) {
      return;
    }

    // Writing to state from an effect is the mechanism here, not an oversight:
    // the widths only exist once the controls are in the DOM, so the pass that
    // renders them all has to hand what it measured to the pass that collapses
    // them. Runs at most once per distinct action list, before paint.
    const metrics = measureGroup(groupRef.current);
    setMeasurement({ metrics, signature });
    // The row's width as it is now, with every control rendered, not as last recorded: a
    // toolbar sized by its content was only as wide as its old action list, and fitting
    // a longer list into that collapsed it, for good, as the collapsed row then measured
    // as narrow.
    setAvailableWidth(
      measureAvailableWidth(
        groupRef.current,
        row,
        row?.clientWidth ?? null,
        metrics.overflowWidth + metrics.padding,
      ),
    );
  }, [isMeasuring, row, signature]);

  const minimumFootprint = measurement
    ? measurement.metrics.overflowWidth + measurement.metrics.padding
    : 0;

  useLayoutEffect(() => {
    setAvailableWidth(measureAvailableWidth(groupRef.current, row, rowWidth, minimumFootprint));
  }, [minimumFootprint, row, rowSignature, rowWidth]);

  const visible = isMeasuring
    ? new Set(Array.from({ length: actionCount }, (_, index) => index))
    : fitVisibleItems({
        itemCount: actionCount,
        alwaysReserveOverflow,
        availableWidth,
        maxVisible,
        metrics: measurement?.metrics ?? null,
      });

  return { groupRef, isMeasuring, visible };
};

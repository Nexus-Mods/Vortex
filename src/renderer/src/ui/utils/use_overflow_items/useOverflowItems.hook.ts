import { type RefObject, useEffect, useLayoutEffect, useState } from "react";

import { fitVisibleItems, type IOverflowMetrics } from "@/ui/utils/fit_visible/fitVisible";

/**
 * Marks a direct child of the row as one of its items, in order. Measuring goes by marks rather
 * than position, because a child isn't always the only node it renders: Headless UI's `Popover`
 * puts a hidden sentinel span beside its element until it has resolved its root container.
 */
export const OVERFLOW_ITEM_ATTRIBUTE = "data-overflow-item";

/** Marks the row's overflow control, such as a "+N more" button or a toolbar's kebab. */
export const OVERFLOW_CONTROL_ATTRIBUTE = "data-overflow-control";

const parsePx = (value: string) => Number.parseFloat(value) || 0;

/**
 * Reads the widths of a row's children: its items, its overflow control, and anything else laid
 * out in it, which always shows. Only valid while the row draws every item and the control, and
 * relies on its children not shrinking, so the widths hold even while they don't all fit.
 */
const measureRow = (row: HTMLElement): IOverflowMetrics => {
  const children = Array.from(row.children) as HTMLElement[];
  const style = getComputedStyle(row);
  const isItem = (child: HTMLElement) => child.hasAttribute(OVERFLOW_ITEM_ATTRIBUTE);
  const isControl = (child: HTMLElement) => child.hasAttribute(OVERFLOW_CONTROL_ATTRIBUTE);

  return {
    itemWidths: children.filter(isItem).map((child) => child.offsetWidth),
    fixedWidths: children
      .filter((child) => !isItem(child) && !isControl(child))
      .map((child) => child.offsetWidth)
      .filter((width) => width > 0),
    overflowWidth: children.find(isControl)?.offsetWidth ?? 0,
    gap: parsePx(style.columnGap),
    padding: parsePx(style.paddingLeft) + parsePx(style.paddingRight),
  };
};

/** The items' widths, and what was drawn when they were measured. */
interface IMeasurement {
  /** The signature the widths were measured for. */
  signature: string;
  /** Their widths. */
  metrics: IOverflowMetrics;
}

interface IOverflowItemsOptions {
  /** The row whose direct children are its items, its overflow control, and what else it holds. */
  rowRef: RefObject<HTMLElement | null>;
  /** How many items the row has. */
  itemCount: number;
  /** Changes whenever what's drawn changes, such as the items' ids and labels. */
  signature: string;
  /** The items' room, if not the row's own width, such as a toolbar group's share of its row. */
  availableWidth?: number | null;
  /** Keeps room for the overflow control even when every item fits, for a menu always there. */
  alwaysReserveOverflow?: boolean;
  /** The most controls to show, the overflow control among them. */
  maxVisible?: number;
  /** Takes what was measured, in the pass that measured it, before paint. */
  onMeasure?: (metrics: IOverflowMetrics) => void;
}

interface IOverflowItems {
  /** Whether every item and the overflow control should be drawn, to be measured. */
  isMeasuring: boolean;
  /** How many items fit, from the front. */
  visibleCount: number;
  /** What was last measured, or null before anything has been. */
  metrics: IOverflowMetrics | null;
}

/**
 * How many of a row's items fit on one line, the rest behind an overflow control, measured once per
 * `signature` and once fonts loading as it appears have loaded, against the row's width or
 * `availableWidth`.
 */
export const useOverflowItems = ({
  rowRef,
  itemCount,
  signature,
  availableWidth,
  alwaysReserveOverflow,
  maxVisible,
  onMeasure,
}: IOverflowItemsOptions): IOverflowItems => {
  const [measurement, setMeasurement] = useState<IMeasurement | null>(null);
  const [ownWidth, setOwnWidth] = useState<number | null>(null);
  // null and 0 are real widths here, so "unset" has to be told apart from them.
  const isGivenWidth = availableWidth !== undefined;
  const room = isGivenWidth ? availableWidth : ownWidth;

  const isMeasuring = !!itemCount && measurement?.signature !== signature;

  useLayoutEffect(() => {
    const row = rowRef.current;

    if (!isMeasuring || !row || (!isGivenWidth && !row.clientWidth)) {
      return;
    }

    const metrics = measureRow(row);
    setMeasurement({ signature, metrics });
    onMeasure?.(metrics);
  }, [isMeasuring, isGivenWidth, signature, room, rowRef, onMeasure]);

  useEffect(() => {
    const fonts = rowRef.current?.ownerDocument.fonts;

    if (!fonts || fonts.status === "loaded") {
      return undefined;
    }

    let isMounted = true;
    void fonts.ready.then(() => isMounted && setMeasurement(null));
    return () => {
      isMounted = false;
    };
  }, [rowRef]);

  useLayoutEffect(() => {
    const row = rowRef.current;

    if (isGivenWidth || !row) {
      return undefined;
    }

    const update = () => setOwnWidth(row.clientWidth);

    update();

    if (typeof ResizeObserver === "undefined") {
      return undefined;
    }

    const observer = new ResizeObserver(update);
    observer.observe(row);
    return () => observer.disconnect();
  }, [isGivenWidth, rowRef]);

  const metrics = measurement?.metrics ?? null;

  if (isMeasuring) {
    return { isMeasuring, visibleCount: itemCount, metrics };
  }

  return {
    isMeasuring,
    visibleCount: fitVisibleItems({
      itemCount,
      alwaysReserveOverflow,
      availableWidth: room,
      maxVisible,
      metrics,
    }).size,
    metrics,
  };
};

import { type RefObject, useLayoutEffect, useState } from "react";

import { fitVisibleItems, type IOverflowMetrics } from "@/ui/utils/fit_visible/fitVisible";

/** Marks a direct child of the row as one of its items, in order. */
export const OVERFLOW_ITEM_ATTRIBUTE = "data-overflow-item";

/** Marks the row's overflow control, such as a "+N more" button. */
export const OVERFLOW_CONTROL_ATTRIBUTE = "data-overflow-control";

/** Marks something in the row that always shows, such as a "+" button. */
export const OVERFLOW_FIXED_ATTRIBUTE = "data-overflow-fixed";

const parsePx = (value: string) => Number.parseFloat(value) || 0;

/** The items' widths, and what was drawn when they were measured. */
interface IMeasurement {
  /** The signature the widths were measured for. */
  signature: string;
  /** Their widths. */
  metrics: IOverflowMetrics;
}

interface IOverflowItemsOptions {
  /** The row whose direct children are marked with the overflow attributes. */
  rowRef: RefObject<HTMLElement | null>;
  /** How many items the row has. */
  itemCount: number;
  /** Changes whenever what's drawn changes, such as the items' ids and labels. */
  signature: string;
}

interface IOverflowItems {
  /** Whether every item and the overflow control should be drawn, to be measured. */
  isMeasuring: boolean;
  /** How many items fit, from the front. */
  visibleCount: number;
}

/**
 * How many of a row's items fit on one line, the rest going behind an overflow control. It has
 * the caller draw every item once, before paint, to measure them, and keeps their widths until
 * the signature changes; as the row resizes it only works out again how many fit, with
 * {@link fitVisibleItems}. It waits to measure while the row has no width, such as on a hidden
 * page, since every item would measure 0 and seem to fit.
 */
export const useOverflowItems = ({
  rowRef,
  itemCount,
  signature,
}: IOverflowItemsOptions): IOverflowItems => {
  const [measurement, setMeasurement] = useState<IMeasurement | null>(null);
  const [availableWidth, setAvailableWidth] = useState<number | null>(null);

  const isMeasuring = !!itemCount && measurement?.signature !== signature;

  useLayoutEffect(() => {
    const row = rowRef.current;

    if (!isMeasuring || !row || !row.clientWidth) {
      return;
    }

    const children = Array.from(row.children) as HTMLElement[];
    const widthsOf = (attribute: string) =>
      children.filter((child) => child.hasAttribute(attribute)).map((child) => child.offsetWidth);

    setMeasurement({
      signature,
      metrics: {
        itemWidths: widthsOf(OVERFLOW_ITEM_ATTRIBUTE),
        fixedWidths: widthsOf(OVERFLOW_FIXED_ATTRIBUTE),
        overflowWidth: widthsOf(OVERFLOW_CONTROL_ATTRIBUTE)[0] ?? 0,
        gap: parsePx(getComputedStyle(row).columnGap),
        padding: 0,
      },
    });
  }, [isMeasuring, signature, availableWidth, rowRef]);

  useLayoutEffect(() => {
    const row = rowRef.current;

    if (!row) {
      return undefined;
    }

    const update = () => setAvailableWidth(row.clientWidth);

    update();

    if (typeof ResizeObserver === "undefined") {
      return undefined;
    }

    const observer = new ResizeObserver(update);
    observer.observe(row);
    return () => observer.disconnect();
  }, [rowRef]);

  if (isMeasuring) {
    return { isMeasuring, visibleCount: itemCount };
  }

  return {
    isMeasuring,
    visibleCount: fitVisibleItems({
      itemCount,
      availableWidth,
      metrics: measurement?.metrics ?? null,
    }).size,
  };
};

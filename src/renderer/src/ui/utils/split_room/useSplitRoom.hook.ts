import { useLayoutEffect, useRef, useState } from "react";

import type { IOverflowMetrics } from "@/ui/utils/fit_visible/fitVisible";

import { splitRoom } from "./splitRoom";

/** Marks the two direct children of the row that share its room; the rest keep their own width. */
export const SPLIT_ROOM_ATTRIBUTE = "data-split-room";

const parsePx = (value: string) => Number.parseFloat(value) || 0;

/** The room a row's two sharing children have: its width less its other children and the gaps. */
const measureRoom = (row: HTMLElement) => {
  const children = (Array.from(row.children) as HTMLElement[]).filter(
    (child) => child.hasAttribute(SPLIT_ROOM_ATTRIBUTE) || child.offsetWidth > 0,
  );
  const sharing = children.filter((child) => child.hasAttribute(SPLIT_ROOM_ATTRIBUTE));
  const style = getComputedStyle(row);
  const fixed = children
    .filter((child) => !child.hasAttribute(SPLIT_ROOM_ATTRIBUTE))
    .reduce((total, child) => total + child.offsetWidth, 0);

  return {
    room:
      row.clientWidth -
      parsePx(style.paddingLeft) -
      parsePx(style.paddingRight) -
      fixed -
      parsePx(style.columnGap) * Math.max(0, children.length - 1),
    hasSecond: sharing.length > 1,
  };
};

/**
 * Splits a row's room between two overflowing children marked with {@link SPLIT_ROOM_ATTRIBUTE},
 * an item at a time, with {@link splitRoom}: the second gets `secondWidth`, the first the rest.
 */
export const useSplitRoom = () => {
  const rowRef = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState<number | null>(null);
  const [hasSecond, setHasSecond] = useState(false);
  const [first, onFirstMeasure] = useState<IOverflowMetrics | null>(null);
  const [second, onSecondMeasure] = useState<IOverflowMetrics | null>(null);

  useLayoutEffect(() => {
    const row = rowRef.current;

    if (!row) {
      return undefined;
    }

    const update = () => {
      const measured = measureRoom(row);
      setRoom(row.clientWidth ? measured.room : null);
      setHasSecond(measured.hasSecond);
    };

    const resize = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(update);

    const observe = () => {
      if (!resize) {
        return;
      }

      resize.disconnect();
      resize.observe(row);
      Array.from(row.children).forEach((child) => resize.observe(child));
    };

    const children = new MutationObserver(() => {
      observe();
      update();
    });

    update();
    observe();
    children.observe(row, { childList: true });

    return () => {
      resize?.disconnect();
      children.disconnect();
    };
  }, []);

  const secondWidth =
    room !== null && hasSecond && second ? splitRoom({ room, first, second }) : null;

  return { rowRef, onFirstMeasure, onSecondMeasure, secondWidth };
};

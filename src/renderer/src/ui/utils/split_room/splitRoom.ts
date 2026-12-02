import type { IOverflowMetrics } from "@/ui/utils/fit_visible/fitVisible";

/** How wide a row is showing its first `count` items, with its overflow control while any are hidden. */
const widthOf = (metrics: IOverflowMetrics, count: number) => {
  const widths = [...metrics.itemWidths.slice(0, count), ...(metrics.fixedWidths ?? [])];

  if (count < metrics.itemWidths.length) {
    widths.push(metrics.overflowWidth);
  }

  if (!widths.length) {
    return metrics.padding;
  }

  return (
    widths.reduce((total, width) => total + width, 0) +
    metrics.gap * (widths.length - 1) +
    metrics.padding
  );
};

interface ISplitRoomParams {
  /** The room the two rows share. */
  room: number;
  /** The first row's widths, which takes whatever the second leaves; null before it's measured. */
  first: IOverflowMetrics | null;
  /** The second row's widths. */
  second: IOverflowMetrics;
}

/**
 * How wide the second of two rows sharing `room` should be: items go one at a time to whichever row
 * is narrower, or to the other when it can't fit its next, until neither can.
 */
export const splitRoom = ({ room, first, second }: ISplitRoomParams): number => {
  const rows = [first, second];
  const counts = [0, 0];
  const widthAt = (side: number, count: number) => {
    const metrics = rows[side];
    return metrics ? widthOf(metrics, count) : 0;
  };
  const canGrow = (side: number) => !!rows[side] && counts[side] < rows[side].itemWidths.length;

  for (;;) {
    const widths = [widthAt(0, counts[0]), widthAt(1, counts[1])];
    const order = widths[1] < widths[0] ? [1, 0] : [0, 1];
    const next = order.find(
      (side) => canGrow(side) && widthAt(side, counts[side] + 1) + widths[1 - side] <= room,
    );

    if (next === undefined) {
      return widths[1];
    }

    counts[next] += 1;
  }
};

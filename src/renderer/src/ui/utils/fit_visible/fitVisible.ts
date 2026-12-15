/** The widths a row's items and its overflow control take, in CSS pixels. */
export interface IOverflowMetrics {
  /** Each item's width, in order. */
  itemWidths: number[];
  /** Whatever else the row holds, which always shows, so it takes its room first. */
  fixedWidths?: number[];
  /** The overflow control's width, such as a kebab or "+N more". */
  overflowWidth: number;
  /** The space between neighbouring items. */
  gap: number;
  /** The row's padding, both sides together. */
  padding: number;
}

interface IFitsOptions {
  /** The items to fit, by index. */
  indices: number[];
  /** Whether the overflow control takes room beside them. */
  withOverflow: boolean;
}

interface IFitParams {
  /** How many items the row has. */
  itemCount: number;
  /** Keeps room for the overflow control even when every item fits. */
  alwaysReserveOverflow?: boolean;
  /** The room the row has, or null before it's been measured. */
  availableWidth: number | null;
  /** The most controls to show, the overflow control among them. */
  maxVisible?: number;
  /** The measured widths, or null before they've been measured. */
  metrics: IOverflowMetrics | null;
}

/**
 * Which of a row's items show, by index: as many from the front as fit, so the tail of the row
 * collapses first, into an overflow control, such as a toolbar's kebab or a "+N more" chip.
 *
 * `alwaysReserveOverflow` is for a row whose menu is there whatever fits — a toolbar offering
 * pinning keeps the full list behind it — so the overflow control's width comes off the budget
 * even when nothing has collapsed.
 */
export const fitVisibleItems = ({
  itemCount,
  alwaysReserveOverflow = false,
  availableWidth,
  maxVisible,
  metrics,
}: IFitParams): Set<number> => {
  const slots = maxVisible ?? Number.POSITIVE_INFINITY;

  const fits = ({ indices, withOverflow }: IFitsOptions): boolean => {
    // `availableWidth` is checked against null rather than falsiness: 0 is a real
    // budget (a group with no room left), and must not be read as "not measured".
    if (!metrics || availableWidth === null) {
      return true;
    }

    const widths = [
      ...indices.map((index) => metrics.itemWidths[index] ?? 0),
      ...(metrics.fixedWidths ?? []),
    ];

    if (withOverflow) {
      widths.push(metrics.overflowWidth);
    }

    if (!widths.length) {
      return true;
    }

    return (
      widths.reduce((total, width) => total + width, 0) +
        metrics.gap * (widths.length - 1) +
        metrics.padding <=
      availableWidth
    );
  };

  // Give up actions from the end until what's left fits.
  for (let taken = itemCount; taken >= 0; taken--) {
    const visible = Array.from({ length: taken }, (_, index) => index);
    const withOverflow = alwaysReserveOverflow || taken < itemCount;

    if (visible.length + (withOverflow ? 1 : 0) > slots) {
      continue;
    }

    if (fits({ indices: visible, withOverflow })) {
      return new Set(visible);
    }
  }

  return new Set();
};

import { defaultRangeExtractor, type Range, useVirtualizer } from "@tanstack/react-virtual";
import { useCallback, useLayoutEffect, useState } from "react";

import { findScrollParent } from "@/ui/utils/scroll_parent/findScrollParent";

interface IMenuVirtualizerOptions {
  /** How many items the list has, rows and the rules between their groups, rendered or not. */
  count: number;
  /** An item's height before it's measured; a row whose label wraps is measured taller. */
  estimateSize: (index: number) => number;
  /** Items that stay rendered wherever they are, such as the focused row. */
  keptIndexes: number[];
  /** An item's key, so a measured height stays with its item as the items change. */
  getItemKey: (index: number) => string | number;
}

/**
 * Virtualises a menu's long list against its nearest scrolling ancestor, such as a
 * FilterScrollArea, so only the items in view are rendered, plus those it's told to keep. Each
 * rendered item is measured, so items can differ in height, and carries the gap before it, the
 * height of the items out of view above it. With nothing scrolling it, every item renders.
 * `scrollToIndex` brings an unrendered item into view, so it can be rendered and focused.
 */
export const useMenuVirtualizer = ({
  count,
  estimateSize,
  keptIndexes,
  getItemKey,
}: IMenuVirtualizerOptions) => {
  // The list as rendered: a list removed while it has nothing to show, and rendered again, is a new
  // element, in a new scroller, which has to be looked for again.
  const [list, setList] = useState<HTMLDivElement | null>(null);

  // Undefined until looked for, so the first render doesn't draw every item.
  const [scroller, setScroller] = useState<HTMLElement | null>();
  const [scrollMargin, setScrollMargin] = useState(0);

  useLayoutEffect(() => {
    setScroller(list ? findScrollParent(list) : undefined);
  }, [list]);

  // Where the list starts in the scroller's content, again whenever that content resizes.
  useLayoutEffect(() => {
    if (!scroller || !list || typeof ResizeObserver === "undefined") {
      return undefined;
    }

    const observer = new ResizeObserver(() =>
      setScrollMargin(
        list.getBoundingClientRect().top -
          scroller.getBoundingClientRect().top +
          scroller.scrollTop,
      ),
    );

    Array.from(scroller.children).forEach((child) => observer.observe(child));

    return () => observer.disconnect();
  }, [list, scroller]);

  const rangeExtractor = useCallback(
    (range: Range) => {
      const kept = keptIndexes.filter((index) => index >= 0 && index < range.count);

      return [...new Set([...defaultRangeExtractor(range), ...kept])].toSorted((a, b) => a - b);
    },
    [keptIndexes],
  );

  const virtualizer = useVirtualizer({
    count,
    enabled: !!scroller,
    estimateSize,
    getItemKey,
    getScrollElement: () => scroller ?? null,
    overscan: 10,
    rangeExtractor,
    scrollMargin,
  });

  const scrollToIndex = useCallback(
    (index: number) => {
      if (scroller) {
        virtualizer.scrollToIndex(index, { align: "auto" });
      }
    },
    [scroller, virtualizer],
  );

  // Not looked for yet: nothing, so the list isn't drawn whole only to be cut down.
  if (scroller === undefined) {
    return {
      listRef: setList,
      items: [],
      paddingBottom: 0,
      measureElement: undefined,
      scrollToIndex,
    };
  }

  // Nothing to virtualise against: every item, one after another.
  if (scroller === null) {
    return {
      listRef: setList,
      items: Array.from({ length: count }, (_, index) => ({ index, gap: 0 })),
      paddingBottom: 0,
      measureElement: undefined,
      scrollToIndex,
    };
  }

  // Each item's gap is the height of the items out of view between it and the one rendered before
  // it, which a kept item, such as the focused row far above, opens up.
  let previousEnd = scrollMargin;
  const items = virtualizer.getVirtualItems().map(({ index, start, end }) => {
    const item = { index, gap: start - previousEnd };
    previousEnd = end;
    return item;
  });

  return {
    listRef: setList,
    items,
    // The list stays as tall as every item, rendered or not, which is what gives a scroller sized
    // by its content, such as a FilterScrollArea, its height to render them in.
    paddingBottom: virtualizer.getTotalSize() - (previousEnd - scrollMargin),
    measureElement: virtualizer.measureElement,
    scrollToIndex,
  };
};

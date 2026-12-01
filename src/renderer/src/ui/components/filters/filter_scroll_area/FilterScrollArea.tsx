import React, { type ReactNode } from "react";

import { joinClasses } from "@/ui/utils/joinClasses";
import { useScrollFade } from "@/ui/utils/scroll_fade/useScrollFade.hook";

interface IFilterScrollAreaProps {
  /** What scrolls, such as a filter's menu of choices. */
  children: ReactNode;
}

/**
 * A long filter menu's scrolling part, kept to a height, or less where the panel has less room, and
 * faded at its bottom edge while there's more below and at its top once scrolled, so its last row
 * needs no room left under it to clear a fade; one that fits shows as it is. Its search, reset and
 * anything else that stays put go outside it, so they stay in view. It's `relative` so absolutely
 * positioned parts of its rows, such as `sr-only` text, stay inside it rather than stretching the
 * panel into a second scroll. It has no scrollbar, so its rows
 * are as wide as the menu's others and line up with them; the fades say there's more.
 */
export const FilterScrollArea = ({ children }: IFilterScrollAreaProps) => {
  const { ref, isScrolledDown, isScrolledToEnd, isOverflowing } = useScrollFade<HTMLDivElement>();

  return (
    <div
      className={joinClasses(
        ["relative max-h-140 shrink scrollbar-none overflow-y-auto [--scrollbar-size:0px]"],
        {
          "scroll-py-6 scroll-fade": isOverflowing,
          "scroll-fade-top": isOverflowing && isScrolledDown,
          "scroll-fade-bottom-none": isOverflowing && isScrolledToEnd,
        },
      )}
      data-testid="filter-scroll-area"
      ref={ref}
    >
      <div>{children}</div>
    </div>
  );
};

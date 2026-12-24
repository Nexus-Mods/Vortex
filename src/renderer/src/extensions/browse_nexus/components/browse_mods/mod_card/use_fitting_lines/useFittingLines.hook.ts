import { useCallback, useRef } from "react";

/**
 * Fits a column's text to the whole lines that fit between where it starts and the part held at
 * the column's end, from 1 to `maxLines`, as the column or its end resizes. Sets them on the column
 * as `--fitting-lines` for the text's clamp, and the column's least height as the room one line
 * needs. Writes the column's style directly, so a resize never re-renders. The column takes the
 * returned ref and marks its text `data-fitting-text` and its end `data-fitting-end`.
 */
export const useFittingLines = (maxLines: number) => {
  const observerRef = useRef<ResizeObserver>();

  return useCallback(
    (column: HTMLElement | null) => {
      observerRef.current?.disconnect();
      const text = column?.querySelector<HTMLElement>("[data-fitting-text]");
      const end = column?.querySelector<HTMLElement>("[data-fitting-end]");
      if (!column || !text || !end) {
        return;
      }

      const fit = () => {
        const gap = parseFloat(getComputedStyle(column).rowGap) || 0;
        const lineHeight = parseFloat(getComputedStyle(text).lineHeight);
        const room = end.getBoundingClientRect().top - gap - text.getBoundingClientRect().top;
        const lines = String(Math.min(maxLines, Math.max(1, Math.floor(room / lineHeight))));
        const needed = column.getBoundingClientRect().height - room + lineHeight;
        const minHeight = `${Math.ceil(needed)}px`;
        if (column.style.getPropertyValue("--fitting-lines") !== lines) {
          column.style.setProperty("--fitting-lines", lines);
        }
        if (column.style.minHeight !== minHeight) {
          column.style.minHeight = minHeight;
        }
      };

      observerRef.current = new ResizeObserver(fit);
      observerRef.current.observe(column);
      // The column's size ignores its content, so the end wrapping onto another line wouldn't show.
      observerRef.current.observe(end);
    },
    [maxLines],
  );
};

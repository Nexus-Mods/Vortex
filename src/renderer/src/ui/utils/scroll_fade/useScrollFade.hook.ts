import { useEffect, useState } from "react";

/**
 * What a `scroll-fade` area needs to know about its scrolling: whether it's scrolled away from its
 * top, for `scroll-fade-top`, whether it's scrolled to its end, for `scroll-fade-bottom-none`, and
 * whether its content overflows it at all, so a list that fits can go unfaded. Give `ref` to the
 * scroll area; its first child is watched for its content's size.
 */
export const useScrollFade = <T extends HTMLElement>() => {
  const [element, setElement] = useState<T | null>(null);
  const [isScrolledDown, setIsScrolledDown] = useState(false);
  const [isScrolledToEnd, setIsScrolledToEnd] = useState(false);
  const [isOverflowing, setIsOverflowing] = useState(false);

  useEffect(() => {
    if (!element) {
      return;
    }

    const update = () => {
      setIsScrolledDown(element.scrollTop > 0);
      // Within a pixel, as a zoomed page's scroll positions can be fractional.
      setIsScrolledToEnd(element.scrollTop + element.clientHeight >= element.scrollHeight - 1);
      setIsOverflowing(element.scrollHeight > element.clientHeight);
    };

    update();
    element.addEventListener("scroll", update, { passive: true });

    const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(update);
    observer?.observe(element);

    if (element.firstElementChild) {
      observer?.observe(element.firstElementChild);
    }

    return () => {
      element.removeEventListener("scroll", update);
      observer?.disconnect();
    };
  }, [element]);

  return { ref: setElement, isScrolledDown, isScrolledToEnd, isOverflowing };
};

const SCROLLING = /auto|scroll|overlay/;

/** The element's nearest ancestor that scrolls vertically, or null when none does. */
export const findScrollParent = (element: HTMLElement): HTMLElement | null => {
  for (let parent = element.parentElement; parent !== null; parent = parent.parentElement) {
    if (SCROLLING.test(getComputedStyle(parent).overflowY)) {
      return parent;
    }
  }
  return null;
};

/** The input typed into a menu's panel, marked `data-menu-input`, such as a filter's search. */
export const menuInputOf = (element: Element) =>
  element.closest(".nxm-popover-panel")?.querySelector<HTMLElement>("[data-menu-input]") ?? null;

/** Whether focus is in the input typed into the menu's panel. */
export const isMenuInputFocused = (element: Element) => {
  const input = menuInputOf(element);
  return !!input && input === element.ownerDocument.activeElement;
};

/** Whether focus is in a typed-in input inside the panel, such as a filter's search. */
export const isTypingIn = (panel: Element | null) => {
  const active = panel?.ownerDocument.activeElement;
  return !!panel && !!active && panel.contains(active) && active.matches("[data-menu-input]");
};

interface ITakeFocusOptions {
  /** The row hovered. */
  row: HTMLButtonElement;
  /** Makes the row the one the menu highlights. */
  onTakeFocus: () => void;
}

/**
 * Hovering a row makes it the one the keyboard is on, so the pointer and the arrow
 * keys can't end up pointing at different rows. The menu shows a single focused row
 * either way, and arrowing on from a hovered row carries on from there.
 *
 * While focus is in an input the menu is typed into, marked `data-menu-input`, such as a
 * filter's search, the row is highlighted but focus stays in the input, so typing carries
 * on wherever the pointer is; clicking a row there doesn't take focus either. Once the keyboard
 * has moved on to the rows, hovering one focuses it as usual.
 */
export const takeFocus = ({ row, onTakeFocus }: ITakeFocusOptions) => {
  if (isMenuInputFocused(row)) {
    onTakeFocus();
    return;
  }

  row.focus({ preventScroll: true });
};

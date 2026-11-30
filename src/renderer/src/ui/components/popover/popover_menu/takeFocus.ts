/**
 * Hovering a row makes it the one the keyboard is on, so the pointer and the arrow
 * keys can't end up pointing at different rows. The menu shows a single focused row
 * either way, and arrowing on from a hovered row carries on from there.
 *
 * In a panel with an input the menu is typed into, marked `data-menu-input`, such as a
 * filter's search, the row is highlighted but focus goes to the input, so typing carries
 * on wherever the pointer is.
 */
export const takeFocus = (row: HTMLButtonElement, onTakeFocus: () => void) => {
  const input = row.closest(".nxm-popover-panel")?.querySelector<HTMLElement>("[data-menu-input]");

  if (input) {
    onTakeFocus();
    input.focus({ preventScroll: true });
    return;
  }

  row.focus({ preventScroll: true });
};

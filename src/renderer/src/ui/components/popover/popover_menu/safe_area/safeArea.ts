import { createContext } from "react";

/**
 * Shared by a menu's rows, so a row heading for the submenu it opened can hold back the rows the
 * pointer crosses on the way: they neither open their own submenus nor take the highlight.
 */
export interface ISafeArea {
  /** Runs a row's hover, or while a safe area is open holds it back until it ends. */
  hover: (row: HTMLElement, enter: () => void) => void;
  /** Drops the hover held back for a row as the pointer leaves it. */
  leave: (row: HTMLElement) => void;
  /** Holds rows back until the returned end, which runs the hover of the row the pointer is on. */
  start: () => () => void;
}

export const createSafeArea = (): ISafeArea => {
  let current: object | undefined;
  let held: { row: HTMLElement; enter: () => void } | undefined;

  return {
    hover: (row, enter) => {
      if (current) {
        held = { row, enter };
        return;
      }

      enter();
    },
    leave: (row) => {
      if (held?.row === row) {
        held = undefined;
      }
    },
    start: () => {
      const area = {};
      current = area;

      return () => {
        if (current !== area) {
          return;
        }

        current = undefined;
        const enter = held?.enter;
        held = undefined;
        enter?.();
      };
    },
  };
};

/** The safe area of the menu a row is in; outside a menu, rows are never held back. */
export const SafeAreaContext = createContext<ISafeArea>(createSafeArea());

import { createContext, type MouseEvent, useContext } from "react";

/** A row the pointer arrived on, and what it does on hover. */
interface IHoverOptions {
  /** The row the pointer arrived on. */
  row: HTMLElement;
  /** What the row does on hover, such as taking the highlight or opening its submenu. */
  enter: () => void;
}

/** How a row lets go of its safe area when something else ends it. */
interface IReleaseOptions {
  /** Whether the row's panel closes as usual: yes when replaced, no when the keyboard moves on. */
  closes: boolean;
}

/** What a row that started a safe area hands it. */
interface IStartOptions {
  /** Stops the row watching the pointer, as the keyboard moves on or a newer area takes over. */
  release: (options: IReleaseOptions) => void;
}

/** How the row that started a safe area ends it. */
export interface ISafeAreaHold {
  /** Ends it and runs the hover of the row the pointer is on. */
  end: () => void;
  /** Ends it without running the held hover, as the row goes away. */
  drop: () => void;
}

/**
 * Shared by a menu's rows, so a row heading for the submenu it opened can hold back the rows the
 * pointer crosses on the way: they neither open their own submenus nor take the highlight.
 */
export interface ISafeArea {
  /** Runs a row's hover, or while a safe area is open holds it back until it ends. */
  hover: (options: IHoverOptions) => void;
  /** Drops the hover held back for a row as the pointer leaves it. */
  leave: (row: HTMLElement) => void;
  /** Ends the safe area as the keyboard moves on: drops the held hover, leaves the panel open. */
  cancel: () => void;
  /** Holds rows back until the row that started it ends or drops it. */
  start: (options: IStartOptions) => ISafeAreaHold;
}

interface ISafeAreaOptions {
  /** Told as it starts and ends holding rows, so the menu can turn its rows' hover styles off. */
  onHolding?: (holding: boolean) => void;
}

export const createSafeArea = ({ onHolding }: ISafeAreaOptions = {}): ISafeArea => {
  let current: IStartOptions | undefined;
  let held: { row: HTMLElement; enter: () => void } | undefined;

  const finish = ({ area, runsHeld }: { area: IStartOptions; runsHeld: boolean }) => {
    if (current !== area) {
      return;
    }

    current = undefined;
    onHolding?.(false);
    const enter = held?.enter;
    held = undefined;

    if (runsHeld) {
      enter?.();
    }
  };

  return {
    hover: ({ row, enter }) => {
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
    cancel: () => {
      const area = current;
      held = undefined;

      if (!area) {
        return;
      }

      finish({ area, runsHeld: false });
      area.release({ closes: false });
    },
    start: (options) => {
      current?.release({ closes: true });
      const area = { ...options };
      current = area;
      onHolding?.(true);

      return {
        end: () => finish({ area, runsHeld: true }),
        drop: () => finish({ area, runsHeld: false }),
      };
    },
  };
};

/** A row's mouse enter and leave, which the menu's safe area can hold back. */
export interface IRowHover {
  /** Runs the row's hover as the pointer arrives, unless the safe area holds it back. */
  onMouseEnter: (event: MouseEvent<HTMLButtonElement>) => void;
  /** Drops the row's held hover as the pointer leaves it. */
  onMouseLeave: (event: MouseEvent<HTMLButtonElement>) => void;
}

interface IRowHoverOptions {
  /** The safe area of the menu the row is in. */
  safeArea: ISafeArea;
  /** What the row does on hover, given the row. */
  enter: (row: HTMLButtonElement) => void;
}

/** Runs `enter` with the row as the pointer arrives on it, unless the safe area holds it back. */
export const rowHoverOf = ({ safeArea, enter }: IRowHoverOptions): IRowHover => ({
  onMouseEnter: (event) => {
    const row = event.currentTarget;
    safeArea.hover({ row, enter: () => enter(row) });
  },
  onMouseLeave: (event) => safeArea.leave(event.currentTarget),
});

/** The safe area of the menu a row is in; outside a menu, rows are never held back. */
export const SafeAreaContext = createContext<ISafeArea>({
  hover: ({ enter }) => enter(),
  leave: () => {},
  cancel: () => {},
  start: () => ({ end: () => {}, drop: () => {} }),
});

/** A row's hover handlers, to spread on it, for the menu the row is in. */
export const useRowHover = (enter: (row: HTMLButtonElement) => void) =>
  rowHoverOf({ safeArea: useContext(SafeAreaContext), enter });

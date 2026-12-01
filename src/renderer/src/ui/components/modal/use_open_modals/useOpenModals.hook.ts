import { useLayoutEffect, useSyncExternalStore } from "react";

/**
 * How many new modals are open right now: shared, as a modal can't see the others. Legacy
 * react-bootstrap modals aren't counted.
 *
 * Only the count is kept, not which modal is on top. A legacy modal opened over a new one also
 * gives up focus and Escape while the new one is open; Headless UI's own focus trap pulls focus
 * back into the new one anyway.
 */
let openCount = 0;
const listeners = new Set<() => void>();

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

const changeOpenCount = (change: number) => {
  openCount += change;
  listeners.forEach((listener) => listener());
};

/** Counts the calling new modal as open while `isOpen` is true. */
export const useTrackOpenModal = (isOpen: boolean) => {
  // A layout effect, so a legacy modal underneath stops trapping focus before this modal moves
  // focus into itself.
  useLayoutEffect(() => {
    if (!isOpen) {
      return undefined;
    }

    changeOpenCount(1);
    return () => changeOpenCount(-1);
  }, [isOpen]);
};

/** Whether any new modal is open. */
export const useIsNewModalOpen = () => useSyncExternalStore(subscribe, () => openCount > 0);

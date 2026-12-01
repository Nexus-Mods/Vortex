import { useLayoutEffect, useSyncExternalStore } from "react";

/**
 * How many of these modals are open right now: shared, as a modal can't see the others. Legacy
 * react-bootstrap modals aren't counted.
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

/** Counts the calling modal as open while `isOpen` is true. */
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

/** Whether any of these modals is open. */
export const useIsModalOpen = () => useSyncExternalStore(subscribe, () => openCount > 0);

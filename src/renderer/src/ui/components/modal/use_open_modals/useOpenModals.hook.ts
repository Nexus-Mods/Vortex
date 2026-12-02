import { useLayoutEffect, useState, useSyncExternalStore } from "react";

/**
 * Which modals are open, and in what order they opened: shared, as a modal can't see the others.
 * Every opening, new modal or legacy react-bootstrap one, takes the next number, so a legacy modal
 * can tell whether a new one opened after it, and so sits over it. Only new modals are kept in
 * `openModals`.
 */
let openings = 0;
const openModals = new Set<number>();
const listeners = new Set<() => void>();

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

const notify = () => listeners.forEach((listener) => listener());

const countOpening = () => ++openings;

/** Counts the calling new modal as open while `isOpen` is true. */
export const useTrackOpenModal = (isOpen: boolean) => {
  // A layout effect, so a legacy modal underneath stops trapping focus before this modal moves
  // focus into itself.
  useLayoutEffect(() => {
    if (!isOpen) {
      return undefined;
    }

    const openedAt = countOpening();
    openModals.add(openedAt);
    notify();

    return () => {
      openModals.delete(openedAt);
      notify();
    };
  }, [isOpen]);
};

/** When the calling legacy modal opened, while `isOpen` is true. */
export const useOpenedAt = (isOpen: boolean) => {
  const [openedAt, setOpenedAt] = useState<number>();

  useLayoutEffect(() => {
    if (!isOpen) {
      return undefined;
    }

    setOpenedAt(countOpening());
    return () => setOpenedAt(undefined);
  }, [isOpen]);

  return openedAt;
};

/** Whether a new modal that opened after `openedAt` is open, so sits over the caller. */
export const useIsModalOpenOver = (openedAt: number | undefined) =>
  useSyncExternalStore(
    subscribe,
    () => openedAt !== undefined && [...openModals].some((other) => other > openedAt),
  );

import { type HandleCloseContext, safePolygon } from "@floating-ui/react";
import { createContext, type RefObject, useContext, useEffect, useRef, useState } from "react";

import { type IRowHover, rowHoverOf, SafeAreaContext } from "../safe_area/safeArea";
import { isTypingIn } from "../takeFocus";

const HOVER_CLOSE_DELAY = 150;

/** How long the pointer can rest in a submenu's safe area before the row under it opens. */
const SAFE_AREA_REST = 150;

export type PanelSide = "left" | "right";

/**
 * The side of its row the panel these rows are in opened on; unset for a menu's own rows. A
 * submenu prefers it, so menus keep cascading the way they started.
 */
export const PanelSideContext = createContext<PanelSide | undefined>(undefined);

/**
 * The side of a menu's own row with more of the window beside it, where the first of its
 * cascade opens: the left for a menu by the window's right edge, such as one in a side panel.
 */
const roomierSide = (row: HTMLElement): PanelSide => {
  const { left, right } = row.getBoundingClientRect();
  return document.documentElement.clientWidth - right >= left ? "right" : "left";
};

/** The side a panel opened on, as Headless UI says where it anchored it, e.g. "left start". */
const sideOf = (panel: HTMLElement, fallback: PanelSide): PanelSide => {
  const anchor = panel.getAttribute("data-anchor")?.split(" ")[0];
  return anchor === "left" || anchor === "right" ? anchor : fallback;
};

/**
 * The side this panel actually opened on, followed as Floating UI flips it for want of room. It
 * starts as the side it was asked for.
 */
const useOpenedSide = (panel: HTMLElement | null, preferred: PanelSide): PanelSide => {
  const [side, setSide] = useState(preferred);

  useEffect(() => {
    if (panel === null) {
      setSide(preferred);
      return undefined;
    }

    setSide(sideOf(panel, preferred));
    const observer = new MutationObserver(() => setSide(sideOf(panel, preferred)));
    observer.observe(panel, { attributes: true, attributeFilter: ["data-anchor"] });
    return () => observer.disconnect();
  }, [panel, preferred]);

  return side;
};

interface ISubmenuOptions {
  /** The Headless UI button that opens the submenu, which hover and keys click as a user would. */
  buttonRef: RefObject<HTMLElement | null>;
}

/**
 * What a row that opens a submenu needs, shared by a submenu row and a split row's "…": opening
 * it on hover and closing it a moment after the pointer leaves, and which side it opens on.
 *
 * Headless UI's popover is driven by clicks alone, so hover reaches for the button the same way
 * the keyboard does, by clicking it. The panel opens on the side the menu it's in opened on, and a
 * menu's own rows open on the side with more room, so every submenu keeps cascading one way.
 *
 * Leaving the row for its open panel, the pointer may cross the menu's other rows. While it stays
 * in the triangle between where it left and the panel's near edge, the panel stays open and the
 * rows it crosses are held back. Floating UI's `safePolygon` draws the triangle and gives up once
 * the pointer leaves it; resting in it a moment gives up too. The panel then closes as usual, and
 * the row under the pointer opens. Floating UI's own check for a resting pointer is off: it reads
 * a slow, careful move as resting, which is the move this is for. A row going away with its
 * triangle open drops the held row's hover rather than running it on a menu that's closing.
 */
export const useSubmenu = ({ buttonRef }: ISubmenuOptions) => {
  const hoverToggleRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [rootSide, setRootSide] = useState<PanelSide>("right");
  const preferredSide = useContext(PanelSideContext) ?? rootSide;
  const [panelElement, setPanelElement] = useState<HTMLElement | null>(null);
  const openedSide = useOpenedSide(panelElement, preferredSide);
  const safeArea = useContext(SafeAreaContext);
  const watchRef = useRef<{ stop: () => void; drop: () => void }>(undefined);

  const stopSafeArea = () => {
    const watch = watchRef.current;
    watchRef.current = undefined;
    watch?.stop();
  };

  const cancelHover = () => {
    stopSafeArea();
    clearTimeout(timerRef.current);
    timerRef.current = undefined;
  };

  useEffect(
    () => () => {
      const watch = watchRef.current;
      watchRef.current = undefined;
      watch?.drop();
      cancelHover();
    },
    [],
  );

  const isOpen = () => buttonRef.current?.getAttribute("aria-expanded") === "true";

  const toggleByHover = () => {
    hoverToggleRef.current = true;
    buttonRef.current?.click();
    hoverToggleRef.current = false;
  };

  /**
   * Closes the panel once the pointer has been off it a moment, unless its own search is being
   * typed into: a search narrowing the panel can shrink it out from under a resting pointer.
   */
  const closeAfterHover = () => {
    cancelHover();
    timerRef.current = setTimeout(() => {
      if (isOpen() && !isTypingIn(panelElement)) {
        toggleByHover();
      }
    }, HOVER_CLOSE_DELAY);
  };

  return {
    /** Whether the current click came from hover, which must still pass a real click's guard. */
    hoverToggleRef,
    isOpen,
    cancelHover,
    toggleByHover,
    closeAfterHover,
    /** The row's hover handlers: `enter` runs on arrival unless held; leaving holds the panel. */
    rowHover: (enter: (row: HTMLButtonElement) => void): IRowHover => ({
      onMouseEnter: (event) => {
        cancelHover();
        rowHoverOf({ safeArea, enter }).onMouseEnter(event);
      },
      onMouseLeave: (event) => {
        const row = event.currentTarget;
        safeArea.leave(row);
        cancelHover();

        if (!isOpen() || !panelElement) {
          closeAfterHover();
          return;
        }

        const doc = row.ownerDocument;
        let rest: ReturnType<typeof setTimeout> | undefined;
        const unwatch = () => {
          clearTimeout(rest);
          doc.removeEventListener("mousemove", onMove);

          if (watchRef.current === watch) {
            watchRef.current = undefined;
          }
        };
        const hold = safeArea.start({
          release: ({ closes }) => {
            unwatch();

            if (closes) {
              closeAfterHover();
            }
          },
        });
        const watch = {
          stop: () => {
            unwatch();
            hold.end();
          },
          drop: () => {
            unwatch();
            hold.drop();
          },
        };
        const giveUp = () => {
          watch.stop();
          closeAfterHover();
        };
        const context: Pick<HandleCloseContext, "x" | "y" | "placement" | "elements" | "onClose"> =
          {
            x: event.clientX,
            y: event.clientY,
            placement: openedSide,
            elements: { reference: row, domReference: row, floating: panelElement },
            onClose: giveUp,
          };
        const triangle = safePolygon({ requireIntent: false })(context as HandleCloseContext);
        const onMove = (move: MouseEvent) => {
          clearTimeout(rest);
          rest = setTimeout(giveUp, SAFE_AREA_REST);
          triangle(move);
        };

        rest = setTimeout(giveUp, SAFE_AREA_REST);
        doc.addEventListener("mousemove", onMove);
        watchRef.current = watch;
      },
    }),
    /** The side to ask the panel to open on. */
    preferredSide,
    /** Picks the first panel's side from the row, as it's clicked. */
    pickRootSide: (row: HTMLElement) => setRootSide(roomierSide(row)),
    /** Takes the panel element, to follow the side it opened on and to guard typing in it. */
    setPanelElement,
    /** The side the panel opened on, for the submenus it opens in turn. */
    openedSide,
  };
};

import { PopoverButton as HeadlessPopoverButton } from "@headlessui/react";
import React, {
  createContext,
  forwardRef,
  type KeyboardEvent,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";

import { dropdownItemBrandClass } from "@/ui/components/dropdown/dropdownItemBrand";
import { Popover } from "@/ui/components/popover/Popover";
import { PopoverPanel } from "@/ui/components/popover/PopoverPanel";
import { popoverPanelClass } from "@/ui/components/popover/popoverPanelClass";
import { joinClasses } from "@/ui/utils/joinClasses";

import type { IPopoverMenuItemProps, IPopoverPanel } from "./PopoverMenu.types";
import { PopoverMenuItemContent } from "./PopoverMenuItemContent";
import { isTypingIn, takeFocus } from "./takeFocus";

const HOVER_CLOSE_DELAY = 150;

type PanelSide = "left" | "right";

/**
 * The side of its row the panel these rows are in opened on; unset for a menu's own rows. A
 * submenu prefers it, so menus keep cascading the way they started.
 */
const PanelSideContext = createContext<PanelSide | undefined>(undefined);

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

/**
 * A row whose panel opens beside it, leaving the menu itself open. The panel is
 * portalled, but Headless UI registers it as part of the enclosing popover, so
 * reaching into it doesn't read as leaving the menu.
 *
 * The panel opens on the side the menu it's in opened on, and flips only where that has no room.
 * A menu's own rows, which no panel opened, open on the side with more room, so a menu by the
 * window's right edge cascades left from the start. Either way every submenu keeps going the
 * way the first went, rather than zig-zagging back over the menus it came from.
 *
 * Pointing at the row opens it, as a menu should. Headless UI's popover is driven by
 * clicks alone, so hovering reaches for the button the same way the keyboard does,
 * by activating it, rather than trying to drive the machine from outside.
 */
export const PopoverMenuPanelItem = forwardRef<
  HTMLButtonElement,
  Omit<IPopoverMenuItemProps, "reservesChevron"> & { disabled: boolean; panel: IPopoverPanel }
>(({ action, disabled, hasFocus, panel, setPosition, tabIndex, onTakeFocus, onSelect }, ref) => {
  const isSubmenu = action.panelRole === "menu";
  const keepsPin = disabled && !!action.pin;
  const hoverToggleRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const [rootSide, setRootSide] = useState<PanelSide>("right");
  const preferredSide = useContext(PanelSideContext) ?? rootSide;
  const [panelElement, setPanelElement] = useState<HTMLElement | null>(null);
  const openedSide = useOpenedSide(panelElement, preferredSide);

  const cancelHover = () => {
    clearTimeout(timerRef.current);
    timerRef.current = undefined;
  };

  // A row can be unmounted mid-hover (the menu closing, or its actions changing),
  // and a timer left running would then toggle a button that has gone.
  useEffect(() => cancelHover, []);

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

  return (
    <Popover className="flex flex-col">
      {({ open }) => (
        <>
          <HeadlessPopoverButton
            aria-disabled={keepsPin || undefined}
            aria-posinset={setPosition?.posInSet}
            aria-setsize={setPosition?.setSize}
            aria-haspopup={action.panelRole ?? "dialog"}
            className={joinClasses(["nxm-dropdown-item", dropdownItemBrandClass(action.brand)], {
              "nxm-dropdown-item-active": !!action.active,
              "nxm-dropdown-item-focus": hasFocus || open,
            })}
            data-testid={action.testId}
            disabled={disabled && !keepsPin}
            ref={(element: HTMLButtonElement | null) => {
              buttonRef.current = element;

              if (typeof ref === "function") {
                ref(element);
              } else if (ref) {
                ref.current = element;
              }
            }}
            role="menuitem"
            tabIndex={tabIndex}
            onClick={(event) => {
              // Every way of opening it clicks it, hover and the arrow key included.
              setRootSide(roomierSide(event.currentTarget));

              // A real click would close what hover opened; hover's own must still pass.
              if (keepsPin || (isOpen() && !hoverToggleRef.current)) {
                event.preventDefault();
              }
            }}
            onFocus={onTakeFocus}
            onKeyDown={(event: KeyboardEvent<HTMLButtonElement>) => {
              if (event.key !== "ArrowRight") {
                return;
              }

              // Ahead of Headless UI's own handler, which is skipped once this is defaulted.
              event.preventDefault();
              event.currentTarget.click();
            }}
            onMouseEnter={(event) => {
              cancelHover();

              // The open panel owns the focus; pulling it back to the row dismisses it.
              if (isOpen()) {
                return;
              }

              takeFocus({ row: event.currentTarget, onTakeFocus });

              if (!disabled) {
                toggleByHover();
              }
            }}
            onMouseLeave={closeAfterHover}
          >
            <PopoverMenuItemContent
              hasPanel
              reservesChevron
              action={action}
              hasFocus={hasFocus}
              onSelect={onSelect}
            />
          </HeadlessPopoverButton>

          <PopoverPanel
            anchor={{ gap: 8, to: `${preferredSide} start` }}
            className={popoverPanelClass({ role: action.panelRole, size: action.panelSize })}
            focus={!isSubmenu}
            ref={setPanelElement}
            onMouseEnter={cancelHover}
            onMouseLeave={closeAfterHover}
          >
            {({ close }) => {
              // Inner before outer: each close focuses its own trigger before React
              // flushes the unmount, so closing outwards leaves focus on the control
              // that started the chain. The other order focuses a row that is about
              // to go away, and focus falls to the body.
              const dismiss = () => {
                close();
                onSelect();
              };

              return (
                <PanelSideContext.Provider value={openedSide}>
                  {panel({ close, dismiss })}
                </PanelSideContext.Provider>
              );
            }}
          </PopoverPanel>
        </>
      )}
    </Popover>
  );
});

PopoverMenuPanelItem.displayName = "PopoverMenuPanelItem";

import { PopoverButton as HeadlessPopoverButton } from "@headlessui/react";
import React, { forwardRef, type KeyboardEvent, useRef } from "react";

import { dropdownItemBrandClass } from "@/ui/components/dropdown/dropdownItemBrand";
import { Popover } from "@/ui/components/popover/Popover";
import { PopoverPanel } from "@/ui/components/popover/PopoverPanel";
import { popoverPanelClass } from "@/ui/components/popover/popoverPanelClass";
import { joinClasses } from "@/ui/utils/joinClasses";

import type { IPopoverMenuItemProps, IPopoverPanel } from "./PopoverMenu.types";
import { PopoverMenuItemContent } from "./PopoverMenuItemContent";
import { takeFocus } from "./takeFocus";
import { PanelSideContext, useSubmenu } from "./use_submenu/useSubmenu.hook";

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
>(
  (
    {
      action,
      disabled,
      hasFocus,
      panel,
      reservesBox,
      setPosition,
      tabIndex,
      onTakeFocus,
      onSelect,
    },
    ref,
  ) => {
    const isSubmenu = action.panelRole === "menu";
    const keepsPin = disabled && !!action.pin;
    const buttonRef = useRef<HTMLButtonElement | null>(null);
    const {
      hoverToggleRef,
      isOpen,
      cancelHover,
      toggleByHover,
      closeAfterHover,
      enterRow,
      leaveRow,
      preferredSide,
      pickRootSide,
      setPanelElement,
      openedSide,
    } = useSubmenu({ buttonRef });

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
                pickRootSide(event.currentTarget);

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
                const row = event.currentTarget;

                enterRow(row, () => {
                  // The open panel owns the focus; pulling it back to the row dismisses it.
                  if (isOpen()) {
                    return;
                  }

                  takeFocus({ row, onTakeFocus });

                  if (!disabled) {
                    toggleByHover();
                  }
                });
              }}
              onMouseLeave={leaveRow}
            >
              <PopoverMenuItemContent
                hasPanel
                reservesChevron
                action={action}
                reservesBox={reservesBox}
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
  },
);

PopoverMenuPanelItem.displayName = "PopoverMenuPanelItem";

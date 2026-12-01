import { PopoverButton as HeadlessPopoverButton } from "@headlessui/react";
import React, { forwardRef, type KeyboardEvent, useRef, useState } from "react";

import { dropdownItemBrandClass } from "@/ui/components/dropdown/dropdownItemBrand";
import { Icon } from "@/ui/components/icon/Icon";
import { Popover } from "@/ui/components/popover/Popover";
import { PopoverPanel } from "@/ui/components/popover/PopoverPanel";
import { popoverPanelClass } from "@/ui/components/popover/popoverPanelClass";
import { joinClasses } from "@/ui/utils/joinClasses";

import { PopoverMenu } from "./PopoverMenu";
import type { IMenuAction, IPopoverMenuItemProps } from "./PopoverMenu.types";
import { PopoverMenuItemContent } from "./PopoverMenuItemContent";
import { takeFocus } from "./takeFocus";
import { PanelSideContext, useSubmenu } from "./use_submenu/useSubmenu.hook";

/** The space between a row and the submenu beside it. */
const SUBMENU_GAP = 8;

type ISplitItemProps = Omit<IPopoverMenuItemProps, "reservesChevron"> & {
  /** Turns the row's action off, and its "…" with it. */
  disabled: boolean;
  /** The actions its "…" opens. */
  menu: NonNullable<IMenuAction["menu"]>;
};

/**
 * A row that runs its action, with a "…" at its end opening more actions as a submenu, such as a
 * view in a "+N more" menu, which opens the view, and whose "…" renames or deletes it.
 *
 * The row's own button is the menu's focus stop. Pointing at it only highlights it; pointing at
 * the "…" opens the submenu, as a submenu row does, and ArrowRight on the row opens it from the
 * keyboard. ArrowLeft or Escape in the submenu, or choosing an action, puts focus back on the row,
 * not on the "…", which isn't one of the menu's stops. The submenu is anchored to the "…", so on
 * the left it's pushed out by the row's width, to sit beside the row rather than over it.
 */
export const PopoverMenuSplitItem = forwardRef<HTMLButtonElement, ISplitItemProps>(
  ({ action, disabled, hasFocus, menu, setPosition, tabIndex, onTakeFocus, onSelect }, ref) => {
    const rowRef = useRef<HTMLButtonElement | null>(null);
    const moreRef = useRef<HTMLButtonElement | null>(null);
    const {
      hoverToggleRef,
      isOpen,
      cancelHover,
      toggleByHover,
      closeAfterHover,
      preferredSide,
      pickRootSide,
      setPanelElement,
      openedSide,
    } = useSubmenu({ buttonRef: moreRef });
    const [leftGap, setLeftGap] = useState(SUBMENU_GAP);

    return (
      <Popover className="nxm-dropdown-item-split">
        <button
          aria-current={action.isCurrent || undefined}
          aria-posinset={setPosition?.posInSet}
          aria-setsize={setPosition?.setSize}
          className={joinClasses(["nxm-dropdown-item", dropdownItemBrandClass(action.brand)], {
            "nxm-dropdown-item-focus": hasFocus,
            "nxm-dropdown-item-current": !!action.isCurrent,
          })}
          data-testid={action.testId}
          disabled={disabled}
          ref={(element) => {
            rowRef.current = element;

            if (typeof ref === "function") {
              ref(element);
            } else if (ref) {
              ref.current = element;
            }
          }}
          role="menuitem"
          tabIndex={tabIndex}
          type="button"
          onClick={() => {
            action.onClick?.();
            onSelect();
          }}
          onFocus={onTakeFocus}
          onKeyDown={(event: KeyboardEvent<HTMLButtonElement>) => {
            if (event.key !== "ArrowRight") {
              return;
            }

            event.preventDefault();
            moreRef.current?.click();
          }}
          onMouseEnter={(event) => takeFocus({ row: event.currentTarget, onTakeFocus })}
        >
          <PopoverMenuItemContent
            action={action}
            hasFocus={hasFocus}
            reservesChevron={false}
            onSelect={onSelect}
          />
        </button>

        <HeadlessPopoverButton
          aria-haspopup="menu"
          aria-label={menu.label}
          className="nxm-dropdown-item-more"
          disabled={disabled}
          ref={moreRef}
          tabIndex={-1}
          onClick={(event) => {
            pickRootSide(event.currentTarget);

            const row = event.currentTarget.parentElement;

            if (row) {
              const { left } = event.currentTarget.getBoundingClientRect();
              setLeftGap(left - row.getBoundingClientRect().left + SUBMENU_GAP);
            }

            if (isOpen() && !hoverToggleRef.current) {
              event.preventDefault();
            }
          }}
          onMouseEnter={() => {
            cancelHover();

            if (!isOpen()) {
              toggleByHover();
            }
          }}
          onMouseLeave={closeAfterHover}
        >
          <Icon name="more_horiz" size="none" />
        </HeadlessPopoverButton>

        <PopoverPanel
          anchor={{
            gap: preferredSide === "left" ? leftGap : SUBMENU_GAP,
            to: `${preferredSide} start`,
          }}
          className={popoverPanelClass({ role: "menu", size: "md" })}
          ref={setPanelElement}
          onMouseEnter={cancelHover}
          onMouseLeave={closeAfterHover}
        >
          {({ close }) => (
            <PanelSideContext.Provider value={openedSide}>
              <div
                className="contents"
                onKeyDown={(event) => {
                  if (event.key !== "Escape") {
                    return;
                  }

                  event.preventDefault();
                  event.stopPropagation();
                  close(rowRef);
                }}
              >
                <PopoverMenu
                  actions={menu.actions}
                  label={menu.label}
                  onClose={() => close(rowRef)}
                  onSelect={() => {
                    close(rowRef);
                    onSelect();
                  }}
                />
              </div>
            </PanelSideContext.Provider>
          )}
        </PopoverPanel>
      </Popover>
    );
  },
);

PopoverMenuSplitItem.displayName = "PopoverMenuSplitItem";

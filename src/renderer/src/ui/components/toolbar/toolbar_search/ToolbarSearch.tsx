import React, {
  forwardRef,
  type KeyboardEvent,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";

import { Input } from "@/ui/components/form/input/Input";
import { Icon } from "@/ui/components/icon/Icon";
import { ToolbarButton } from "@/ui/components/toolbar/ToolbarButton";
import { Tooltip } from "@/ui/components/tooltip/Tooltip";

interface IToolbarSearchProps {
  /** Names the button and the input. */
  label: string;
  /** The text searched for. */
  value: string;
  /** Takes the text as it's typed, and "" once it's cleared. */
  onChange: (value: string) => void;
  /** A `data-testid` for its button; its field gets the same with `-input`. */
  testId?: string;
  /** Searches on Enter, for a search that runs only when asked rather than as it's typed. */
  onSubmit?: () => void;
  /** An error, such as the text being too short, shown in a tooltip under the input. */
  errorMessage?: string;
  /** The most the input takes. */
  maxLength?: number;
  /** Told as focus leaves the input and its close button. */
  onBlur?: () => void;
  /** Whether it's open, for a caller that decides; unset, it opens and closes itself. */
  isOpen?: boolean;
  /** Asks the caller to open or close it, with `isOpen`. */
  onOpenChange?: (isOpen: boolean) => void;
}

/**
 * A toolbar's search: a button opening an input over what's beside it; Escape clears, then closes.
 * Given `isOpen`, its caller opens and closes it, told by Enter and by focus leaving the input and
 * its button. Its ref reaches the button.
 */
export const ToolbarSearch = forwardRef<HTMLButtonElement, IToolbarSearchProps>(
  (
    {
      label,
      value,
      onChange,
      testId,
      onSubmit,
      errorMessage,
      maxLength,
      onBlur,
      isOpen: isOpenProp,
      onOpenChange,
    },
    ref,
  ) => {
    const { t } = useTranslation();
    const [open, setOpen] = useState(value !== "");
    const inputRef = useRef<HTMLInputElement>(null);
    const buttonRef = useRef<HTMLButtonElement>(null);
    useImperativeHandle(ref, () => buttonRef.current as HTMLButtonElement);
    // where focus goes once it opens or closes, when the user did it, rather than a render
    const focusNext = useRef<"input" | "button">(undefined);

    const isControlled = isOpenProp !== undefined;
    const isOpen = isControlled ? isOpenProp : open || value !== "";
    const wasOpenRef = useRef(isOpen);
    const isPointerDownRef = useRef(false);

    useEffect(() => {
      const doc = buttonRef.current?.ownerDocument;

      if (!isOpen || !doc) {
        return undefined;
      }

      const press = () => {
        isPointerDownRef.current = true;
      };
      const release = () => {
        isPointerDownRef.current = false;
      };
      doc.addEventListener("pointerdown", press, true);
      doc.addEventListener("pointerup", release, true);
      doc.addEventListener("pointercancel", release, true);
      return () => {
        doc.removeEventListener("pointerdown", press, true);
        doc.removeEventListener("pointerup", release, true);
        doc.removeEventListener("pointercancel", release, true);
      };
    }, [isOpen]);

    useLayoutEffect(() => {
      const wasOpen = wasOpenRef.current;
      wasOpenRef.current = isOpen;

      if (focusNext.current) {
        (focusNext.current === "input" ? inputRef : buttonRef).current?.focus();
        focusNext.current = undefined;
        return;
      }

      if (isControlled && isOpen && !wasOpen) {
        inputRef.current?.focus();
      }
    }, [isOpen, isControlled]);

    useLayoutEffect(() => {
      if (
        !isControlled &&
        value === "" &&
        inputRef.current !== inputRef.current?.ownerDocument.activeElement
      ) {
        setOpen(false);
      }
    }, [value, isControlled]);

    const toggle = (next: boolean, focus?: "input" | "button") => {
      focusNext.current = focus;

      if (isControlled) {
        onOpenChange?.(next);
      } else {
        setOpen(next);
      }
    };

    /**
     * Tells of focus leaving the search, not the window or between the input and its button; after a
     * pointer press finishes or is cancelled, so a click that moved focus lands before the toolbar
     * changes, and not at all once focus is back in the search.
     */
    const leave = (to: EventTarget | null) => {
      const doc = inputRef.current?.ownerDocument;

      if (!doc?.hasFocus() || to === inputRef.current || to === buttonRef.current) {
        return;
      }

      const tell = () => {
        focusNext.current = undefined;
        onBlur?.();

        if (!isControlled && value === "") {
          toggle(false);
        }
      };

      if (!isPointerDownRef.current) {
        tell();
        return;
      }

      const finish = () => {
        doc.removeEventListener("pointerup", finish, true);
        doc.removeEventListener("pointercancel", finish, true);
        setTimeout(() => {
          const active = doc.activeElement;

          if (active !== inputRef.current && active !== buttonRef.current) {
            tell();
          }
        });
      };
      doc.addEventListener("pointerup", finish, true);
      doc.addEventListener("pointercancel", finish, true);
    };

    const close = (focus?: "button") => {
      onChange("");
      toggle(false, focus);
    };

    const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
      // An input method's Enter confirms what's being composed, not the search.
      if (event.key === "Enter" && onSubmit && !event.nativeEvent.isComposing) {
        event.preventDefault();

        if (isControlled) {
          focusNext.current = "button";
        }

        onSubmit();
        return;
      }

      if (event.key !== "Escape") {
        return;
      }

      // Its own, not the page's or a panel's around it.
      event.preventDefault();
      event.stopPropagation();

      if (value !== "") {
        onChange("");
      } else {
        close("button");
      }
    };

    return (
      <div className="nxm-toolbar-search">
        {isOpen && (
          <div className="nxm-toolbar-search-field">
            <Tooltip
              persistent
              content={errorMessage ?? ""}
              open={!!errorMessage}
              placement="bottom-start"
            >
              <div className="nxm-toolbar-search-box">
                <Icon className="nxm-input-icon" name="search" size="sm" />

                <Input
                  invalid={!!errorMessage}
                  aria-label={label}
                  data-testid={testId ? `${testId}-input` : undefined}
                  maxLength={maxLength}
                  placeholder={label}
                  ref={inputRef}
                  value={value}
                  onBlur={(event) => leave(event.relatedTarget)}
                  onChange={(event) => onChange(event.target.value)}
                  onKeyDown={onKeyDown}
                />
              </div>
            </Tooltip>
          </div>
        )}

        <ToolbarButton
          appearance="weak"
          aria-expanded={isOpen}
          brand="neutral"
          data-testid={testId}
          label={isOpen ? t("Clear search") : label}
          leftIcon={isOpen ? "close" : "search"}
          ref={buttonRef}
          onBlur={(event) => isOpen && leave(event.relatedTarget)}
          // Ahead of the input's blur, which would close it before this could.
          onMouseDown={(event) => isOpen && event.preventDefault()}
          onClick={() => (isOpen ? close("button") : toggle(true, "input"))}
        />
      </div>
    );
  },
);

ToolbarSearch.displayName = "ToolbarSearch";

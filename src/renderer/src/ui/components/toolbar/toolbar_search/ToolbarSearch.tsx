import React, { type KeyboardEvent, useLayoutEffect, useRef, useState } from "react";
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
  /** Told as focus leaves the input. */
  onBlur?: () => void;
}

/**
 * A toolbar's search: a button that shows an input to its left, focused, over whatever's
 * beside it, so the toolbar keeps its layout. Open, the button closes it, clearing the text;
 * Escape clears the text, then closes it; so does leaving it empty, or its text being emptied from
 * outside while focus is elsewhere. Open while it holds text.
 * Given `onSubmit`, Enter searches, for a search that runs only when asked; an `errorMessage`
 * shows in a tooltip under the input, so the toolbar doesn't move.
 */
export const ToolbarSearch = ({
  label,
  value,
  onChange,
  testId,
  onSubmit,
  errorMessage,
  maxLength,
  onBlur,
}: IToolbarSearchProps) => {
  const { t } = useTranslation();
  const [open, setOpen] = useState(value !== "");
  const inputRef = useRef<HTMLInputElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  // where focus goes once it opens or closes, when the user did it, rather than a render
  const focusNext = useRef<"input" | "button">(undefined);

  const isOpen = open || value !== "";

  useLayoutEffect(() => {
    if (focusNext.current === undefined) {
      return;
    }

    (focusNext.current === "input" ? inputRef : buttonRef).current?.focus();
    focusNext.current = undefined;
  }, [isOpen]);

  useLayoutEffect(() => {
    if (value === "" && inputRef.current !== inputRef.current?.ownerDocument.activeElement) {
      setOpen(false);
    }
  }, [value]);

  const toggle = (next: boolean, focus?: "input" | "button") => {
    focusNext.current = focus;
    setOpen(next);
  };

  const close = (focus?: "button") => {
    onChange("");
    toggle(false, focus);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    // An input method's Enter confirms what's being composed, not the search.
    if (event.key === "Enter" && onSubmit && !event.nativeEvent.isComposing) {
      event.preventDefault();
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
        <Tooltip
          persistent
          content={errorMessage ?? ""}
          open={!!errorMessage}
          placement="bottom-start"
        >
          <div className="nxm-toolbar-search-field">
            <Icon className="nxm-input-icon" name="search" size="sm" />

            <Input
              invalid={!!errorMessage}
              aria-label={label}
              data-testid={testId ? `${testId}-input` : undefined}
              maxLength={maxLength}
              placeholder={label}
              ref={inputRef}
              value={value}
              onBlur={() => {
                onBlur?.();

                if (value === "") {
                  toggle(false);
                }
              }}
              onChange={(event) => onChange(event.target.value)}
              onKeyDown={onKeyDown}
            />
          </div>
        </Tooltip>
      )}

      <ToolbarButton
        appearance="weak"
        aria-expanded={isOpen}
        brand="neutral"
        data-testid={testId}
        label={isOpen ? t("Close search") : label}
        leftIcon={isOpen ? "close" : "search"}
        ref={buttonRef}
        // Ahead of the input's blur, which would close it before this could.
        onMouseDown={(event) => isOpen && event.preventDefault()}
        onClick={() => (isOpen ? close("button") : toggle(true, "input"))}
      />
    </div>
  );
};

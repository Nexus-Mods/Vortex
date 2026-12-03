import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React, { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import { ToolbarSearch } from "./ToolbarSearch";

const Searchable = ({
  initial = "",
  onChange,
}: {
  initial?: string;
  onChange?: (value: string) => void;
}) => {
  const [value, setValue] = useState(initial);

  return (
    <>
      <ToolbarSearch
        label="Search"
        value={value}
        onChange={(next) => {
          setValue(next);
          onChange?.(next);
        }}
      />
      <button type="button">Elsewhere</button>
    </>
  );
};

const input = () => screen.queryByRole("textbox", { name: "Search" });
const button = () => screen.queryByRole("button", { name: "Search" });
const closeButton = () => screen.queryByRole("button", { expanded: true });

describe("ToolbarSearch", () => {
  it("slides out an input from its button, focused, the button becoming its close", async () => {
    render(<Searchable />);
    expect(input()).toBeNull();
    expect(button()).toHaveAttribute("aria-expanded", "false");

    await userEvent.click(button()!);

    expect(input()).toHaveFocus();
    expect(closeButton()).toHaveAttribute("aria-expanded", "true");
  });

  it("passes on what's typed", async () => {
    const onChange = vi.fn();
    render(<Searchable onChange={onChange} />);

    await userEvent.click(button()!);
    await userEvent.keyboard("abc");

    expect(onChange).toHaveBeenLastCalledWith("abc");
    expect(input()).toHaveValue("abc");
  });

  it("clears with Escape, then closes, back on its button", async () => {
    render(<Searchable />);

    await userEvent.click(button()!);
    await userEvent.keyboard("abc{Escape}");
    expect(input()).toHaveValue("");

    await userEvent.keyboard("{Escape}");
    expect(input()).toBeNull();
    expect(button()).toHaveFocus();
  });

  it("closes once left empty, but stays open while it holds text", async () => {
    render(<Searchable />);

    await userEvent.click(button()!);
    await userEvent.keyboard("abc");
    await userEvent.click(screen.getByRole("button", { name: "Elsewhere" }));
    expect(input()).toHaveValue("abc");

    await userEvent.clear(input()!);
    await userEvent.click(screen.getByRole("button", { name: "Elsewhere" }));
    expect(input()).toBeNull();
  });

  it("clears and closes from its close button, which keeps the focus", async () => {
    const onChange = vi.fn();
    render(<Searchable initial="abc" onChange={onChange} />);

    await userEvent.click(closeButton()!);

    expect(onChange).toHaveBeenLastCalledWith("");
    expect(input()).toBeNull();
    expect(button()).toHaveFocus();
  });

  it("closes from its close button while empty", async () => {
    render(<Searchable />);

    await userEvent.click(button()!);
    await userEvent.click(closeButton()!);

    expect(input()).toBeNull();
  });

  describe("searching on Enter", () => {
    const Submitting = ({
      onSubmit,
      onBlur,
      errorMessage,
    }: {
      /** Runs on Enter. */
      onSubmit?: () => void;
      /** Runs as focus leaves the input. */
      onBlur?: () => void;
      /** An error to show under the input. */
      errorMessage?: string;
    }) => {
      const [value, setValue] = useState("");

      return (
        <ToolbarSearch
          errorMessage={errorMessage}
          label="Search"
          maxLength={100}
          value={value}
          onBlur={onBlur}
          onChange={setValue}
          onSubmit={onSubmit}
        />
      );
    };

    it("runs onSubmit on Enter", async () => {
      const onSubmit = vi.fn<() => void>();
      render(<Submitting onSubmit={onSubmit} />);

      await userEvent.click(button() as HTMLElement);
      await userEvent.type(input() as HTMLElement, "skyui{Enter}");

      expect(onSubmit).toHaveBeenCalledOnce();
    });

    it("leaves Enter alone while an input method is composing", async () => {
      const onSubmit = vi.fn<() => void>();
      render(<Submitting onSubmit={onSubmit} />);
      await userEvent.click(button() as HTMLElement);

      fireEvent.keyDown(input() as HTMLElement, { key: "Enter", isComposing: true });

      expect(onSubmit).not.toHaveBeenCalled();
    });

    it("marks the input invalid and shows its error under it", async () => {
      render(<Submitting errorMessage="Too short" />);

      await userEvent.click(button() as HTMLElement);

      expect(input()).toHaveAttribute("aria-invalid", "true");
      expect(
        screen.getAllByRole("tooltip").some((tooltip) => tooltip.textContent === "Too short"),
      ).toBe(true);
    });

    it("tells the caller as focus leaves the input and its button, and caps its length", async () => {
      const onBlur = vi.fn<() => void>();
      render(<Submitting onBlur={onBlur} />);

      await userEvent.click(button() as HTMLElement);
      expect(input()).toHaveAttribute("maxlength", "100");
      await userEvent.type(input() as HTMLElement, "a");
      await userEvent.tab();
      await userEvent.tab();

      expect(onBlur).toHaveBeenCalledOnce();
    });
  });

  it("closes once its text is emptied from outside while focus is elsewhere", async () => {
    const Outside = () => {
      const [value, setValue] = useState("");

      return (
        <>
          <ToolbarSearch label="Search" value={value} onChange={setValue} />
          <button type="button" onClick={() => setValue("")}>
            Reset
          </button>
        </>
      );
    };
    render(<Outside />);
    await userEvent.click(button() as HTMLElement);
    await userEvent.type(input() as HTMLElement, "ab");

    await userEvent.click(screen.getByRole("button", { name: "Reset" }));

    expect(input()).toBeNull();
  });

  describe("controlled", () => {
    interface IControlledProps {
      /** The text to start with. */
      initial?: string;
      /** Whether it starts open. */
      initialOpen?: boolean;
      /** Runs on Enter. */
      onSubmit?: () => void;
      /** Runs as focus leaves the input. */
      onBlur?: () => void;
      /** Told when it asks to open or close. */
      onOpenChange?: (isOpen: boolean) => void;
      /** Closes it on Enter, as a caller showing the search as a chip does. */
      isClosedOnSubmit?: boolean;
    }

    /** A caller that decides when the search is open, with a button to open it from outside. */
    const Controlled = ({
      initial = "",
      initialOpen = false,
      onSubmit,
      onBlur,
      onOpenChange,
      isClosedOnSubmit,
    }: IControlledProps) => {
      const [value, setValue] = useState(initial);
      const [isOpen, setIsOpen] = useState(initialOpen);

      return (
        <>
          <ToolbarSearch
            isOpen={isOpen}
            label="Search"
            value={value}
            onBlur={onBlur}
            onChange={setValue}
            onOpenChange={(next) => {
              setIsOpen(next);
              onOpenChange?.(next);
            }}
            onSubmit={() => {
              onSubmit?.();

              if (isClosedOnSubmit) {
                setIsOpen(false);
              }
            }}
          />
          <button type="button" onClick={() => setIsOpen(true)}>
            Edit
          </button>
        </>
      );
    };

    it("stays closed with text in it while isOpen is false", () => {
      render(<Controlled initial="skyui" />);

      expect(input()).toBeNull();
    });

    it("asks to open from its button, and focuses the input once opened", async () => {
      const onOpenChange = vi.fn<(isOpen: boolean) => void>();
      render(<Controlled onOpenChange={onOpenChange} />);

      await userEvent.click(button() as HTMLElement);

      expect(onOpenChange).toHaveBeenCalledWith(true);
      expect(input()).toHaveFocus();
    });

    it("focuses the input when opened from outside", async () => {
      render(<Controlled initial="skyui" />);

      await userEvent.click(screen.getByRole("button", { name: "Edit" }));

      expect(input()).toHaveFocus();
      expect(input()).toHaveValue("skyui");
    });

    it("clears the text and asks to close on the second Escape", async () => {
      const onOpenChange = vi.fn<(isOpen: boolean) => void>();
      render(<Controlled initialOpen initial="skyui" onOpenChange={onOpenChange} />);
      act(() => (input() as HTMLElement).focus());

      await userEvent.keyboard("{Escape}");
      expect(input()).toHaveValue("");
      expect(onOpenChange).not.toHaveBeenCalled();

      await userEvent.keyboard("{Escape}");
      expect(onOpenChange).toHaveBeenCalledWith(false);
      expect(input()).toBeNull();
    });

    it("leaves closing to the caller on Enter and on blur", async () => {
      const onSubmit = vi.fn<() => void>();
      const onBlur = vi.fn<() => void>();
      const onOpenChange = vi.fn<(isOpen: boolean) => void>();
      render(
        <Controlled
          initialOpen
          initial="skyui"
          onBlur={onBlur}
          onOpenChange={onOpenChange}
          onSubmit={onSubmit}
        />,
      );
      act(() => (input() as HTMLElement).focus());

      await userEvent.keyboard("{Enter}");
      await userEvent.tab();
      await userEvent.tab();

      expect(onSubmit).toHaveBeenCalledOnce();
      expect(onBlur).toHaveBeenCalledOnce();
      expect(onOpenChange).not.toHaveBeenCalled();
      expect(input()).not.toBeNull();
    });

    it("tabs to its close button, open, and tells of the blur once focus leaves both", async () => {
      const onBlur = vi.fn<() => void>();
      render(<Controlled initialOpen initial="skyui" onBlur={onBlur} />);
      act(() => (input() as HTMLElement).focus());

      await userEvent.tab();

      expect(screen.getByRole("button", { expanded: true })).toHaveFocus();
      expect(onBlur).not.toHaveBeenCalled();

      await userEvent.tab({ shift: true });
      expect(input()).toHaveFocus();
      expect(onBlur).not.toHaveBeenCalled();

      await userEvent.tab();
      await userEvent.tab();

      expect(onBlur).toHaveBeenCalledOnce();
    });

    it("tells of no blur when focus leaves the window rather than the search", () => {
      const onBlur = vi.fn<() => void>();
      render(<Controlled initialOpen initial="skyui" onBlur={onBlur} />);
      act(() => (input() as HTMLElement).focus());
      const hasFocus = vi.spyOn(document, "hasFocus").mockReturnValue(false);

      act(() => (input() as HTMLElement).blur());

      expect(onBlur).not.toHaveBeenCalled();
      expect(input()).not.toBeNull();
      hasFocus.mockRestore();
    });

    it("waits for a pointer press to finish before telling of the blur, so its click lands", async () => {
      const onBlur = vi.fn<() => void>();
      render(<Controlled initialOpen initial="skyui" onBlur={onBlur} />);
      act(() => (input() as HTMLElement).focus());

      fireEvent.pointerDown(document.body);
      act(() => (input() as HTMLElement).blur());
      expect(onBlur).not.toHaveBeenCalled();

      fireEvent.pointerUp(document.body);

      await waitFor(() => expect(onBlur).toHaveBeenCalledOnce());
    });

    it("tells of the blur when the press that moved focus is cancelled, as a drag does", async () => {
      const onBlur = vi.fn<() => void>();
      render(<Controlled initialOpen initial="skyui" onBlur={onBlur} />);
      act(() => (input() as HTMLElement).focus());

      fireEvent.pointerDown(document.body);
      act(() => (input() as HTMLElement).blur());
      fireEvent.pointerCancel(document.body);

      await waitFor(() => expect(onBlur).toHaveBeenCalledOnce());
    });

    it("tells of no blur when focus is back in the search once the press finishes", async () => {
      const onBlur = vi.fn<() => void>();
      render(<Controlled initialOpen initial="skyui" onBlur={onBlur} />);
      act(() => (input() as HTMLElement).focus());

      fireEvent.pointerDown(document.body);
      act(() => (input() as HTMLElement).blur());
      act(() => (input() as HTMLElement).focus());
      fireEvent.pointerUp(document.body);
      await act(() => new Promise((resolve) => setTimeout(resolve)));

      fireEvent.pointerDown(input() as HTMLElement);
      fireEvent.pointerUp(input() as HTMLElement);
      await act(() => new Promise((resolve) => setTimeout(resolve)));

      expect(onBlur).not.toHaveBeenCalled();
      expect(input()).toHaveFocus();
    });

    it("moves focus to its button once Enter closes it", async () => {
      render(<Controlled initialOpen isClosedOnSubmit initial="skyui" />);
      act(() => (input() as HTMLElement).focus());

      await userEvent.keyboard("{Enter}");

      expect(input()).toBeNull();
      expect(button()).toHaveFocus();
    });
  });
});

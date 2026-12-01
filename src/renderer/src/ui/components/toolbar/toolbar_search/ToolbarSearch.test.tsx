import { fireEvent, render, screen } from "@testing-library/react";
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
const closeButton = () => screen.queryByRole("button", { name: "Close search" });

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

    it("tells the caller as focus leaves the input, and caps its length", async () => {
      const onBlur = vi.fn<() => void>();
      render(<Submitting onBlur={onBlur} />);

      await userEvent.click(button() as HTMLElement);
      expect(input()).toHaveAttribute("maxlength", "100");
      await userEvent.type(input() as HTMLElement, "a");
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
});

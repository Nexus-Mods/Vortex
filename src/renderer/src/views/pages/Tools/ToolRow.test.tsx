import { render, screen } from "@testing-library/react";
import React from "react";
import { describe, expect, it, vi } from "vitest";

import type { IStarterInfo } from "@/util/StarterInfo";

import { ToolRow, type ToolRowProps } from "./ToolRow";

// The real StarterInfo looks the tool's icon up on disk; the row falls back to a letter without one.
vi.mock("@/util/StarterInfo", () => ({ default: { getIconPath: () => undefined } }));

// --- Helpers ---

const starter = { id: "xedit", name: "xEdit", isGame: false } as IStarterInfo;

const renderRow = (props: Partial<ToolRowProps>) =>
  render(
    <ToolRow
      counter={0}
      isPinned={false}
      isPrimary={false}
      isRunning={false}
      isValid={true}
      starter={starter}
      onEdit={vi.fn()}
      onRemove={vi.fn()}
      onRun={vi.fn()}
      onSetPrimary={vi.fn()}
      onTogglePin={vi.fn()}
      {...props}
    />,
  );

/** The pin's icon, as the button with this name draws it. */
const pinIcon = (name: string) =>
  screen.getByRole("button", { name }).querySelector("[data-symbol]");

// --- Tests ---

describe("ToolRow", () => {
  // Filled while the tool is pinned; outlined and struck through while it isn't,
  // the same as the pins in the toolbar menus.
  it("draws a filled pin on a pinned tool", () => {
    renderRow({ isPinned: true });

    expect(pinIcon("Unpin tool")).toHaveAttribute("data-symbol", "keep");
    expect(pinIcon("Unpin tool")).toHaveStyle({ fontVariationSettings: '"FILL" 1' });
  });

  it("draws an outlined, struck-through pin on a tool that is not pinned", () => {
    renderRow({ isPinned: false });

    expect(pinIcon("Pin tool")).toHaveAttribute("data-symbol", "keep_off");
    expect(pinIcon("Pin tool")).toHaveStyle({ fontVariationSettings: '"FILL" 0' });
  });
});

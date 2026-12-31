import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React from "react";
import { describe, expect, it } from "vitest";

import { Picker } from "@/ui/components/picker/Picker";
import { PopoverPanelGroup } from "@/ui/components/popover/PopoverPanelGroup";
import { PopoverPanelGroupItem } from "@/ui/components/popover/PopoverPanelGroupItem";

import { type IToolbarPanelHandle, ToolbarPanelButton } from "./ToolbarPanelButton";

// --- Helpers ---

/** The display options panel, whose "Display as" row holds a nested picker. */
const displayOptions = () => (
  <PopoverPanelGroup>
    <PopoverPanelGroupItem passive label="Display as">
      <Picker<string>
        button={{ leftIcon: { name: "grid_view", filled: true }, size: "sm" }}
        options={[
          { label: "Grid", value: "small", icon: { name: "grid_view", filled: true } },
          { label: "List", value: "list", icon: { name: "view_list", filled: true } },
        ]}
        value="small"
        onChange={() => {}}
      />
    </PopoverPanelGroupItem>
  </PopoverPanelGroup>
);

const openPanel = async () => {
  render(<ToolbarPanelButton label="Display options" leftIcon="tune" panel={displayOptions} />);

  await userEvent.click(screen.getByRole("button", { name: "Display options" }));
  await waitFor(() => expect(screen.getByText("Display as")).toBeInTheDocument());
};

const panelRow = () => screen.queryByText("Display as");

/**
 * The picker's own trigger, which sits inside the panel and shows the selection. Named by the
 * row's label, then itself: "Display as Grid" in a browser, but jsdom drops the self-reference.
 */
const picker = () => screen.getByRole("button", { name: /Display as/ });

// --- Tests ---

describe("ToolbarPanelButton", () => {
  it("opens a menu in the dropdown size it's given", async () => {
    render(
      <ToolbarPanelButton
        label="Tags"
        leftIcon="sell"
        panel={() => <div data-testid="tags" />}
        panelRole="menu"
        panelSize="lg"
      />,
    );

    await userEvent.click(screen.getByRole("button", { name: "Tags" }));

    expect(screen.getByTestId("tags").closest(".nxm-popover-panel")).toHaveClass(
      "nxm-popover-panel-dropdown",
      "nxm-popover-panel-dropdown-lg",
    );
  });

  it("opens its panel", async () => {
    await openPanel();

    expect(panelRow()).toBeInTheDocument();
  });

  // The panel used to close on any focus leaving it, which is what a nested control
  // opening its own floating list looks like.
  it("stays open when a control inside it opens its own list", async () => {
    await openPanel();

    await userEvent.click(picker());

    expect(panelRow()).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("option", { name: /List/ })).toBeInTheDocument());
  });

  it("takes focus as it opens, so the keyboard lands in the panel", async () => {
    await openPanel();

    await waitFor(() =>
      expect(document.activeElement).toHaveClass("nxm-popover-panel-controls", { exact: false }),
    );
  });

  it("still closes on Escape", async () => {
    await openPanel();

    await userEvent.keyboard("{Escape}");

    await waitFor(() => expect(panelRow()).not.toBeInTheDocument());
  });

  it("opens its panel from its handle, and leaves it open if it already is", async () => {
    const handle = React.createRef<IToolbarPanelHandle>();
    render(
      <ToolbarPanelButton
        handle={handle}
        label="Display options"
        leftIcon="tune"
        panel={displayOptions}
      />,
    );

    act(() => handle.current?.open());
    await waitFor(() => expect(panelRow()).toBeInTheDocument());

    act(() => handle.current?.open());
    expect(panelRow()).toBeInTheDocument();
  });
});

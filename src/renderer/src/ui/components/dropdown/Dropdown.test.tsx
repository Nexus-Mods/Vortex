import { MenuButton } from "@headlessui/react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React from "react";
import { describe, it, expect, vi } from "vitest";

import type { IDropdownSize } from "@/ui/components/popover/popoverPanelClass";

import { Dropdown } from "./Dropdown";
import { DropdownDivider } from "./DropdownDivider";
import { DropdownItem } from "./DropdownItem";
import { DropdownItems } from "./DropdownItems";

// --- Helpers ---

const renderSized = (size?: IDropdownSize) =>
  render(
    <Dropdown>
      <MenuButton>Options</MenuButton>

      <DropdownItems size={size}>
        <DropdownItem onClick={() => undefined}>Edit</DropdownItem>
      </DropdownItems>
    </Dropdown>,
  );

const renderComponent = () => {
  const onEdit = vi.fn();

  render(
    <Dropdown>
      <MenuButton>Options</MenuButton>

      <DropdownItems>
        <DropdownItem onClick={onEdit}>Edit</DropdownItem>

        <DropdownItem disabled={true}>Disabled</DropdownItem>

        <DropdownDivider />

        <DropdownItem brand="danger" onClick={() => undefined}>
          Delete
        </DropdownItem>
      </DropdownItems>
    </Dropdown>,
  );

  return { onEdit, trigger: screen.getByRole("button", { name: "Options" }) };
};

// --- Tests ---

describe("Dropdown", () => {
  it("applies the nxm-dropdown class to the wrapper", () => {
    renderComponent();
    expect(document.querySelector(".nxm-dropdown")).toBeInTheDocument();
  });

  it("renders the trigger button", () => {
    const { trigger } = renderComponent();
    expect(trigger).toBeInTheDocument();
  });

  it("does not show the menu items until opened", () => {
    renderComponent();
    expect(screen.queryByText("Edit")).not.toBeInTheDocument();
  });

  it("reveals the menu items when the trigger is clicked", async () => {
    const { trigger } = renderComponent();
    await userEvent.click(trigger);
    expect(screen.getByText("Edit")).toBeInTheDocument();
    expect(screen.getByText("Delete")).toBeInTheDocument();
  });

  it("renders a divider as a separator when open", async () => {
    const { trigger } = renderComponent();
    await userEvent.click(trigger);
    expect(screen.getByRole("separator")).toBeInTheDocument();
  });

  it("calls the item's onClick when selected", async () => {
    const { onEdit, trigger } = renderComponent();
    await userEvent.click(trigger);
    await userEvent.click(screen.getByRole("menuitem", { name: "Edit" }));
    expect(onEdit).toHaveBeenCalledOnce();
  });

  it("disables a disabled item", async () => {
    const { trigger } = renderComponent();
    await userEvent.click(trigger);
    expect(screen.getByRole("menuitem", { name: "Disabled" })).toBeDisabled();
  });

  it("brands an item that asks for it", async () => {
    const { trigger } = renderComponent();
    await userEvent.click(trigger);

    expect(screen.getByRole("menuitem", { name: "Delete" })).toHaveClass(
      "nxm-dropdown-item-danger",
    );
  });

  it("leaves an item alone when it asks for no brand", async () => {
    const { trigger } = renderComponent();
    await userEvent.click(trigger);

    expect(screen.getByRole("menuitem", { name: "Edit" }).className).not.toMatch(
      /nxm-dropdown-item-(primary|info|neutral|success|danger|premium)/,
    );
  });

  it.each([
    [undefined, false, false],
    ["md" as const, true, false],
    ["lg" as const, false, true],
  ])("is the %s size", async (size, isMedium, isLarge) => {
    renderSized(size);

    await userEvent.click(screen.getByRole("button", { name: "Options" }));

    const items = screen.getByRole("menu");
    expect(items).toHaveClass("nxm-dropdown-items");
    expect(items.classList.contains("nxm-dropdown-items-md")).toBe(isMedium);
    expect(items.classList.contains("nxm-dropdown-items-lg")).toBe(isLarge);
  });
});

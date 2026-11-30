import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React from "react";
import { describe, expect, it, vi } from "vitest";

import { FilterChip } from "./FilterChip";

describe("FilterChip", () => {
  it("takes its filter off from its ×", async () => {
    const onRemove = vi.fn();
    render(
      <FilterChip
        icon="toggle_on"
        label="Enabled"
        panel={() => <div />}
        removeLabel="Clear"
        testId="chip"
        onRemove={onRemove}
      />,
    );

    await userEvent.click(screen.getByTestId("chip-remove"));

    expect(onRemove).toHaveBeenCalledOnce();
  });

  it.each([
    [undefined, false],
    ["lg" as const, true],
  ])("opens its choices in a %s dropdown", async (panelSize, isLarge) => {
    render(
      <FilterChip
        icon="sell"
        label="3 tags"
        panel={() => <div data-testid="choices" />}
        panelSize={panelSize}
        removeLabel="Clear"
        onRemove={() => {}}
      />,
    );

    await userEvent.click(screen.getByRole("button", { name: "3 tags" }));

    const panel = screen.getByTestId("choices").closest(".nxm-popover-panel");
    expect(panel).toHaveClass("nxm-popover-panel-dropdown");
    expect(panel?.classList.contains("nxm-popover-panel-dropdown-lg")).toBe(isLarge);
  });
});

import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React from "react";
import { describe, expect, it, vi } from "vitest";

import type { ModsTableStatus } from "../../util/mods_table_filters/modsTableFilters";
import { ModsTableStatusMenu } from "./ModsTableStatusMenu";

const renderMenu = (status: ModsTableStatus[], onReset?: () => void) => {
  const onChange = vi.fn<(status: ModsTableStatus[]) => void>();
  render(
    <ModsTableStatusMenu
      status={status}
      onChange={onChange}
      reset={onReset && { label: "Reset", onReset }}
      onSelect={vi.fn()}
    />,
  );
  return onChange;
};

const ROW = "mods-table-status-";

/** A status's row. */
const row = (status: ModsTableStatus) => screen.getByTestId(`${ROW}${status}`);

/** The rows' statuses, in order. */
const rowStatuses = () =>
  screen
    .getAllByRole("menuitemcheckbox")
    .map((each) => each.getAttribute("data-testid")?.slice(ROW.length));

describe("ModsTableStatusMenu", () => {
  it("ticks the statuses filtered to", () => {
    renderMenu(["disabled"]);

    expect(row("disabled")).toHaveAttribute("aria-checked", "true");
    expect(row("enabled")).toHaveAttribute("aria-checked", "false");
  });

  it("puts the statuses ticked when it opened at the top", () => {
    renderMenu(["disabled"]);

    expect(rowStatuses()).toEqual(["disabled", "enabled", "uninstalled"]);
  });

  it("shows the box of a status not ticked when it opened only on hover", () => {
    renderMenu(["disabled"]);

    expect(row("enabled")).toHaveAttribute("data-shows-box-on-hover");
    expect(row("disabled")).not.toHaveAttribute("data-shows-box-on-hover");
  });

  it("toggles a status, keeping the statuses in their own order", async () => {
    const onChange = renderMenu(["disabled"]);

    await userEvent.click(row("enabled"));
    expect(onChange).toHaveBeenLastCalledWith(["enabled", "disabled"]);

    await userEvent.click(row("disabled"));
    expect(onChange).toHaveBeenLastCalledWith([]);
  });

  it("offers a reset only when given one", () => {
    renderMenu(["disabled"]);
    expect(screen.queryByTestId("filter-menu-reset")).toBeNull();
  });
});

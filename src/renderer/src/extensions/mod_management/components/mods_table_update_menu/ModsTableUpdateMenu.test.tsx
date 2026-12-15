import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React from "react";
import { describe, expect, it, vi } from "vitest";

import type { ModsTableUpdateStatus } from "@/extensions/mod_management/util/mods_table_filters/modsTableFilters";

import { ModsTableUpdateMenu } from "./ModsTableUpdateMenu";

const renderMenu = (update: ModsTableUpdateStatus, onReset?: () => void) => {
  const onChange = vi.fn<(update: ModsTableUpdateStatus) => void>();
  const onSelect = vi.fn();
  render(
    <ModsTableUpdateMenu
      update={update}
      onChange={onChange}
      reset={onReset && { label: "Reset", onReset }}
      onSelect={onSelect}
    />,
  );
  return { onChange, onSelect };
};

const rows = () => screen.getAllByRole("menuitemradio");

describe("ModsTableUpdateMenu", () => {
  it("checks the update status picked, and only that one", () => {
    renderMenu("available");

    expect(rows().map((row) => row.getAttribute("aria-checked"))).toEqual([
      "false",
      "true",
      "false",
    ]);
  });

  it("picks another update status, closing the menu", async () => {
    const { onChange, onSelect } = renderMenu("all");

    await userEvent.click(rows()[2]);

    expect(onChange).toHaveBeenCalledWith("current");
    expect(onSelect).toHaveBeenCalled();
  });

  it("offers a reset only when given one", () => {
    renderMenu("current");
    expect(screen.queryByTestId("filter-menu-reset")).toBeNull();
  });

  it("puts the update status back from its reset", async () => {
    const onReset = vi.fn();
    renderMenu("current", onReset);

    await userEvent.click(screen.getByTestId("filter-menu-reset"));

    expect(onReset).toHaveBeenCalled();
  });
});

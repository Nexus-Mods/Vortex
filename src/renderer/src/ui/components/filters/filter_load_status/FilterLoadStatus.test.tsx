import { render, screen } from "@testing-library/react";
import React from "react";
import { describe, expect, it } from "vitest";

import { FilterLoadStatus } from "./FilterLoadStatus";

describe("FilterLoadStatus", () => {
  it("shows a spinner while the choices load", () => {
    render(<FilterLoadStatus label="Loading" status="loading" />);

    const row = screen.getByRole("status");
    expect(row).toHaveAttribute("data-status", "loading");
    expect(row.querySelector(".animate-spin")).not.toBeNull();
  });

  it("shows no spinner once they've failed to", () => {
    render(<FilterLoadStatus label="Failed" status="error" />);

    const row = screen.getByRole("status");
    expect(row).toHaveAttribute("data-status", "error");
    expect(row.querySelector(".animate-spin")).toBeNull();
  });
});

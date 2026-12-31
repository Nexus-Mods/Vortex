import { render, screen } from "@testing-library/react";
import React from "react";
import { describe, expect, it } from "vitest";

import { FilterNoMatches } from "./FilterNoMatches";

describe("FilterNoMatches", () => {
  it("is announced as it appears", () => {
    render(<FilterNoMatches label="No matches" />);

    expect(screen.getByRole("status")).toBe(screen.getByTestId("filter-no-matches"));
  });
});

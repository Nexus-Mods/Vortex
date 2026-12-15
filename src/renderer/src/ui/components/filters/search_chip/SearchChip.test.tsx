import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React from "react";
import { describe, expect, it, vi } from "vitest";

import { SearchChip } from "./SearchChip";

const LONG = "a very long search term that runs well past the chip's width";

interface IRenderChipOptions {
  /** What was searched for. */
  term?: string;
  /** Reopens the search. */
  onEdit?: () => void;
  /** Clears the search. */
  onRemove?: () => void;
}

const renderChip = ({
  term = "skyui",
  onEdit = vi.fn<() => void>(),
  onRemove = vi.fn<() => void>(),
}: IRenderChipOptions = {}) =>
  render(
    <SearchChip
      editLabel={`Edit search: ${term}`}
      removeLabel="Clear search"
      term={term}
      testId="search-chip"
      onEdit={onEdit}
      onRemove={onRemove}
    />,
  );

describe("SearchChip", () => {
  it("shows the term with the search icon", () => {
    renderChip();

    expect(screen.getByTestId("search-chip")).toHaveTextContent("skyui");
    expect(screen.getByTestId("search-chip").querySelector(".nxm-icon")).not.toBeNull();
  });

  it("names itself with the whole term, however long", () => {
    renderChip({ term: LONG });

    expect(screen.getByTestId("search-chip")).toHaveAccessibleName(`Edit search: ${LONG}`);
  });

  it("reopens the search from the chip", async () => {
    const onEdit = vi.fn<() => void>();
    const onRemove = vi.fn<() => void>();
    renderChip({ onEdit, onRemove });

    await userEvent.click(screen.getByTestId("search-chip"));

    expect(onEdit).toHaveBeenCalledOnce();
    expect(onRemove).not.toHaveBeenCalled();
  });

  it("clears the search from its ×", async () => {
    const onEdit = vi.fn<() => void>();
    const onRemove = vi.fn<() => void>();
    renderChip({ onEdit, onRemove });

    await userEvent.click(screen.getByTestId("search-chip-remove"));

    expect(onRemove).toHaveBeenCalledOnce();
    expect(onEdit).not.toHaveBeenCalled();
  });
});

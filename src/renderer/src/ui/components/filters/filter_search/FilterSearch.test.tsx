import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React, { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import { Popover } from "@/ui/components/popover/Popover";
import { PopoverMenu } from "@/ui/components/popover/popover_menu/PopoverMenu";
import { PopoverButton } from "@/ui/components/popover/PopoverButton";
import { PopoverPanel } from "@/ui/components/popover/PopoverPanel";

import { FilterSearch } from "./FilterSearch";

const Searchable = ({ onChange }: { onChange?: (value: string) => void }) => {
  const [query, setQuery] = useState("");

  return (
    <Popover>
      <PopoverButton>Tags</PopoverButton>

      <PopoverPanel className="nxm-popover-panel-dropdown">
        {({ close }) => (
          <>
            <FilterSearch
              label="Filter tags"
              placeholder="Type to filter…"
              value={query}
              onChange={(value) => {
                setQuery(value);
                onChange?.(value);
              }}
            />

            <PopoverMenu
              actions={[
                [
                  { label: "Armour", selected: false, onClick: () => {} },
                  { label: "Combat", selected: false, onClick: () => {} },
                ],
              ]}
              autoFocus={false}
              label="Tags"
              onSelect={close}
            />
          </>
        )}
      </PopoverPanel>
    </Popover>
  );
};

const open = async (onChange?: (value: string) => void) => {
  render(<Searchable onChange={onChange} />);
  await userEvent.click(screen.getByRole("button", { name: "Tags" }));
};

describe("FilterSearch", () => {
  it("takes focus as the menu opens, rather than the menu's first row", async () => {
    await open();

    expect(screen.getByTestId("filter-search")).toHaveFocus();
  });

  it("hands on what's typed", async () => {
    const onChange = vi.fn<(value: string) => void>();
    await open(onChange);

    await userEvent.keyboard("arm");

    expect(onChange).toHaveBeenLastCalledWith("arm");
    expect(screen.getByTestId("filter-search")).toHaveValue("arm");
  });

  it("moves on to the menu's first row on ArrowDown", async () => {
    await open();

    await userEvent.keyboard("{ArrowDown}");

    expect(screen.getAllByRole("menuitemcheckbox")[0]).toHaveFocus();
  });

  it("draws its focus ring inside itself, where the panel can't cut it off", async () => {
    await open();

    expect(screen.getByTestId("filter-search")).toHaveClass("focus-ring-inset");
  });

  it("is named for screen readers", async () => {
    await open();

    expect(screen.getByTestId("filter-search")).toHaveAccessibleName("Filter tags");
  });
});

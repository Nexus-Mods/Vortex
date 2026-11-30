import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React, { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import { Popover } from "@/ui/components/popover/Popover";
import { PopoverMenu } from "@/ui/components/popover/popover_menu/PopoverMenu";
import type { IPopoverPanel } from "@/ui/components/popover/popover_menu/PopoverMenu.types";
import { PopoverButton } from "@/ui/components/popover/PopoverButton";
import { PopoverPanel } from "@/ui/components/popover/PopoverPanel";

import { FilterMenu } from "../filter_menu/FilterMenu";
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

/** A filter's choices with its search, as a submenu: its own filter text, and a way back. */
const TagsPanel = ({ close, dismiss }: { close: () => void; dismiss: () => void }) => {
  const [query, setQuery] = useState("");

  return (
    <>
      <FilterSearch
        label="Filter tags"
        placeholder="Type to filter…"
        value={query}
        onChange={setQuery}
      />

      <PopoverMenu
        actions={[[{ label: "Armour", selected: false, onClick: () => {} }]]}
        autoFocus={false}
        label="Tags"
        onClose={close}
        onSelect={dismiss}
      />
    </>
  );
};

const tagsPanel: IPopoverPanel = (props) => <TagsPanel {...props} />;

/** A filter button's menu, whose one row opens the tags as a submenu. */
const Nested = () => (
  <Popover>
    <PopoverButton>Filters</PopoverButton>

    <PopoverPanel className="nxm-popover-panel-dropdown">
      {({ close }) => (
        <FilterMenu
          comingSoon="soon"
          items={[{ label: "Tags", icon: "sell", panel: tagsPanel }]}
          label="Filters"
          onSelect={close}
        />
      )}
    </PopoverPanel>
  </Popover>
);

describe("FilterSearch", () => {
  it("takes focus as the menu opens, rather than the menu's first row", async () => {
    await open();

    expect(screen.getByTestId("filter-search")).toHaveFocus();
  });

  it("leaves every row unhighlighted while it has focus", async () => {
    await open();

    for (const row of screen.getAllByRole("menuitemcheckbox")) {
      expect(row).not.toHaveClass("nxm-dropdown-item-focus");
    }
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

  it("keeps focus as a row is hovered, highlighting the row", async () => {
    await open();
    const row = screen.getAllByRole("menuitemcheckbox")[1];

    await userEvent.hover(row);

    expect(screen.getByTestId("filter-search")).toHaveFocus();
    expect(row).toHaveClass("nxm-dropdown-item-focus");
  });

  it("is named for screen readers", async () => {
    await open();

    expect(screen.getByTestId("filter-search")).toHaveAccessibleName("Filter tags");
  });

  it("takes focus in a submenu without closing the menu it opened from", async () => {
    render(<Nested />);
    await userEvent.click(screen.getByRole("button", { name: "Filters" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Tags" }));

    await waitFor(() => expect(screen.getByTestId("filter-search")).toHaveFocus());
    expect(screen.getByRole("menu", { name: "Filters" })).toBeInTheDocument();
    expect(screen.getByRole("menu", { name: "Tags" })).toBeInTheDocument();
  });
});

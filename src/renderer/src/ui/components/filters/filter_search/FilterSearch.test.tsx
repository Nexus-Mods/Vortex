import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React, { useRef, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Popover } from "@/ui/components/popover/Popover";
import {
  type IPopoverMenuHandle,
  PopoverMenu,
} from "@/ui/components/popover/popover_menu/PopoverMenu";
import type { IMenuAction } from "@/ui/components/popover/popover_menu/PopoverMenu.types";
import type { IPopoverPanel } from "@/ui/components/popover/popover_menu/PopoverMenu.types";
import { PopoverButton } from "@/ui/components/popover/PopoverButton";
import { PopoverPanel } from "@/ui/components/popover/PopoverPanel";

import { FilterMenu } from "../filter_menu/FilterMenu";
import { FilterSearch } from "./FilterSearch";

const ROWS: IMenuAction[] = [
  { label: "Armour", selected: false, onClick: () => {} },
  { label: "Combat", selected: false, onClick: () => {} },
];

interface ISearchableProps {
  /** Takes what's typed. */
  onChange?: (value: string) => void;
  /** The menu's rows. */
  rows?: IMenuAction[];
}

const Searchable = ({ onChange, rows = ROWS }: ISearchableProps) => {
  const [query, setQuery] = useState("");
  const menuHandleRef = useRef<IPopoverMenuHandle>(null);

  return (
    <Popover>
      <PopoverButton>Tags</PopoverButton>

      <PopoverPanel className="nxm-popover-panel-dropdown">
        {({ close }) => (
          <>
            <FilterSearch
              label="Filter tags"
              menuHandleRef={menuHandleRef}
              placeholder="Type to filter…"
              value={query}
              onChange={(value) => {
                setQuery(value);
                onChange?.(value);
              }}
            />

            <PopoverMenu
              actions={[rows]}
              autoFocus={false}
              handleRef={menuHandleRef}
              label="Tags"
              onSelect={close}
            />
          </>
        )}
      </PopoverPanel>
    </Popover>
  );
};

const open = async ({ onChange, rows }: ISearchableProps = {}) => {
  render(<Searchable rows={rows} onChange={onChange} />);
  await userEvent.click(screen.getByRole("button", { name: "Tags" }));
};

/** A filter's choices with its search, as a submenu: its own filter text, and a way back. */
const TagsPanel = ({ close, dismiss }: { close: () => void; dismiss: () => void }) => {
  const [query, setQuery] = useState("");
  const menuHandleRef = useRef<IPopoverMenuHandle>(null);

  return (
    <>
      <FilterSearch
        label="Filter tags"
        menuHandleRef={menuHandleRef}
        placeholder="Type to filter…"
        value={query}
        onChange={setQuery}
      />

      <PopoverMenu
        actions={[[{ label: "Armour", selected: false, onClick: () => {} }]]}
        autoFocus={false}
        handleRef={menuHandleRef}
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
          items={[{ id: "tags", label: "Tags", icon: "sell", panel: tagsPanel }]}
          label="Filters"
          onSelect={close}
        />
      )}
    </PopoverPanel>
  </Popover>
);

describe("FilterSearch", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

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
    await open({ onChange });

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

  it("skips a first row that can't take focus on ArrowDown", async () => {
    await open({ rows: [{ ...ROWS[0], disabled: true }, ROWS[1]] });

    await userEvent.keyboard("{ArrowDown}");

    expect(screen.getAllByRole("menuitemcheckbox")[1]).toHaveFocus();
  });

  it("lets a hovered row take focus once the keyboard has moved on to the rows", async () => {
    await open();
    await userEvent.keyboard("{ArrowDown}");
    const row = screen.getAllByRole("menuitemcheckbox")[1];

    await userEvent.hover(row);

    expect(row).toHaveFocus();
  });

  it("moves on to the menu's last row on ArrowUp", async () => {
    await open();

    await userEvent.keyboard("{ArrowUp}");

    const rows = screen.getAllByRole("menuitemcheckbox");
    expect(rows[rows.length - 1]).toHaveFocus();
  });

  it("moves on to the row before the one hovered while typing on ArrowUp", async () => {
    await open({ rows: [...ROWS, { label: "Dungeons", selected: false, onClick: () => {} }] });
    const rows = screen.getAllByRole("menuitemcheckbox");
    await userEvent.hover(rows[1]);

    await userEvent.keyboard("{ArrowUp}");

    expect(rows[0]).toHaveFocus();
  });

  it("moves on to the row after the one hovered while typing on ArrowDown", async () => {
    await open({ rows: [...ROWS, { label: "Dungeons", selected: false, onClick: () => {} }] });
    const rows = screen.getAllByRole("menuitemcheckbox");
    await userEvent.hover(rows[1]);

    await userEvent.keyboard("{ArrowDown}");

    expect(rows[2]).toHaveFocus();
  });

  it("keeps focus as a row is clicked, so typing carries on", async () => {
    const onClick = vi.fn<() => void>();
    await open({ rows: [{ label: "Armour", selected: false, onClick }, ROWS[1]] });

    await userEvent.click(screen.getAllByRole("menuitemcheckbox")[0]);

    expect(onClick).toHaveBeenCalledOnce();
    expect(screen.getByTestId("filter-search")).toHaveFocus();
  });

  it("drops the highlight as the pointer leaves the menu while typing", async () => {
    await open();
    const row = screen.getAllByRole("menuitemcheckbox")[1];
    await userEvent.hover(row);

    await userEvent.unhover(screen.getByRole("menu", { name: "Tags" }));

    expect(row).not.toHaveClass("nxm-dropdown-item-focus");
  });

  it("holds the panel's height while anything's typed", async () => {
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(320);
    await open();
    const panel = screen.getByTestId("filter-search").closest<HTMLElement>(".nxm-popover-panel");

    await userEvent.keyboard("zzz");
    expect(panel).toHaveStyle({ minHeight: "320px" });

    await userEvent.clear(screen.getByTestId("filter-search"));
    expect(panel?.style.minHeight).toBe("");
  });

  it("goes back to the search on ArrowUp from the first row", async () => {
    await open();
    await userEvent.keyboard("{ArrowDown}");
    expect(screen.getAllByRole("menuitemcheckbox")[0]).toHaveFocus();

    await userEvent.keyboard("{ArrowUp}");

    expect(screen.getByTestId("filter-search")).toHaveFocus();
  });

  it("releases the panel's height when the search is cleared from outside", async () => {
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(320);
    const Resettable = () => {
      const [query, setQuery] = useState("");
      const menuHandleRef = useRef<IPopoverMenuHandle>(null);

      return (
        <Popover>
          <PopoverButton>Tags</PopoverButton>

          <PopoverPanel className="nxm-popover-panel-dropdown">
            <FilterSearch
              label="Filter tags"
              menuHandleRef={menuHandleRef}
              placeholder="Type to filter…"
              value={query}
              onChange={setQuery}
            />

            <button data-testid="reset" type="button" onClick={() => setQuery("")} />
          </PopoverPanel>
        </Popover>
      );
    };
    render(<Resettable />);
    await userEvent.click(screen.getByRole("button", { name: "Tags" }));
    await userEvent.keyboard("zzz");
    const panel = screen.getByTestId("filter-search").closest<HTMLElement>(".nxm-popover-panel");
    expect(panel).toHaveStyle({ minHeight: "320px" });

    await userEvent.click(screen.getByTestId("reset"));

    expect(panel?.style.minHeight).toBe("");
  });

  it("is named for screen readers", async () => {
    await open();

    expect(screen.getByTestId("filter-search")).toHaveAccessibleName("Filter tags");
  });

  it("keeps its submenu open as the pointer leaves it while typing", async () => {
    render(<Nested />);
    await userEvent.click(screen.getByRole("button", { name: "Filters" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Tags" }));
    await waitFor(() => expect(screen.getByTestId("filter-search")).toHaveFocus());
    const tags = screen.getByRole("menu", { name: "Tags" });
    await userEvent.hover(tags);

    await userEvent.unhover(tags);
    await new Promise((resolve) => setTimeout(resolve, 200));

    expect(screen.getByRole("menu", { name: "Tags" })).toBeInTheDocument();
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

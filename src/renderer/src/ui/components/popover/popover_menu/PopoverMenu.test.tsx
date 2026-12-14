import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Popover } from "../Popover";
import { PopoverButton } from "../PopoverButton";
import { PopoverPanel } from "../PopoverPanel";
import { PopoverMenu } from "./PopoverMenu";
import type { IMenuAction } from "./PopoverMenu.types";

// --- Helpers ---

/** A menu hung off a trigger, the way both the header and the toolbar overflow use it. */
const renderMenu = (actions: IMenuAction[][]) => {
  render(
    <Popover>
      <PopoverButton>Account</PopoverButton>

      <PopoverPanel className="nxm-popover-panel-dropdown">
        {({ close }) => <PopoverMenu actions={actions} label="Account" onSelect={close} />}
      </PopoverPanel>
    </Popover>,
  );

  return { trigger: screen.getByRole("button", { name: "Account" }) };
};

const openMenu = async (actions: IMenuAction[][]) => {
  const { trigger } = renderMenu(actions);
  await userEvent.click(trigger);

  return { trigger };
};

const plainAction = (label: string, onClick = () => {}): IMenuAction => ({
  icon: { path: "mdi-test" },
  label,
  onClick,
});

/** A row whose panel is itself a menu, as the header's nested Help submenu is. */
const submenuAction = (rows: IMenuAction[][], onDismissSpy?: () => void): IMenuAction => ({
  icon: { path: "mdi-help" },
  label: "Help",
  panelRole: "menu",
  panel: ({ close, dismiss }) => (
    <PopoverMenu
      actions={rows}
      label="Help"
      onClose={close}
      onSelect={() => {
        onDismissSpy?.();
        dismiss();
      }}
    />
  ),
});

const helpRows: IMenuAction[][] = [[plainAction("Help centre"), plainAction("About")]];

/** The pin's icon, as the toggle with this name draws it. */
const pinIcon = (name: string) =>
  screen.getByRole("button", { name }).querySelector("[data-symbol]");

/** Whether the row draws a chevron, the symbol pointing at the surface it opens. */
const hasChevron = (row: HTMLElement) =>
  [...row.querySelectorAll("[data-symbol]")].some(
    (symbol) => symbol.getAttribute("data-symbol") === "chevron_right",
  );

// --- Tests ---

describe("PopoverMenu", () => {
  describe("rendering", () => {
    it("renders each action as a menu item", async () => {
      await openMenu([[plainAction("View profile"), plainAction("Logout")]]);

      expect(screen.getByRole("menuitem", { name: "View profile" })).toBeInTheDocument();
      expect(screen.getByRole("menuitem", { name: "Logout" })).toBeInTheDocument();
    });

    it("names the menu for assistive technology", async () => {
      await openMenu([[plainAction("Logout")]]);
      expect(screen.getByRole("menu")).toHaveAccessibleName("Account");
    });

    it("draws an action's icon element in place of a path", async () => {
      await openMenu([
        [{ label: "Open on Nexus Mods", icon: <svg data-testid="logo" />, onClick: () => {} }],
      ]);

      const item = screen.getByRole("menuitem", { name: "Open on Nexus Mods" });
      expect(item.querySelector(".nxm-dropdown-item-icon [data-testid='logo']")).not.toBeNull();
    });

    it("marks an action's icon with a pip when asked, as for a filter that's on", async () => {
      await openMenu([[{ ...plainAction("Dates"), hasPip: true }, plainAction("Plain")]]);

      expect(
        screen.getByRole("menuitem", { name: "Dates" }).querySelector(".nxm-icon-pip"),
      ).not.toBeNull();
      expect(
        screen.getByRole("menuitem", { name: "Plain" }).querySelector(".nxm-icon-pip"),
      ).toBeNull();
    });

    it("separates groups with a rule", async () => {
      await openMenu([[plainAction("View profile")], [plainAction("Logout")]]);
      expect(screen.getAllByRole("separator")).toHaveLength(1);
    });

    it("draws no rule around an empty group", async () => {
      // The header hands over its extension-contributed group as-is, and it is
      // empty unless a third-party extension has registered something.
      await openMenu([[], [plainAction("Help centre")], []]);

      expect(screen.queryByRole("separator")).not.toBeInTheDocument();
      expect(screen.getByRole("menuitem", { name: "Help centre" })).toBeInTheDocument();
    });

    it("disables a disabled action", async () => {
      await openMenu([[{ ...plainAction("Logout"), disabled: true }]]);
      expect(screen.getByRole("menuitem", { name: "Logout" })).toBeDisabled();
    });

    it("still lets a disabled action be pinned, though it won't run", async () => {
      const onClick = vi.fn();
      const onToggle = vi.fn();
      await openMenu([
        [
          {
            ...plainAction("Refresh", onClick),
            disabled: true,
            pin: { pinned: false, label: "Pin Refresh", onToggle },
          },
        ],
      ]);

      const row = screen.getByRole("menuitem", { name: /Refresh/ });
      expect(row).not.toBeDisabled();
      expect(row).toHaveAttribute("aria-disabled", "true");

      await userEvent.click(screen.getByLabelText("Pin Refresh"));
      expect(onToggle).toHaveBeenCalled();

      await userEvent.click(row);
      expect(onClick).not.toHaveBeenCalled();
      expect(screen.getByRole("menu")).toBeInTheDocument();
    });

    it("keeps a disabled row with a tooltip reachable, showing it, though it won't run", async () => {
      const onClick = vi.fn();
      await openMenu([
        [{ ...plainAction("Refresh", onClick), disabled: true, tooltip: "Not now" }],
      ]);

      const row = screen.getByRole("menuitem", { name: "Refresh" });
      expect(row).not.toBeDisabled();
      expect(row).toHaveAttribute("aria-disabled", "true");

      await userEvent.hover(row);
      expect(await screen.findByRole("tooltip")).toBeInTheDocument();

      await userEvent.click(row);
      expect(onClick).not.toHaveBeenCalled();
    });

    it("brands a row that asks for it", async () => {
      await openMenu([[{ ...plainAction("Deploy Mods"), brand: "primary" }]]);

      expect(screen.getByRole("menuitem", { name: "Deploy Mods" })).toHaveClass(
        "nxm-dropdown-item-primary",
      );
    });

    it("brands a destructive row", async () => {
      await openMenu([[{ ...plainAction("Remove"), brand: "danger" }]]);

      expect(screen.getByRole("menuitem", { name: "Remove" })).toHaveClass(
        "nxm-dropdown-item-danger",
      );
    });

    it("brands a row whose panel is a submenu", async () => {
      await openMenu([[{ ...submenuAction(helpRows), brand: "premium" }]]);

      expect(screen.getByRole("menuitem", { name: "Help" })).toHaveClass(
        "nxm-dropdown-item-premium",
      );
    });

    it("leaves a row alone when it asks for no brand", async () => {
      await openMenu([[plainAction("Logout")]]);

      expect(screen.getByRole("menuitem", { name: "Logout" }).className).not.toMatch(
        /nxm-dropdown-item-(primary|info|neutral|success|premium)/,
      );
    });
  });

  describe("interactions", () => {
    it("runs an action and dismisses the menu", async () => {
      const onClick = vi.fn();
      await openMenu([[plainAction("Logout", onClick)]]);

      await userEvent.click(screen.getByRole("menuitem", { name: "Logout" }));

      expect(onClick).toHaveBeenCalledOnce();
      await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());
    });

    it("focuses the first row on open", async () => {
      await openMenu([[plainAction("View profile"), plainAction("Logout")]]);
      expect(screen.getByRole("menuitem", { name: "View profile" })).toHaveFocus();
    });

    // Focus is what the row's highlight follows, so hovering has to move it or the
    // pointer and the arrow keys would light up two different rows.
    it("hands focus to a hovered row", async () => {
      await openMenu([[plainAction("View profile"), plainAction("Logout")]]);

      await userEvent.hover(screen.getByRole("menuitem", { name: "Logout" }));
      expect(screen.getByRole("menuitem", { name: "Logout" })).toHaveFocus();
    });

    it("carries on arrowing from the row the pointer left off at", async () => {
      await openMenu([
        [plainAction("View profile"), plainAction("Refresh"), plainAction("Logout")],
      ]);

      await userEvent.hover(screen.getByRole("menuitem", { name: "Refresh" }));
      await userEvent.keyboard("{ArrowDown}");

      expect(screen.getByRole("menuitem", { name: "Logout" })).toHaveFocus();
    });
  });

  // The highlight is state the menu keeps, not a `:hover` or `:focus-visible` rule,
  // so exactly one row can ever wear it however the pointer and keyboard are mixed.
  describe("the focused row", () => {
    const focusedRows = () =>
      screen
        .getAllByRole("menuitem")
        .filter((row) => row.classList.contains("nxm-dropdown-item-focus"))
        .map((row) => row.textContent?.trim());

    it("marks the row the menu opened on", async () => {
      await openMenu([[plainAction("View profile"), plainAction("Logout")]]);
      expect(focusedRows()).toEqual(["View profile"]);
    });

    it("moves with the arrow keys, and only ever marks one", async () => {
      await openMenu([
        [plainAction("View profile"), plainAction("Refresh")],
        [plainAction("Logout")],
      ]);

      await userEvent.keyboard("{ArrowDown}");
      expect(focusedRows()).toEqual(["Refresh"]);

      await userEvent.keyboard("{ArrowDown}");
      expect(focusedRows()).toEqual(["Logout"]);
    });

    it("follows the pointer to a hovered row", async () => {
      await openMenu([[plainAction("View profile"), plainAction("Logout")]]);

      await userEvent.hover(screen.getByRole("menuitem", { name: "Logout" }));
      expect(focusedRows()).toEqual(["Logout"]);
    });

    // The case a `:hover` rule got wrong: the pointer stays put while the keyboard
    // moves on, and the row under it must give the highlight up.
    it("leaves a hovered row behind when the keyboard moves on", async () => {
      await openMenu([
        [plainAction("View profile"), plainAction("Refresh"), plainAction("Logout")],
      ]);

      await userEvent.hover(screen.getByRole("menuitem", { name: "Refresh" }));
      await userEvent.keyboard("{ArrowDown}");

      expect(focusedRows()).toEqual(["Logout"]);
    });
  });

  describe("roving focus", () => {
    // Groups are a visual device only, so arrowing has to run through the whole
    // menu rather than stopping at a rule.
    const grouped: IMenuAction[][] = [
      [plainAction("View profile")],
      [plainAction("Refresh"), plainAction("Help centre")],
      [plainAction("Logout")],
    ];

    it("moves across group boundaries with ArrowDown", async () => {
      await openMenu(grouped);

      await userEvent.keyboard("{ArrowDown}");
      expect(screen.getByRole("menuitem", { name: "Refresh" })).toHaveFocus();

      await userEvent.keyboard("{ArrowDown}{ArrowDown}");
      expect(screen.getByRole("menuitem", { name: "Logout" })).toHaveFocus();
    });

    it("wraps from the last row back to the first", async () => {
      await openMenu(grouped);

      await userEvent.keyboard("{ArrowUp}");
      expect(screen.getByRole("menuitem", { name: "Logout" })).toHaveFocus();

      await userEvent.keyboard("{ArrowDown}");
      expect(screen.getByRole("menuitem", { name: "View profile" })).toHaveFocus();
    });

    it("jumps to the last and first rows with End and Home", async () => {
      await openMenu(grouped);

      await userEvent.keyboard("{End}");
      expect(screen.getByRole("menuitem", { name: "Logout" })).toHaveFocus();

      await userEvent.keyboard("{Home}");
      expect(screen.getByRole("menuitem", { name: "View profile" })).toHaveFocus();
    });

    it("skips a disabled row", async () => {
      await openMenu([
        [plainAction("View profile"), { ...plainAction("Refresh"), disabled: true }],
        [plainAction("Logout")],
      ]);

      await userEvent.keyboard("{ArrowDown}");
      expect(screen.getByRole("menuitem", { name: "Logout" })).toHaveFocus();
    });

    // A row can hold a control of its own, and arrowing from there has to carry on
    // from that row. Read as "no row at all", ArrowDown went to the first row and
    // ArrowUp to the last, wherever you were.
    it("carries on from the row a focused control belongs to", async () => {
      const pinnable = (label: string): IMenuAction => ({
        ...plainAction(label),
        pin: { pinned: false, label: `Pin ${label}`, onToggle: () => {} },
      });

      await openMenu([[pinnable("View profile"), pinnable("Refresh"), pinnable("Logout")]]);

      await userEvent.keyboard("{ArrowDown}");
      expect(screen.getByRole("menuitem", { name: "Refresh" })).toHaveFocus();

      await userEvent.click(screen.getByRole("button", { name: "Pin Refresh" }));

      await userEvent.keyboard("{ArrowDown}");
      expect(screen.getByRole("menuitem", { name: "Logout" })).toHaveFocus();

      await userEvent.click(screen.getByRole("button", { name: "Pin Logout" }));

      await userEvent.keyboard("{ArrowUp}");
      expect(screen.getByRole("menuitem", { name: "Refresh" })).toHaveFocus();
    });

    // Filled while the action is pinned; outlined and struck through while it isn't.
    it("draws an outlined, struck-through pin on a row that is not pinned", async () => {
      await openMenu([
        [
          {
            ...plainAction("Refresh"),
            pin: { pinned: false, label: "Pin Refresh", onToggle: () => {} },
          },
        ],
      ]);

      expect(pinIcon("Pin Refresh")).toHaveAttribute("data-symbol", "keep_off");
      expect(pinIcon("Pin Refresh")).toHaveStyle({ fontVariationSettings: '"FILL" 0' });
    });

    it("draws a filled pin on a row that is pinned", async () => {
      await openMenu([
        [
          {
            ...plainAction("Refresh"),
            pin: { pinned: true, label: "Unpin Refresh", onToggle: () => {} },
          },
        ],
      ]);

      expect(pinIcon("Unpin Refresh")).toHaveAttribute("data-symbol", "keep");
      expect(pinIcon("Unpin Refresh")).toHaveStyle({ fontVariationSettings: '"FILL" 1' });
    });
  });

  describe("icons", () => {
    it("draws a row's symbol before its label", async () => {
      await openMenu([[{ label: "Deploy", icon: { name: "rocket_launch" }, onClick: () => {} }]]);

      expect(
        screen.getByRole("menuitem", { name: "Deploy" }).querySelector("[data-symbol]"),
      ).toHaveAttribute("data-symbol", "rocket_launch");
    });
  });

  describe("a choice", () => {
    const choice = (onClick = vi.fn()): IMenuAction[][] => [
      [
        { label: "1.0", checked: false, onClick },
        { label: "2.0", checked: true, onClick: vi.fn() },
      ],
    ];

    it("offers each row as one of a choice, the one chosen checked", async () => {
      await openMenu(choice());

      const rows = screen.getAllByRole("menuitemradio");
      expect(rows.map((row) => row.getAttribute("aria-checked"))).toEqual(["false", "true"]);
    });

    // Every row holds the check's room, so the controls before it line up.
    it("shows the check on the chosen row alone, keeping its room on the rest", async () => {
      await openMenu(choice());

      const [first, second] = screen.getAllByRole("menuitemradio");
      expect(first.querySelector(".nxm-dropdown-item-check-hidden")).toBeInTheDocument();
      expect(second.querySelector(".nxm-dropdown-item-check-hidden")).toBeNull();
    });
  });

  describe("checkbox rows", () => {
    const checkboxes = (onClick = vi.fn()): IMenuAction[][] => [
      [
        { label: "Enabled", selected: true, onClick },
        { label: "Disabled", selected: false, onClick },
      ],
    ];

    it("marks a row that shows its box only on hover, for the styles that hide it", async () => {
      await openMenu([
        [
          { label: "Enabled", selected: false, onClick: () => {}, showsBoxOnHover: true },
          { label: "Disabled", selected: false, onClick: () => {} },
        ],
      ]);

      const [hoverOnly, always] = screen.getAllByRole("menuitemcheckbox");
      expect(hoverOnly).toHaveAttribute("data-shows-box-on-hover");
      expect(always).not.toHaveAttribute("data-shows-box-on-hover");
    });

    it("makes a row with selected a checkbox, ticked as it says", async () => {
      await openMenu(checkboxes());

      const rows = screen.getAllByRole("menuitemcheckbox");
      expect(rows.map((row) => row.getAttribute("aria-checked"))).toEqual(["true", "false"]);
    });

    it("runs a checkbox row without dismissing the menu", async () => {
      const onClick = vi.fn();
      await openMenu(checkboxes(onClick));

      await userEvent.click(screen.getAllByRole("menuitemcheckbox")[1]);

      expect(onClick).toHaveBeenCalledOnce();
      expect(screen.getByRole("menu")).toBeInTheDocument();
    });
  });

  describe("a submenu's size", () => {
    it.each([
      [undefined, false, false],
      ["md" as const, true, false],
      ["lg" as const, false, true],
    ])("opens a %s dropdown", async (panelSize, isMedium, isLarge) => {
      await openMenu([[{ ...submenuAction(helpRows), panelSize }]]);

      await userEvent.click(screen.getByRole("menuitem", { name: "Help" }));

      const panel = screen.getByRole("menu", { name: "Help" }).closest(".nxm-popover-panel");
      expect(panel).toHaveClass("nxm-popover-panel-dropdown");
      expect(panel?.classList.contains("nxm-popover-panel-dropdown-md")).toBe(isMedium);
      expect(panel?.classList.contains("nxm-popover-panel-dropdown-lg")).toBe(isLarge);
    });
  });

  describe("include and exclude rows", () => {
    const tag = (props: {
      included?: boolean;
      excluded?: boolean;
      onClick?: () => void;
      onToggle?: () => void;
    }) => [
      [
        {
          label: "AI Media",
          selected: !!props.included,
          onClick: props.onClick ?? (() => {}),
          exclude: {
            excluded: !!props.excluded,
            label: "Exclude AI Media",
            onToggle: props.onToggle ?? (() => {}),
          },
        },
      ],
    ];

    it("makes the row the include toggle, checked while included", async () => {
      await openMenu(tag({ included: true }));

      expect(screen.getByRole("menuitemcheckbox")).toHaveAttribute("aria-checked", "true");
    });

    it("includes on a click of the row, leaving the menu open", async () => {
      const onClick = vi.fn<() => void>();
      const onToggle = vi.fn<() => void>();
      await openMenu(tag({ onClick, onToggle }));

      await userEvent.click(screen.getByRole("menuitemcheckbox"));

      expect(onClick).toHaveBeenCalledOnce();
      expect(onToggle).not.toHaveBeenCalled();
      expect(screen.getByRole("menu")).toBeInTheDocument();
    });

    it("excludes from its own toggle, without including", async () => {
      const onClick = vi.fn<() => void>();
      const onToggle = vi.fn<() => void>();
      await openMenu(tag({ onClick, onToggle }));

      await userEvent.click(screen.getByRole("button", { name: "Exclude AI Media" }));

      expect(onToggle).toHaveBeenCalledOnce();
      expect(onClick).not.toHaveBeenCalled();
      expect(screen.getByRole("menu")).toBeInTheDocument();
    });

    it("shows the exclude toggle pressed while excluded", async () => {
      await openMenu(tag({ excluded: true }));

      expect(screen.getByRole("button", { name: "Exclude AI Media" })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
    });

    it("lets its label wrap onto a second line", async () => {
      await openMenu(tag({}));

      expect(screen.getByRole("menuitemcheckbox")).toHaveClass("nxm-dropdown-item-wraps");
    });
  });

  describe("counts", () => {
    it("shows a row's count at its end, formatted, in its name", async () => {
      await openMenu([[{ label: "Animation", count: 2973, selected: false, onClick: () => {} }]]);

      const row = screen.getByRole("menuitemcheckbox");
      expect(row.querySelector(".nxm-dropdown-item-count")).toHaveTextContent("2,973");
      expect(row).toHaveAccessibleName(/^Animation\s*, 2,973$/);
    });

    it("shows a count of nothing", async () => {
      await openMenu([[{ label: "Audio", count: 0, selected: false, onClick: () => {} }]]);

      expect(
        screen.getByRole("menuitemcheckbox").querySelector(".nxm-dropdown-item-count"),
      ).toHaveTextContent("0");
    });

    it("shows no count on a row without one", async () => {
      await openMenu([[{ label: "Audio", selected: false, onClick: () => {} }]]);

      expect(
        screen.getByRole("menuitemcheckbox").querySelector(".nxm-dropdown-item-count"),
      ).toBeNull();
    });
  });

  it("keeps the highlight on its row as the rows around it change", async () => {
    const menu = (labels: string[]) => (
      <Popover>
        <PopoverButton>Account</PopoverButton>

        <PopoverPanel className="nxm-popover-panel-dropdown">
          {({ close }) => (
            <PopoverMenu
              actions={[labels.map((label) => plainAction(label))]}
              label="Account"
              onSelect={close}
            />
          )}
        </PopoverPanel>
      </Popover>
    );
    const { rerender } = render(menu(["Profile", "Settings", "Sign out"]));
    await userEvent.click(screen.getByRole("button", { name: "Account" }));
    await userEvent.hover(screen.getByRole("menuitem", { name: "Settings" }));

    rerender(menu(["Settings", "Sign out"]));

    expect(screen.getByRole("menuitem", { name: "Settings" })).toHaveClass(
      "nxm-dropdown-item-focus",
    );
    expect(screen.getByRole("menuitem", { name: "Sign out" })).not.toHaveClass(
      "nxm-dropdown-item-focus",
    );
  });

  it("keeps a row with an id focused as its label changes", async () => {
    const menu = (label: string) => (
      <Popover>
        <PopoverButton>Account</PopoverButton>

        <PopoverPanel className="nxm-popover-panel-dropdown">
          {({ close }) => (
            <PopoverMenu
              actions={[[{ ...plainAction(label), id: "updates" }, plainAction("Sign out")]]}
              label="Account"
              onSelect={close}
            />
          )}
        </PopoverPanel>
      </Popover>
    );
    const { rerender } = render(menu("Updates (1)"));
    await userEvent.click(screen.getByRole("button", { name: "Account" }));
    expect(screen.getByRole("menuitem", { name: "Updates (1)" })).toHaveFocus();

    rerender(menu("Updates (2)"));

    expect(screen.getByRole("menuitem", { name: "Updates (2)" })).toHaveFocus();
  });

  describe("a split row", () => {
    const splitRow = ({
      onClick = vi.fn<() => void>(),
      onRename = vi.fn<() => void>(),
      isCurrent,
    }: {
      /** Runs from the row's label. */
      onClick?: () => void;
      /** Runs from the row's actions. */
      onRename?: () => void;
      /** Marks the row as the one in use. */
      isCurrent?: boolean;
    } = {}): IMenuAction => ({
      label: "My view",
      isCurrent,
      onClick,
      menu: {
        label: "My view actions",
        actions: [[{ label: "Rename view", onClick: onRename }]],
      },
    });

    it("runs the row's action from its label, without opening its actions", async () => {
      const onClick = vi.fn<() => void>();
      await openMenu([[splitRow({ onClick })]]);

      await userEvent.click(screen.getByRole("menuitem", { name: "My view" }));

      expect(onClick).toHaveBeenCalledOnce();
      expect(screen.queryByRole("menu", { name: "My view actions" })).toBeNull();
    });

    it("opens its actions from the …", async () => {
      const onRename = vi.fn<() => void>();
      await openMenu([[splitRow({ onRename })]]);

      await userEvent.click(screen.getByRole("button", { name: "My view actions" }));
      await userEvent.click(
        within(screen.getByRole("menu", { name: "My view actions" })).getByRole("menuitem", {
          name: "Rename view",
        }),
      );

      expect(onRename).toHaveBeenCalledOnce();
    });

    it("opens its actions on ArrowRight and goes back on ArrowLeft", async () => {
      await openMenu([[splitRow()]]);
      const row = screen.getByRole("menuitem", { name: "My view" });
      expect(row).toHaveFocus();

      await userEvent.keyboard("{ArrowRight}");
      await waitFor(() =>
        expect(screen.getByRole("menuitem", { name: "Rename view" })).toHaveFocus(),
      );

      await userEvent.keyboard("{ArrowLeft}");
      await waitFor(() => expect(row).toHaveFocus());
      expect(screen.queryByRole("menu", { name: "My view actions" })).toBeNull();
    });

    it("closes only its actions on Escape, with focus back on the row", async () => {
      await openMenu([[plainAction("Above"), splitRow(), plainAction("Below")]]);
      const row = screen.getByRole("menuitem", { name: "My view" });
      act(() => row.focus());

      await userEvent.keyboard("{ArrowRight}");
      await waitFor(() =>
        expect(screen.getByRole("menuitem", { name: "Rename view" })).toHaveFocus(),
      );
      await userEvent.keyboard("{Escape}");

      await waitFor(() => expect(row).toHaveFocus());
      expect(screen.getByRole("menu", { name: "Account" })).toBeInTheDocument();
      await userEvent.keyboard("{ArrowDown}");
      expect(screen.getByRole("menuitem", { name: "Below" })).toHaveFocus();
    });

    it("starts on the row in use as it opens, rather than the first", async () => {
      await openMenu([[plainAction("Trending"), { ...plainAction("Installed"), isCurrent: true }]]);

      const current = screen.getByRole("menuitem", { name: "Installed" });
      await waitFor(() => expect(current).toHaveFocus());
      expect(screen.getByRole("menuitem", { name: "Trending" })).not.toHaveClass(
        "nxm-dropdown-item-focus",
      );
    });

    it("marks the row in use as current, split or plain", async () => {
      await openMenu([
        [splitRow({ isCurrent: true }), { ...plainAction("Trending"), isCurrent: true }],
      ]);

      for (const name of ["My view", "Trending"]) {
        const row = screen.getByRole("menuitem", { name });
        expect(row).toHaveAttribute("aria-current", "true");
        expect(row).toHaveClass("nxm-dropdown-item-current");
      }
    });
  });

  describe("wrapped groups", () => {
    const Wrapper = ({ children }: { children: React.ReactNode }) => (
      <div data-testid="wrapper">{children}</div>
    );

    const openWrapped = async (from: number) => {
      render(
        <Popover>
          <PopoverButton>Language</PopoverButton>

          <PopoverPanel className="nxm-popover-panel-dropdown nxm-popover-panel-dropdown-md">
            {({ close }) => (
              <PopoverMenu
                actions={[
                  [{ label: "Hide translations", selected: false, onClick: () => {} }],
                  [
                    { label: "Arabic", selected: false, onClick: () => {} },
                    { label: "Czech", selected: false, onClick: () => {} },
                  ],
                ]}
                groupWrapper={{ from, Wrapper }}
                label="Language"
                onSelect={close}
              />
            )}
          </PopoverPanel>
        </Popover>,
      );

      await userEvent.click(screen.getByRole("button", { name: "Language" }));
      return screen.getAllByRole("menuitemcheckbox");
    };

    it("wraps the groups from its index on, leaving those before outside", async () => {
      const [hide, arabic, czech] = await openWrapped(1);
      const wrapper = screen.getByTestId("wrapper");

      expect(wrapper).not.toContainElement(hide);
      expect(wrapper).toContainElement(arabic);
      expect(wrapper).toContainElement(czech);
    });

    it("keeps one rule between the groups, outside the wrapper", async () => {
      await openWrapped(1);

      expect(screen.getByRole("menu").querySelectorAll(".nxm-dropdown-divider")).toHaveLength(1);
      expect(screen.getByTestId("wrapper").querySelector(".nxm-dropdown-divider")).toBeNull();
    });

    it("keeps the rule under the groups outside the wrapper when the wrapped list is empty", async () => {
      render(
        <Popover>
          <PopoverButton>Language</PopoverButton>

          <PopoverPanel className="nxm-popover-panel-dropdown nxm-popover-panel-dropdown-md">
            {({ close }) => (
              <PopoverMenu
                actions={[[{ label: "Hide translations", selected: false, onClick: () => {} }], []]}
                groupWrapper={{ from: 1, Wrapper }}
                label="Language"
                onSelect={close}
              />
            )}
          </PopoverPanel>
        </Popover>,
      );

      await userEvent.click(screen.getByRole("button", { name: "Language" }));

      expect(screen.getByRole("menu").querySelectorAll(".nxm-dropdown-divider")).toHaveLength(1);
    });

    it("arrows from a group outside the wrapper into the rows inside it", async () => {
      const [hide, arabic] = await openWrapped(1);

      expect(hide).toHaveFocus();
      await userEvent.keyboard("{ArrowDown}");

      expect(arabic).toHaveFocus();
    });
  });

  describe("a long wrapped list in a scroller", () => {
    const MANY: IMenuAction[] = Array.from({ length: 500 }, (_, index) => ({
      label: `Tag ${index}`,
      selected: false,
      onClick: () => {},
    }));

    const Scroller = ({ children }: { children: React.ReactNode }) => (
      <div data-testid="scroller" style={{ overflowY: "auto" }}>
        {children}
      </div>
    );

    // jsdom has no layout: give the scroller a height and content to scroll, and let scrolling it
    // move it.
    beforeEach(() => {
      const ofScroller = (scroller: number) =>
        function (this: HTMLElement) {
          return this.dataset.testid === "scroller" && this.isConnected ? scroller : 0;
        };
      vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(
        ofScroller(MANY.length * 34),
      );
      vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(ofScroller(340));
      vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(
        function (this: HTMLElement) {
          return this.dataset.testid === "scroller" && this.isConnected ? 340 : 0;
        },
      );
      vi.spyOn(HTMLElement.prototype, "scrollTo").mockImplementation(function (
        this: HTMLElement,
        options?: ScrollToOptions | number,
      ) {
        const top = typeof options === "object" ? (options.top ?? 0) : 0;
        Object.defineProperty(this, "scrollTop", { configurable: true, value: top });
        this.dispatchEvent(new Event("scroll"));
      });
    });

    afterEach(() => {
      vi.restoreAllMocks();
    });

    const openLong = async () => {
      render(
        <Popover>
          <PopoverButton>Tags</PopoverButton>

          <PopoverPanel className="nxm-popover-panel-dropdown nxm-popover-panel-dropdown-md">
            {({ close }) => (
              <PopoverMenu
                actions={[
                  [{ label: "Hide translations", selected: false, onClick: () => {} }],
                  MANY,
                ]}
                groupWrapper={{ from: 1, Wrapper: Scroller }}
                label="Tags"
                onSelect={close}
              />
            )}
          </PopoverPanel>
        </Popover>,
      );

      await userEvent.click(screen.getByRole("button", { name: "Tags" }));
    };

    it("renders only the rows in view, counting them all", async () => {
      await openLong();

      const rows = within(screen.getByTestId("scroller")).getAllByRole("menuitemcheckbox");
      expect(rows.length).toBeLessThan(40);
      expect(rows[0]).toHaveAttribute("aria-posinset", "2");
      expect(rows[0]).toHaveAttribute("aria-setsize", "501");
    });

    it("counts the rows outside the list among them", async () => {
      await openLong();

      expect(screen.getAllByRole("menuitemcheckbox")[0]).toHaveAttribute("aria-posinset", "1");
    });

    it("keeps the focused row rendered when it's scrolled out of view", async () => {
      await openLong();
      await userEvent.keyboard("{ArrowDown}{ArrowDown}");
      const focused = screen.getByRole("menuitemcheckbox", { name: "Tag 1" });
      expect(focused).toHaveFocus();

      act(() => screen.getByTestId("scroller").scrollTo({ top: 10000 }));

      expect(screen.getByRole("menuitemcheckbox", { name: "Tag 1" })).toHaveFocus();
      expect(screen.queryByRole("menuitemcheckbox", { name: "Tag 2" })).toBeNull();
    });

    it("renders the rows again once a list emptied by a filter fills up again", async () => {
      const Filtered = () => {
        const [query, setQuery] = React.useState("");

        return (
          <Popover>
            <PopoverButton>Tags</PopoverButton>

            <PopoverPanel className="nxm-popover-panel-dropdown nxm-popover-panel-dropdown-md">
              {({ close }) => (
                <>
                  <input
                    data-testid="query"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                  />

                  <PopoverMenu
                    actions={[[], MANY.filter((action) => action.label.includes(query))]}
                    autoFocus={false}
                    groupWrapper={{ from: 1, Wrapper: Scroller }}
                    label="Tags"
                    onSelect={close}
                  />
                </>
              )}
            </PopoverPanel>
          </Popover>
        );
      };

      render(<Filtered />);
      await userEvent.click(screen.getByRole("button", { name: "Tags" }));

      await userEvent.type(screen.getByTestId("query"), "nothing");
      expect(screen.queryAllByRole("menuitemcheckbox")).toHaveLength(0);

      await userEvent.clear(screen.getByTestId("query"));

      await waitFor(() =>
        expect(screen.getAllByRole("menuitemcheckbox").length).toBeGreaterThan(0),
      );

      act(() => screen.getByTestId("scroller").scrollTo({ top: 10000 }));

      expect(screen.getByRole("menuitemcheckbox", { name: "Tag 300" })).toBeInTheDocument();
    });

    it("scrolls to the last row and focuses it on End", async () => {
      await openLong();

      await userEvent.keyboard("{End}");

      await waitFor(() =>
        expect(screen.getByRole("menuitemcheckbox", { name: "Tag 499" })).toHaveFocus(),
      );
    });

    it("wraps from the last row to the first on ArrowDown", async () => {
      await openLong();
      await userEvent.keyboard("{End}");
      await waitFor(() =>
        expect(screen.getByRole("menuitemcheckbox", { name: "Tag 499" })).toHaveFocus(),
      );

      await userEvent.keyboard("{ArrowDown}");

      expect(screen.getByRole("menuitemcheckbox", { name: "Hide translations" })).toHaveFocus();
    });
  });

  describe("a row's control", () => {
    const withControl = (onClick: () => void, onControl: () => void): IMenuAction[][] => [
      [
        {
          ...plainAction("Refresh", onClick),
          control: { label: "Remove Refresh", icon: "close", onClick: onControl },
        },
      ],
    ];

    it("runs only the control, then closes the menu", async () => {
      const onClick = vi.fn();
      const onControl = vi.fn();
      await openMenu(withControl(onClick, onControl));

      await userEvent.click(screen.getByRole("button", { name: "Remove Refresh" }));

      expect(onControl).toHaveBeenCalled();
      expect(onClick).not.toHaveBeenCalled();
      expect(screen.queryByRole("menu")).toBeNull();
    });

    it("names itself in a tooltip on hover", async () => {
      await openMenu(withControl(vi.fn(), vi.fn()));

      await userEvent.hover(screen.getByRole("button", { name: "Remove Refresh" }));

      expect(await screen.findByRole("tooltip")).toHaveTextContent("Remove Refresh");
    });

    it("is reached with Tab from its row", async () => {
      const onControl = vi.fn();
      await openMenu(withControl(vi.fn(), onControl));

      await userEvent.keyboard("{Tab}");
      expect(screen.getByRole("button", { name: "Remove Refresh" })).toHaveFocus();

      await userEvent.keyboard("{Enter}");
      expect(onControl).toHaveBeenCalled();
    });
  });

  describe("nested menus", () => {
    /** The account menu open, with its Help row ready to fly out. */
    const openParent = async (onDismissSpy?: () => void) => {
      await openMenu([
        [plainAction("View profile")],
        [plainAction("Refresh"), submenuAction(helpRows, onDismissSpy)],
      ]);

      return screen.getByRole("menuitem", { name: "Help" });
    };

    it("advertises the row's panel as a menu", async () => {
      expect(await openParent()).toHaveAttribute("aria-haspopup", "menu");
    });

    // Without it the row is indistinguishable from one that just runs something.
    it("points a chevron at the surface the row opens", async () => {
      const row = await openParent();

      expect(hasChevron(row)).toBe(true);
      expect(row.querySelector(".nxm-dropdown-item-chevron-hidden")).not.toBeInTheDocument();
      // Decorative: the chevron must not become part of the row's name.
      expect(row).toHaveAccessibleName("Help");
    });

    // Beside a submenu, a row that opens nothing keeps the space a chevron would take,
    // so the pins of every row line up, and withholds the mark itself.
    it("hides the chevron on a row that just runs an action", async () => {
      await openParent();
      const row = screen.getByRole("menuitem", { name: "Refresh" });

      expect(hasChevron(row)).toBe(true);
      expect(row.querySelector(".nxm-dropdown-item-chevron-hidden")).toBeInTheDocument();
    });

    // Beside checkbox rows, a row with no icon of its own keeps a box's room, so its label lines
    // up with theirs rather than reading as a heading.
    it("keeps a checkbox's room on a row with no icon beside checkbox rows", async () => {
      await openMenu([
        [
          { label: "Armour", selected: false, onClick: () => {} },
          { label: "Weapons", panelRole: "menu", panel: () => null },
        ],
      ]);
      const row = screen.getByRole("menuitem", { name: "Weapons" });

      expect(row.querySelector(".nxm-dropdown-item-box-room")).toBeInTheDocument();
    });

    it("leaves a checkbox's room out of a menu with no checkbox", async () => {
      await openMenu([[{ label: "Weapons", panelRole: "menu", panel: () => null }]]);
      const row = screen.getByRole("menuitem", { name: "Weapons" });

      expect(row.querySelector(".nxm-dropdown-item-box-room")).not.toBeInTheDocument();
    });

    // A count takes the chevron's place at the row's end, as a row has one or the other.
    it("ends a row with a count at its count, where the submenus' chevrons are", async () => {
      await openMenu([
        [
          { label: "Armour", selected: false, count: 3, onClick: () => {} },
          { label: "Weapons", panelRole: "menu", panel: () => null },
        ],
      ]);
      const row = screen.getByRole("menuitemcheckbox", { name: /Armour/ });

      expect(hasChevron(row)).toBe(false);
    });

    it("leaves the chevron's space out of a menu with no submenu", async () => {
      await openMenu([[plainAction("Logout")]]);
      const row = screen.getByRole("menuitem", { name: "Logout" });

      expect(hasChevron(row)).toBe(false);
    });

    it("opens the submenu from its row", async () => {
      await userEvent.click(await openParent());
      expect(screen.getByRole("menuitem", { name: "Help centre" })).toBeInTheDocument();
    });

    // The panel holding the submenu, which says where it's anchored.
    const submenuPanel = () => screen.getByRole("menu", { name: "Help" }).closest("[data-anchor]");

    it("opens the submenu to the right of its row", async () => {
      await userEvent.click(await openParent());

      expect(submenuPanel()).toHaveAttribute("data-anchor", "right start");
    });

    // As a menu in a side panel by the window's right edge is, where opening right would zig-zag
    // back left a submenu later.
    it("opens the submenu to the left of a row with more room on its left", async () => {
      const row = await openParent();
      vi.spyOn(document.documentElement, "clientWidth", "get").mockReturnValue(1000);
      vi.spyOn(row, "getBoundingClientRect").mockReturnValue(
        DOMRect.fromRect({ x: 700, y: 0, width: 250, height: 32 }),
      );

      try {
        await userEvent.click(row);

        expect(submenuPanel()).toHaveAttribute("data-anchor", "left start");
      } finally {
        // Floating UI lays out against the window's width too, so the next test needs it back.
        vi.restoreAllMocks();
      }
    });

    describe("nested", () => {
      const nestedRows: IMenuAction[][] = [
        [
          {
            label: "More",
            panelRole: "menu",
            panel: ({ close, dismiss }) => (
              <PopoverMenu actions={helpRows} label="More" onClose={close} onSelect={dismiss} />
            ),
          },
        ],
      ];
      const nestedPanel = () => screen.getByRole("menu", { name: "More" }).closest("[data-anchor]");

      it("opens a submenu's own to the right while it opened to the right", async () => {
        await openMenu([[submenuAction(nestedRows)]]);
        await userEvent.click(screen.getByRole("menuitem", { name: "Help" }));

        await userEvent.click(screen.getByRole("menuitem", { name: "More" }));

        expect(nestedPanel()).toHaveAttribute("data-anchor", "right start");
      });

      // Preferring the right again, it would find room there: the space the menus it came from
      // take up, so it would open over them.
      it("opens a submenu's own to the left once it had to open to the left", async () => {
        await openMenu([[submenuAction(nestedRows)]]);
        await userEvent.click(screen.getByRole("menuitem", { name: "Help" }));
        // Floating UI flipping it for want of room on the right, which jsdom can't lay out.
        submenuPanel()?.setAttribute("data-anchor", "left start");

        await userEvent.click(screen.getByRole("menuitem", { name: "More" }));

        expect(nestedPanel()).toHaveAttribute("data-anchor", "left start");
      });
    });

    describe("on hover", () => {
      const submenuOpen = () => screen.queryByRole("menuitem", { name: "Help centre" });

      it("opens the submenu as soon as the pointer arrives", async () => {
        const row = await openParent();

        await userEvent.hover(row);
        expect(submenuOpen()).toBeInTheDocument();
      });

      it("does not open a disabled row", async () => {
        await openMenu([[{ ...submenuAction(helpRows), disabled: true }]]);

        await userEvent.hover(screen.getByRole("menuitem", { name: "Help" }));
        await expect(waitFor(() => expect(submenuOpen()).toBeInTheDocument())).rejects.toThrow();
      });

      it("closes it again once the pointer leaves both the row and its panel", async () => {
        const row = await openParent();

        await userEvent.hover(row);
        await waitFor(() => expect(submenuOpen()).toBeInTheDocument());

        await userEvent.unhover(row);
        await waitFor(() => expect(submenuOpen()).not.toBeInTheDocument());
      });

      // Clicking a row the pointer has already opened must not toggle it shut.
      it("leaves an already-open submenu alone when its row is clicked", async () => {
        const row = await openParent();

        await userEvent.hover(row);
        await waitFor(() => expect(submenuOpen()).toBeInTheDocument());

        await userEvent.click(row);
        expect(submenuOpen()).toBeInTheDocument();
      });

      // The panel is portalled, so leaving the row fires even when the pointer is
      // heading into the panel. Entering it has to call that off.
      it("stays open when the pointer moves from the row into the panel", async () => {
        const row = await openParent();

        await userEvent.hover(row);
        await waitFor(() => expect(submenuOpen()).toBeInTheDocument());

        await userEvent.unhover(row);
        await userEvent.hover(screen.getByRole("menu", { name: "Help" }));

        await new Promise((resolve) => setTimeout(resolve, 300));
        expect(submenuOpen()).toBeInTheDocument();
      });
    });

    // jsdom lays nothing out, so each test places the rows and the panel itself: the row along
    // the top, a row under it, and the row's panel to their right.
    describe("on the way to its panel", () => {
      const toolsAction: IMenuAction = {
        label: "Tools",
        panelRole: "menu",
        panel: ({ close, dismiss }) => (
          <PopoverMenu
            actions={[[plainAction("Logs")]]}
            label="Tools"
            onClose={close}
            onSelect={dismiss}
          />
        ),
      };
      const helpOpen = () => screen.queryByRole("menuitem", { name: "Help centre" });
      const toolsOpen = () => screen.queryByRole("menuitem", { name: "Logs" });

      interface IPlaceOptions {
        /** What to place; nothing happens when it isn't there. */
        element: Element | null;
        /** Its left edge. */
        x: number;
        /** Its top edge. */
        y: number;
        /** Its height, a row's by default. */
        height?: number;
      }

      const place = ({ element, x, y, height = 32 }: IPlaceOptions) => {
        if (element) {
          vi.spyOn(element, "getBoundingClientRect").mockReturnValue(
            DOMRect.fromRect({ x, y, width: 200, height }),
          );
        }
      };

      interface IOpenAndPlaceOptions {
        /** Finds the row that opens the panel. */
        row: () => Element | null;
        /** Finds the row under it, which the pointer crosses. */
        under: () => Element | null;
        /** Finds the row's open panel. */
        panel: () => Element | null;
      }

      /** Opens the row's panel by hover, then lays out the row, the one under it and the panel. */
      const openAndPlace = async ({ row, under, panel }: IOpenAndPlaceOptions) => {
        await userEvent.hover(row()!);
        await waitFor(() => expect(panel()).toBeInTheDocument());
        place({ element: row(), x: 0, y: 0 });
        place({ element: under(), x: 0, y: 32 });
        place({ element: panel(), x: 208, y: 0, height: 200 });
        vi.useFakeTimers({
          toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "performance"],
        });
      };

      /** Moves the pointer off the row at its lower right, onto the row under it, at `to`. */
      interface ICrossOntoOptions {
        /** The row the pointer leaves. */
        row: Element;
        /** The row under it, which the pointer arrives on. */
        under: Element;
        /** Where on it the pointer arrives, as [x, y]. */
        to: number[];
      }

      const crossOnto = ({ row, under, to }: ICrossOntoOptions) => {
        const [clientX, clientY] = to;
        fireEvent.mouseLeave(row, { clientX: 190, clientY: 30 });
        fireEvent.mouseEnter(under, { clientX, clientY });
        fireEvent.mouseMove(under, { clientX, clientY });
      };

      interface IMoveOverOptions {
        /** What the pointer moves over. */
        element: Element;
        /** Where it moves to, as [x, y]. */
        to: number[];
        /** How long after the last move, 20ms by default. */
        after?: number;
      }

      const moveOver = ({ element, to: [clientX, clientY], after = 20 }: IMoveOverOptions) => {
        act(() => vi.advanceTimersByTime(after));
        fireEvent.mouseMove(element, { clientX, clientY });
      };

      afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
      });

      const openHelp = async () => {
        await openMenu([[submenuAction(helpRows), toolsAction], [plainAction("View profile")]]);
        const help = () => screen.queryByRole("menuitem", { name: "Help" });
        const tools = () => screen.queryByRole("menuitem", { name: "Tools" });
        await openAndPlace({
          row: help,
          under: tools,
          panel: () =>
            screen.queryByRole("menu", { name: "Help" })?.closest("[data-anchor]") ?? null,
        });

        return { help: help()!, tools: tools()! };
      };

      it("keeps it open while the pointer crosses a row diagonally towards it", async () => {
        const { help, tools } = await openHelp();

        crossOnto({ row: help, under: tools, to: [195, 40] });
        moveOver({ element: tools, to: [199, 46] });
        moveOver({ element: tools, to: [203, 52] });
        act(() => vi.advanceTimersByTime(20));

        expect(helpOpen()).toBeInTheDocument();
        expect(toolsOpen()).toBeNull();
        expect(tools).not.toHaveFocus();
      });

      it("keeps it open while the pointer crosses a row slowly", async () => {
        const { help, tools } = await openHelp();

        crossOnto({ row: help, under: tools, to: [192, 36] });
        moveOver({ element: tools, to: [194, 39], after: 100 });
        moveOver({ element: tools, to: [196, 42], after: 100 });
        moveOver({ element: tools, to: [198, 45], after: 100 });

        expect(helpOpen()).toBeInTheDocument();
        expect(toolsOpen()).toBeNull();
      });

      it("marks the menu while the pointer crosses it, for the styles that drop hover", async () => {
        const { help, tools } = await openHelp();
        const menu = screen.getByRole("menu", { name: "Account" });

        crossOnto({ row: help, under: tools, to: [195, 40] });
        expect(menu).toHaveAttribute("data-safe-area");

        act(() => vi.advanceTimersByTime(300));
        expect(menu).not.toHaveAttribute("data-safe-area");
      });

      it("leaves a crossed row alone once a key is pressed in the open submenu", async () => {
        const { help, tools } = await openHelp();
        const menu = screen.getByRole("menu", { name: "Account" });

        crossOnto({ row: help, under: tools, to: [195, 40] });
        fireEvent.keyDown(screen.getByRole("menuitem", { name: "Help centre" }), {
          key: "ArrowDown",
        });
        act(() => vi.advanceTimersByTime(300));

        expect(helpOpen()).toBeInTheDocument();
        expect(toolsOpen()).toBeNull();
        expect(tools).not.toHaveFocus();
        expect(menu).not.toHaveAttribute("data-safe-area");
      });

      it("leaves a crossed row alone once Escape closes the open submenu", async () => {
        const { help, tools } = await openHelp();
        const menu = screen.getByRole("menu", { name: "Account" });

        crossOnto({ row: help, under: tools, to: [195, 40] });
        fireEvent.keyDown(screen.getByRole("menuitem", { name: "Help centre" }), {
          key: "Escape",
        });
        act(() => vi.advanceTimersByTime(300));

        expect(toolsOpen()).toBeNull();
        expect(tools).not.toHaveFocus();
        expect(menu).not.toHaveAttribute("data-safe-area");
      });

      // Typing, such as in a submenu's search, doesn't move focus, so it leaves the triangle be.
      it("keeps the safe area through a key that doesn't move focus", async () => {
        const { help, tools } = await openHelp();

        crossOnto({ row: help, under: tools, to: [195, 40] });
        fireEvent.keyDown(screen.getByRole("menuitem", { name: "Help centre" }), { key: "a" });
        act(() => vi.advanceTimersByTime(400));

        expect(toolsOpen()).toBeInTheDocument();
        expect(helpOpen()).toBeNull();
      });

      it("leaves a crossed row alone once the keyboard moves on", async () => {
        const { help, tools } = await openHelp();
        const outside = screen.getByRole("menuitem", { name: "View profile" });

        crossOnto({ row: help, under: tools, to: [195, 40] });
        fireEvent.keyDown(help, { key: "ArrowUp" });
        act(() => vi.advanceTimersByTime(300));

        expect(outside).toHaveFocus();
        expect(toolsOpen()).toBeNull();
      });

      // The triangle's own check for a resting pointer is still pending as the pointer lands.
      it("stays open once the pointer reaches it across a row", async () => {
        const { help, tools } = await openHelp();

        crossOnto({ row: help, under: tools, to: [195, 40] });
        fireEvent.mouseLeave(tools, { clientX: 210, clientY: 50 });
        fireEvent.mouseEnter(screen.getByRole("menu", { name: "Help" }), {
          clientX: 210,
          clientY: 50,
        });
        act(() => vi.advanceTimersByTime(300));

        expect(helpOpen()).toBeInTheDocument();
        expect(toolsOpen()).toBeNull();
      });

      it("opens the crossed row once the pointer stops on it", async () => {
        const { help, tools } = await openHelp();

        crossOnto({ row: help, under: tools, to: [195, 40] });
        act(() => vi.advanceTimersByTime(300));

        expect(toolsOpen()).toBeInTheDocument();
        expect(helpOpen()).toBeNull();
      });

      it("opens the next row straight away when the pointer moves down the menu", async () => {
        const { help, tools } = await openHelp();

        fireEvent.mouseLeave(help, { clientX: 100, clientY: 31 });
        fireEvent.mouseEnter(tools, { clientX: 100, clientY: 34 });
        fireEvent.mouseMove(tools, { clientX: 100, clientY: 34 });

        expect(toolsOpen()).toBeInTheDocument();
      });

      it("keeps a split row's actions open while the pointer crosses a row towards them", async () => {
        await openMenu([
          [
            {
              label: "My view",
              menu: { label: "My view actions", actions: [[plainAction("Rename view")]] },
            },
            plainAction("Below"),
          ],
        ]);
        // Room on the right, where the actions open beside the menu.
        vi.spyOn(document.documentElement, "clientWidth", "get").mockReturnValue(1000);
        const more = () => screen.queryByRole("button", { name: "My view actions" });
        const below = () => screen.queryByRole("menuitem", { name: "Below" });
        await openAndPlace({
          row: more,
          under: below,
          panel: () =>
            screen.queryByRole("menu", { name: "My view actions" })?.closest("[data-anchor]") ??
            null,
        });

        crossOnto({ row: more()!, under: below()!, to: [195, 40] });
        moveOver({ element: below()!, to: [199, 46] });

        expect(screen.getByRole("menuitem", { name: "Rename view" })).toBeInTheDocument();
        expect(below()).not.toHaveFocus();
      });
    });

    // The regression the whole Popover-as-menu arrangement exists for: a Menu
    // closes as soon as focus reaches a surface nested inside it. The submenu
    // focuses its own first row on open, so this is the case that proves it.
    it("keeps the parent menu open once focus moves into the submenu", async () => {
      await userEvent.click(await openParent());

      expect(screen.getByRole("menuitem", { name: "Help centre" })).toHaveFocus();
      expect(screen.getByRole("menuitem", { name: "View profile" })).toBeInTheDocument();
      expect(screen.getAllByRole("menu")).toHaveLength(2);
    });

    it("holds the row in the hover state while its submenu is open", async () => {
      const row = await openParent();

      expect(row).not.toHaveClass("nxm-dropdown-item-focus");

      await userEvent.click(row);
      expect(row).toHaveClass("nxm-dropdown-item-focus");
    });

    it("opens the submenu with ArrowRight and closes it with ArrowLeft", async () => {
      const row = await openParent();

      await userEvent.keyboard("{ArrowDown}{ArrowDown}");
      expect(row).toHaveFocus();

      await userEvent.keyboard("{ArrowRight}");
      expect(screen.getByRole("menuitem", { name: "Help centre" })).toBeInTheDocument();

      await userEvent.keyboard("{ArrowLeft}");
      await waitFor(() =>
        expect(screen.queryByRole("menuitem", { name: "Help centre" })).not.toBeInTheDocument(),
      );
      expect(screen.getByRole("menu")).toBeInTheDocument();
    });

    it("arrows within the submenu without moving the parent's focus", async () => {
      await userEvent.click(await openParent());

      await userEvent.keyboard("{ArrowDown}");
      expect(screen.getByRole("menuitem", { name: "About" })).toHaveFocus();
    });

    // Picking a help destination ends the interaction, so both surfaces go away,
    // unlike a settings panel, which leaves the menu it was opened from standing.
    it("dismisses both surfaces when a submenu row is chosen", async () => {
      const onDismiss = vi.fn();
      await userEvent.click(await openParent(onDismiss));

      await userEvent.click(screen.getByRole("menuitem", { name: "About" }));

      expect(onDismiss).toHaveBeenCalledOnce();
      await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());
    });

    it("closes only the submenu on Escape", async () => {
      await userEvent.click(await openParent());
      await userEvent.keyboard("{Escape}");

      await waitFor(() =>
        expect(screen.queryByRole("menuitem", { name: "Help centre" })).not.toBeInTheDocument(),
      );
      expect(screen.getByRole("menuitem", { name: "View profile" })).toBeInTheDocument();
    });
  });
});

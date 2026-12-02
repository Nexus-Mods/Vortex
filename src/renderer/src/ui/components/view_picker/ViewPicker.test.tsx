import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React, { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { IOverflowMetrics } from "@/ui/utils/fit_visible/fitVisible";

import { ViewButton } from "./ViewButton";
import { type IViewPickerView, ViewPicker } from "./ViewPicker";

const actions = [[{ label: "Rename", onClick: vi.fn<() => void>() }]];

const VIEWS: IViewPickerView[] = [
  { id: "one", label: "One" },
  { id: "two", label: "Two" },
  { id: "mine", label: "Mine", actions },
];

interface IBarProps {
  /** The view open at first. */
  initial?: string;
  /** The views to pick from. */
  views?: IViewPickerView[];
  /** Told of each view picked. */
  onSelect?: (id: string) => void;
  /** Makes a view, showing "+". */
  onAddView?: () => void;
  /** Takes what the picker measured. */
  onMeasure?: (metrics: IOverflowMetrics) => void;
}

const Bar = ({
  initial = "one",
  views = VIEWS,
  onSelect = vi.fn<(id: string) => void>(),
  onAddView,
  onMeasure,
}: IBarProps) => {
  const [selected, setSelected] = useState(initial);

  return (
    <>
      <button data-testid="before" type="button" />

      <ViewPicker
        label="Views"
        selectedView={selected}
        views={views}
        onAddView={onAddView}
        onMeasure={onMeasure}
        onSelectView={(id) => {
          setSelected(id);
          onSelect(id);
        }}
      />
    </>
  );
};

const view = (name: string) => screen.getByRole("button", { name });

describe("ViewPicker", () => {
  // jsdom has no layout: give the row room, so every view fits and nothing collapses.
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1000);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("labels its row as a group", () => {
    render(<Bar />);
    expect(screen.getByRole("group")).toHaveAccessibleName("Views");
  });

  it("marks only the open view as pressed", () => {
    render(<Bar initial="two" />);
    expect(view("One")).toHaveAttribute("aria-pressed", "false");
    expect(view("Two")).toHaveAttribute("aria-pressed", "true");
  });

  it("rules off the user's own views from the built-in ones", () => {
    const { container, unmount } = render(<Bar />);
    expect(container.querySelectorAll(".nxm-view-picker-divider")).toHaveLength(1);
    unmount();

    const { container: builtInOnly } = render(<Bar views={VIEWS.slice(0, 2)} />);
    expect(builtInOnly.querySelectorAll(".nxm-view-picker-divider")).toHaveLength(0);
  });

  it('adds a view from its "+", and has none without onAddView', async () => {
    const onAddView = vi.fn<() => void>();
    const { unmount } = render(<Bar onAddView={onAddView} />);

    await userEvent.click(screen.getByRole("button", { name: "Add view" }));
    expect(onAddView).toHaveBeenCalledTimes(1);
    unmount();

    render(<Bar />);
    expect(screen.queryByRole("button", { name: "Add view" })).toBeNull();
  });

  it('is one Tab stop, on the open view, with the "+" its own', async () => {
    render(<Bar initial="two" onAddView={vi.fn<() => void>()} />);
    screen.getByTestId("before").focus();

    await userEvent.tab();
    expect(view("Two")).toHaveFocus();

    await userEvent.tab();
    expect(screen.getByRole("button", { name: "Add view" })).toHaveFocus();
  });

  it("moves its Tab stop with focus, and back to the open view once focus leaves", async () => {
    render(<Bar onAddView={vi.fn<() => void>()} />);
    screen.getByTestId("before").focus();

    await userEvent.tab();
    await userEvent.keyboard("{ArrowRight}");
    await userEvent.tab({ shift: true });
    expect(screen.getByTestId("before")).toHaveFocus();

    await userEvent.tab();
    expect(view("One")).toHaveFocus();
  });

  it("leaves the picker on Tab from wherever Home took focus", async () => {
    render(<Bar initial="mine" onAddView={vi.fn<() => void>()} />);
    act(() => view("Mine").focus());

    await userEvent.keyboard("{Home}");
    await userEvent.tab();
    expect(screen.getByRole("button", { name: "Add view" })).toHaveFocus();
  });

  it("puts its Tab stop on the first view when the open one isn't there", async () => {
    render(<Bar initial="gone" />);
    screen.getByTestId("before").focus();

    await userEvent.tab();
    expect(view("One")).toHaveFocus();
  });

  it("moves focus with the arrow keys, wrapping, without opening a view", async () => {
    const onSelect = vi.fn<(id: string) => void>();
    render(<Bar onSelect={onSelect} />);
    act(() => view("One").focus());

    await userEvent.keyboard("{ArrowRight}");
    expect(view("Two")).toHaveFocus();

    await userEvent.keyboard("{ArrowLeft}{ArrowLeft}");
    expect(view("Mine")).toHaveFocus();

    await userEvent.keyboard("{ArrowRight}");
    expect(view("One")).toHaveFocus();
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("goes to either end with Home and End", async () => {
    render(<Bar initial="two" />);
    act(() => view("Two").focus());

    await userEvent.keyboard("{End}");
    expect(view("Mine")).toHaveFocus();

    await userEvent.keyboard("{Home}");
    expect(view("One")).toHaveFocus();
  });

  it("leaves the arrow keys, Home and End alone with a modifier held", async () => {
    render(<Bar initial="two" />);
    act(() => view("Two").focus());

    await userEvent.keyboard(
      "{Alt>}{ArrowLeft}{/Alt}{Control>}{Home}{/Control}{Shift>}{End}{/Shift}",
    );
    expect(view("Two")).toHaveFocus();
  });

  it("opens the focused view with Space or Enter", async () => {
    const onSelect = vi.fn<(id: string) => void>();
    render(<Bar onSelect={onSelect} />);
    act(() => view("One").focus());

    await userEvent.keyboard("{ArrowRight} ");
    expect(onSelect).toHaveBeenLastCalledWith("two");

    await userEvent.keyboard("{ArrowRight}{Enter}");
    expect(onSelect).toHaveBeenLastCalledWith("mine");
    expect(view("Mine")).toHaveAttribute("aria-pressed", "true");
  });

  it("opens a view of the user's own from its button", async () => {
    const onSelect = vi.fn<(id: string) => void>();
    render(<Bar onSelect={onSelect} />);

    await userEvent.click(view("Mine"));
    expect(onSelect).toHaveBeenLastCalledWith("mine");
  });

  it('moves on with the arrow keys from a view\'s "…"', async () => {
    render(<Bar />);
    act(() => screen.getByRole("button", { name: /view actions/ }).focus());

    await userEvent.keyboard("{ArrowRight}");
    expect(view("One")).toHaveFocus();
  });

  it('leaves the arrow keys alone on the "+"', async () => {
    render(<Bar onAddView={vi.fn<() => void>()} />);
    act(() => screen.getByRole("button", { name: "Add view" }).focus());

    await userEvent.keyboard("{ArrowRight}");
    expect(screen.getByRole("button", { name: "Add view" })).toHaveFocus();
  });
});

describe("ViewPicker when its views don't fit", () => {
  const MANY: IViewPickerView[] = [
    { id: "one", label: "One" },
    { id: "two", label: "Two" },
    { id: "three", label: "Three" },
    { id: "mine", label: "Mine", actions },
    { id: "yours", label: "Yours", actions },
  ];

  let rowWidth = 330;
  let reportResize: (() => void) | undefined;

  // jsdom has no layout: each view is 100 wide, "+N more" 80 and "+" 28, in a row 330 wide, so
  // two views fit.
  beforeEach(() => {
    rowWidth = 330;
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(
      function (this: HTMLElement) {
        if (this.hasAttribute("data-overflow-item")) {
          return 100;
        }

        if (this.hasAttribute("data-overflow-control")) {
          return 80;
        }

        const isAdd =
          !!this.parentElement?.classList.contains("nxm-view-picker") &&
          !!this.querySelector('[data-testid="view-picker-add"]');
        return isAdd ? 28 : 0;
      },
    );
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(
      function (this: HTMLElement) {
        return this.classList.contains("nxm-view-picker") ? rowWidth : 0;
      },
    );
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          reportResize = callback;
        }
        observe() {}
        disconnect() {}
      },
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const more = () => screen.getByTestId("view-picker-more");

  it("hands over what it measured", () => {
    const onMeasure = vi.fn<(metrics: IOverflowMetrics) => void>();
    render(<Bar views={MANY} onMeasure={onMeasure} />);

    expect(onMeasure).toHaveBeenCalledWith(
      expect.objectContaining({ itemWidths: [100, 100, 100, 100, 100] }),
    );
  });

  it("collapses the views that don't fit into +N more, before +", () => {
    render(<Bar views={MANY} onAddView={vi.fn<() => void>()} />);

    expect(screen.queryByRole("button", { name: "Three" })).toBeNull();
    expect(view("Two").compareDocumentPosition(more())).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(more().compareDocumentPosition(screen.getByTestId("view-picker-add"))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
  });

  it("opens a hidden view from the +N more menu", async () => {
    const onSelect = vi.fn<(id: string) => void>();
    render(<Bar views={MANY} onSelect={onSelect} />);

    await userEvent.click(more());
    await userEvent.click(screen.getByRole("menuitem", { name: "Three" }));

    expect(onSelect).toHaveBeenCalledWith("three");
  });

  it("marks +N more and the row when the open view is hidden", async () => {
    render(<Bar initial="mine" views={MANY} />);

    expect(more()).toHaveAttribute("data-current");
    await userEvent.click(more());
    expect(screen.getByRole("menuitem", { name: "Mine" })).toHaveAttribute("aria-current", "true");
  });

  it("gives +N more an accessible name of its own while the open view is hidden there", () => {
    render(<Bar initial="mine" views={MANY} />);

    expect(more()).toHaveAttribute("aria-label");
  });

  it("names +N more by its text while the open view is in the row", () => {
    render(<Bar initial="one" views={MANY} />);

    expect(more()).not.toHaveAttribute("aria-label");
  });

  it("leaves +N more unlit while its menu is open, with the open view in the row", async () => {
    render(<Bar views={MANY} />);

    await userEvent.click(more());

    expect(screen.getByRole("menu")).toBeInTheDocument();
    expect(more()).not.toHaveAttribute("data-current");
  });

  it("moves its Tab stop to +N more as the arrow keys reach it", async () => {
    render(<Bar views={MANY} />);
    act(() => view("Two").focus());

    await userEvent.keyboard("{ArrowRight}");
    await userEvent.tab({ shift: true });

    expect(screen.getByTestId("before")).toHaveFocus();
  });

  it("brings the open view back into the row as the row widens", () => {
    render(<Bar initial="mine" views={MANY} />);

    rowWidth = 600;
    act(() => reportResize?.());

    expect(screen.queryByTestId("view-picker-more")).toBeNull();
    expect(view("Mine")).toHaveAttribute("aria-pressed", "true");
  });

  it("offers a custom view's actions from its row's …", async () => {
    const onRename = vi.fn<() => void>();
    const views = MANY.map((each) =>
      each.id === "mine" ? { ...each, actions: [[{ label: "Rename", onClick: onRename }]] } : each,
    );
    render(<Bar views={views} />);

    await userEvent.click(more());
    const row = screen.getByRole("menuitem", { name: "Mine" });
    await userEvent.click(within(row.parentElement as HTMLElement).getByRole("button"));
    await userEvent.click(screen.getByRole("menuitem", { name: "Rename" }));

    expect(onRename).toHaveBeenCalledOnce();
  });

  it("keeps the menu open as a hidden view is deleted", async () => {
    const { rerender } = render(<Bar views={MANY} />);
    await userEvent.click(more());

    rerender(<Bar views={MANY.filter((each) => each.id !== "yours")} />);

    expect(screen.getByRole("menu")).toBeInTheDocument();
    expect(screen.getAllByRole("menuitem").map((row) => row.textContent)).toEqual([
      "Three",
      "Mine",
    ]);
  });

  it("rules off the user's own views from the built-in ones in the +N more menu", async () => {
    render(<Bar views={MANY} />);

    await userEvent.click(more());

    const menu = screen.getByRole("menu");
    expect(menu.querySelectorAll(".nxm-dropdown-divider")).toHaveLength(1);
    expect(
      menu
        .querySelector(".nxm-dropdown-divider")
        ?.compareDocumentPosition(screen.getByRole("menuitem", { name: "Mine" })),
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it("keeps the divider before +N more when only the user's own views are hidden", () => {
    rowWidth = 400;
    const { container } = render(<Bar views={MANY} />);

    const dividers = container.querySelectorAll(".nxm-view-picker-divider");
    expect(dividers).toHaveLength(1);
    expect(view("Three").compareDocumentPosition(dividers[0])).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(dividers[0].compareDocumentPosition(more())).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it("draws no divider in the row when a built-in view is hidden too", () => {
    const { container } = render(<Bar views={MANY} />);

    expect(container.querySelectorAll(".nxm-view-picker-divider")).toHaveLength(0);
  });

  it("reaches +N more with the arrow keys", async () => {
    render(<Bar views={MANY} />);
    act(() => view("Two").focus());

    await userEvent.keyboard("{ArrowRight}");

    expect(more()).toHaveFocus();
  });
});

describe("ViewButton", () => {
  const menu = { actions, label: "Mine actions" };

  it("keeps a right-click to itself without a menu", () => {
    render(<ViewButton isPressed={false}>One</ViewButton>);

    expect(fireEvent.contextMenu(screen.getByRole("button"))).toBe(false);
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("opens its menu on a right-click, without opening the view", () => {
    const onClick = vi.fn<() => void>();
    render(
      <ViewButton isPressed={false} menu={menu} onClick={onClick}>
        Mine
      </ViewButton>,
    );

    fireEvent.contextMenu(view("Mine"));
    expect(screen.getByRole("menu")).toBeInTheDocument();
    expect(onClick).not.toHaveBeenCalled();
  });

  it("opens its menu with the Down arrow, without opening the view", async () => {
    const onClick = vi.fn<() => void>();
    render(
      <ViewButton isPressed={false} menu={menu} onClick={onClick}>
        Mine
      </ViewButton>,
    );
    view("Mine").focus();

    await userEvent.keyboard("{ArrowDown}");
    expect(screen.getByRole("menu")).toBeInTheDocument();
    expect(onClick).not.toHaveBeenCalled();
  });

  it("leaves the Down arrow alone with a modifier held, or once the caller has handled it", async () => {
    const { unmount } = render(
      <ViewButton isPressed={false} menu={menu}>
        Mine
      </ViewButton>,
    );
    view("Mine").focus();

    await userEvent.keyboard("{Alt>}{ArrowDown}{/Alt}");
    expect(screen.queryByRole("menu")).toBeNull();
    unmount();

    render(
      <ViewButton isPressed={false} menu={menu} onKeyDown={(event) => event.preventDefault()}>
        Mine
      </ViewButton>,
    );
    view("Mine").focus();

    await userEvent.keyboard("{ArrowDown}");
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it('opens its menu on a right-click on its "…"', () => {
    render(
      <ViewButton isPressed={false} menu={menu}>
        Mine
      </ViewButton>,
    );

    fireEvent.contextMenu(screen.getByRole("button", { name: "Mine actions" }));
    expect(screen.getByRole("menu")).toBeInTheDocument();
  });

  it('keeps its "…" menu open on a right-click inside it', async () => {
    render(
      <ViewButton isPressed={false} menu={menu}>
        Mine
      </ViewButton>,
    );

    await userEvent.click(screen.getByRole("button", { name: "Mine actions" }));
    const dropdown = screen.getByRole("menu");
    fireEvent.contextMenu(screen.getByRole("menuitem", { name: "Rename" }));

    expect(screen.getByRole("menu")).toBe(dropdown);
  });

  it("does nothing with the Down arrow without a menu", async () => {
    render(<ViewButton isPressed={false}>One</ViewButton>);
    screen.getByRole("button").focus();

    await userEvent.keyboard("{ArrowDown}");
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it('opens its menu from its "…", without opening the view', async () => {
    const onClick = vi.fn<() => void>();
    render(
      <ViewButton isPressed={false} menu={menu} onClick={onClick}>
        Mine
      </ViewButton>,
    );

    await userEvent.click(screen.getByRole("button", { name: "Mine actions" }));
    expect(screen.getByRole("menu")).toBeInTheDocument();
    expect(onClick).not.toHaveBeenCalled();
  });

  it('puts its "…" beside the view, out of the Tab order', () => {
    render(
      <ViewButton isPressed menu={menu}>
        Mine
      </ViewButton>,
    );

    expect(screen.getByRole("button", { name: "Mine actions" })).toHaveAttribute("tabindex", "-1");
    expect(view("Mine")).not.toContainElement(screen.getByRole("button", { name: "Mine actions" }));
  });
});

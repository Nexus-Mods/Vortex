import { act, render, screen } from "@testing-library/react";
import React, { useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { IOverflowMetrics } from "@/ui/utils/fit_visible/fitVisible";

import {
  OVERFLOW_CONTROL_ATTRIBUTE,
  OVERFLOW_ITEM_ATTRIBUTE,
  useOverflowItems,
} from "./useOverflowItems.hook";

interface IRowProps {
  /** Each item's width. */
  widths: number[];
  /** Something else in the row, which always shows, by its width; none when unset. */
  fixedWidth?: number;
  /** The room the items have, rather than the row's own width. */
  availableWidth?: number | null;
  /** Keeps room for the overflow control even when every item fits. */
  alwaysReserveOverflow?: boolean;
  /** The most controls to show, the overflow control among them. */
  maxVisible?: number;
  /** Takes what was measured. */
  onMeasure?: (metrics: IOverflowMetrics) => void;
  /** The row's padding on each side. */
  padding?: number;
}

/** A row of items, drawing every one while measuring and as many as fit after. */
const Row = ({
  widths,
  fixedWidth,
  availableWidth,
  alwaysReserveOverflow,
  maxVisible,
  onMeasure,
  padding,
}: IRowProps) => {
  const rowRef = useRef<HTMLDivElement>(null);
  const { isMeasuring, visibleCount } = useOverflowItems({
    rowRef,
    itemCount: widths.length,
    signature: widths.join(","),
    availableWidth,
    alwaysReserveOverflow,
    maxVisible,
    onMeasure,
  });

  return (
    <div
      data-testid="row"
      ref={rowRef}
      style={padding === undefined ? undefined : { paddingLeft: padding, paddingRight: padding }}
    >
      {widths
        .map((width, position) => ({ id: `item-${position}`, width }))
        .slice(0, visibleCount)
        .map((item) => (
          <div data-width={item.width} key={item.id} {...{ [OVERFLOW_ITEM_ATTRIBUTE]: true }} />
        ))}

      {(isMeasuring || visibleCount < widths.length) && (
        <div data-width={80} {...{ [OVERFLOW_CONTROL_ATTRIBUTE]: true }} />
      )}

      {fixedWidth !== undefined && <div data-width={fixedWidth} />}

      <output data-testid="state">{`${isMeasuring}:${visibleCount}`}</output>
    </div>
  );
};

describe("useOverflowItems", () => {
  let rowWidth = 300;
  let fontScale = 1;
  let reportResize: (() => void) | undefined;

  // jsdom has no layout: an element is as wide as its data-width, the row as wide as rowWidth.
  beforeEach(() => {
    rowWidth = 300;
    fontScale = 1;
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(
      function (this: HTMLElement) {
        return Number(this.dataset.width ?? 0) * fontScale;
      },
    );
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(
      function (this: HTMLElement) {
        return this.dataset.testid === "row" ? rowWidth : 0;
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

  it("draws everything to measure, then keeps as many items as fit", () => {
    render(<Row widths={[100, 100, 100, 100]} />);

    expect(screen.getByTestId("state")).toHaveTextContent("false:2");
  });

  it("leaves room for anything else laid out in the row", () => {
    rowWidth = 340;
    const { unmount } = render(<Row fixedWidth={40} widths={[100, 100, 100, 100]} />);
    expect(screen.getByTestId("state")).toHaveTextContent("false:2");
    unmount();

    rowWidth = 300;
    render(<Row fixedWidth={40} widths={[100, 100, 100, 100]} />);
    expect(screen.getByTestId("state")).toHaveTextContent("false:1");
  });

  it("fits the room it's given, rather than the row's own width", () => {
    rowWidth = 1000;
    render(<Row availableWidth={220} widths={[100, 100, 100, 100]} />);

    expect(screen.getByTestId("state")).toHaveTextContent("false:1");
  });

  it("keeps room for the overflow control when told to, even when every item fits", () => {
    rowWidth = 400;
    const { unmount } = render(<Row widths={[100, 100, 100, 100]} />);
    expect(screen.getByTestId("state")).toHaveTextContent("false:4");
    unmount();

    render(<Row alwaysReserveOverflow widths={[100, 100, 100, 100]} />);
    expect(screen.getByTestId("state")).toHaveTextContent("false:3");
  });

  it("shows no more than maxVisible controls, the overflow control among them", () => {
    rowWidth = 1000;
    render(<Row maxVisible={2} widths={[100, 100, 100, 100]} />);

    expect(screen.getByTestId("state")).toHaveTextContent("false:1");
  });

  it("counts the row's padding", () => {
    rowWidth = 299;
    render(<Row padding={10} widths={[100, 100, 100, 100]} />);

    expect(screen.getByTestId("state")).toHaveTextContent("false:1");
  });

  it("measures again once the fonts loading as it appeared have loaded", async () => {
    let loaded = () => {};
    const ready = new Promise<void>((resolve) => {
      loaded = resolve;
    });
    Object.defineProperty(document, "fonts", {
      configurable: true,
      value: { status: "loading", ready },
    });
    fontScale = 0.5;
    render(<Row widths={[100, 100, 100, 100]} />);
    expect(screen.getByTestId("state")).toHaveTextContent("false:4");

    fontScale = 1;
    await act(async () => {
      loaded();
      await ready;
    });

    expect(screen.getByTestId("state")).toHaveTextContent("false:2");
    Reflect.deleteProperty(document, "fonts");
  });

  it("measures nothing again for fonts that had loaded before it appeared", async () => {
    const ready = Promise.resolve();
    Object.defineProperty(document, "fonts", {
      configurable: true,
      value: { status: "loaded", ready },
    });
    fontScale = 0.5;
    render(<Row widths={[100, 100, 100, 100]} />);

    fontScale = 1;
    await act(async () => {
      await ready;
    });

    expect(screen.getByTestId("state")).toHaveTextContent("false:4");
    Reflect.deleteProperty(document, "fonts");
  });

  it("hands over what it measured", () => {
    const onMeasure = vi.fn<(metrics: IOverflowMetrics) => void>();
    render(<Row widths={[100, 100]} onMeasure={onMeasure} />);

    expect(onMeasure).toHaveBeenCalledWith(
      expect.objectContaining({ itemWidths: [100, 100], overflowWidth: 80 }),
    );
  });

  it("measures again when the signature changes", () => {
    const { rerender } = render(<Row widths={[100, 100, 100, 100]} />);

    rerender(<Row widths={[150, 150, 150, 150]} />);

    expect(screen.getByTestId("state")).toHaveTextContent("false:1");
  });

  it("waits to measure until the row has width", () => {
    rowWidth = 0;
    render(<Row widths={[100, 100, 100, 100]} />);

    rowWidth = 300;
    act(() => reportResize?.());

    expect(screen.getByTestId("state")).toHaveTextContent("false:2");
  });
});

import { act, render, screen } from "@testing-library/react";
import React, { useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  OVERFLOW_CONTROL_ATTRIBUTE,
  OVERFLOW_FIXED_ATTRIBUTE,
  OVERFLOW_ITEM_ATTRIBUTE,
  useOverflowItems,
} from "./useOverflowItems.hook";

interface IRowProps {
  /** Each item's width. */
  widths: number[];
  /** Something that always shows, by its width; none when unset. */
  fixedWidth?: number;
}

/** A row of items, drawing every one while measuring and as many as fit after. */
const Row = ({ widths, fixedWidth }: IRowProps) => {
  const rowRef = useRef<HTMLDivElement>(null);
  const { isMeasuring, visibleCount } = useOverflowItems({
    rowRef,
    itemCount: widths.length,
    signature: widths.join(","),
  });

  return (
    <div data-testid="row" ref={rowRef}>
      {widths
        .map((width, position) => ({ id: `item-${position}`, width }))
        .slice(0, visibleCount)
        .map((item) => (
          <div data-width={item.width} key={item.id} {...{ [OVERFLOW_ITEM_ATTRIBUTE]: true }} />
        ))}

      {(isMeasuring || visibleCount < widths.length) && (
        <div data-width={80} {...{ [OVERFLOW_CONTROL_ATTRIBUTE]: true }} />
      )}

      {fixedWidth !== undefined && (
        <div data-width={fixedWidth} {...{ [OVERFLOW_FIXED_ATTRIBUTE]: true }} />
      )}

      <output data-testid="state">{`${isMeasuring}:${visibleCount}`}</output>
    </div>
  );
};

describe("useOverflowItems", () => {
  let rowWidth = 300;
  let reportResize: (() => void) | undefined;

  // jsdom has no layout: an element is as wide as its data-width, the row as wide as rowWidth.
  beforeEach(() => {
    rowWidth = 300;
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(
      function (this: HTMLElement) {
        return Number(this.dataset.width ?? 0);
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

  it("leaves room for something that always shows", () => {
    rowWidth = 340;
    const { unmount } = render(<Row fixedWidth={40} widths={[100, 100, 100, 100]} />);
    expect(screen.getByTestId("state")).toHaveTextContent("false:2");
    unmount();

    rowWidth = 300;
    render(<Row fixedWidth={40} widths={[100, 100, 100, 100]} />);
    expect(screen.getByTestId("state")).toHaveTextContent("false:1");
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

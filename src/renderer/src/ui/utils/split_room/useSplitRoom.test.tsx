import { act, render, screen } from "@testing-library/react";
import React, { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { IOverflowMetrics } from "@/ui/utils/fit_visible/fitVisible";

import { SPLIT_ROOM_ATTRIBUTE, useSplitRoom } from "./useSplitRoom.hook";

const metrics = (itemWidths: number[]): IOverflowMetrics => ({
  itemWidths,
  overflowWidth: 60,
  gap: 0,
  padding: 0,
});

interface IRowProps {
  /** Whether the second row is there to share the room. */
  hasSecond?: boolean;
}

/** A row 600 wide holding the two rows that share it and something 100 wide that doesn't. */
const Row = ({ hasSecond = true }: IRowProps) => {
  const { rowRef, onFirstMeasure, onSecondMeasure, secondWidth } = useSplitRoom();

  useEffect(() => {
    onFirstMeasure(metrics([100, 100, 100, 100]));
    onSecondMeasure(metrics([100, 100, 100]));
  }, [onFirstMeasure, onSecondMeasure]);

  return (
    <div data-testid="row" ref={rowRef}>
      <div data-width={0} {...{ [SPLIT_ROOM_ATTRIBUTE]: true }} />
      <div data-width={100} />
      {hasSecond && <div data-width={0} {...{ [SPLIT_ROOM_ATTRIBUTE]: true }} />}
      <output data-testid="width">{String(secondWidth)}</output>
    </div>
  );
};

describe("useSplitRoom", () => {
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(
      function (this: HTMLElement) {
        return Number(this.dataset.width ?? 0);
      },
    );
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(
      function (this: HTMLElement) {
        return this.dataset.testid === "row" ? 600 : 0;
      },
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("splits what the row's other children leave between the two rows", () => {
    render(<Row />);

    expect(screen.getByTestId("width")).toHaveTextContent("160");
  });

  it("sizes nothing while the second row isn't there", async () => {
    render(<Row hasSecond={false} />);
    await act(async () => {});

    expect(screen.getByTestId("width")).toHaveTextContent("null");
  });

  it("sizes the second row once it mounts", async () => {
    const { rerender } = render(<Row hasSecond={false} />);
    await act(async () => {});

    rerender(<Row />);
    await act(async () => {});

    expect(screen.getByTestId("width")).toHaveTextContent("160");
  });

  it("doesn't measure the row again on a render that changes none of its children", async () => {
    const { rerender } = render(<Row />);
    await act(async () => {});
    const getStyle = vi.spyOn(window, "getComputedStyle");

    rerender(<Row />);
    await act(async () => {});

    expect(getStyle).not.toHaveBeenCalled();
  });
});

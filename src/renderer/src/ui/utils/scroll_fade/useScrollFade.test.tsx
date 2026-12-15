import { act, render, screen } from "@testing-library/react";
import React from "react";
import { describe, expect, it } from "vitest";

import { useScrollFade } from "./useScrollFade.hook";

const Area = () => {
  const { ref, isScrolledDown, isScrolledToEnd, isOverflowing } = useScrollFade<HTMLDivElement>();

  return (
    <div
      data-overflowing={isOverflowing}
      data-scrolled-down={isScrolledDown}
      data-scrolled-to-end={isScrolledToEnd}
      data-testid="area"
      ref={ref}
    />
  );
};

interface IScrollToOptions {
  /** The element to scroll. */
  element: HTMLElement;
  /** How far down to scroll it, in pixels. */
  top: number;
}

const scrollTo = ({ element, top }: IScrollToOptions) =>
  act(() => {
    element.scrollTop = top;
    element.dispatchEvent(new Event("scroll"));
  });

describe("useScrollFade", () => {
  it("isn't scrolled down at the top", () => {
    render(<Area />);

    expect(screen.getByTestId("area")).toHaveAttribute("data-scrolled-down", "false");
  });

  it("is scrolled down once the area scrolls, and not again back at the top", () => {
    render(<Area />);
    const area = screen.getByTestId("area");

    scrollTo({ element: area, top: 40 });
    expect(area).toHaveAttribute("data-scrolled-down", "true");

    scrollTo({ element: area, top: 0 });
    expect(area).toHaveAttribute("data-scrolled-down", "false");
  });

  it("overflows while its content is taller than it", () => {
    render(<Area />);
    const area = screen.getByTestId("area");

    Object.defineProperty(area, "scrollHeight", { configurable: true, value: 400 });
    Object.defineProperty(area, "clientHeight", { configurable: true, value: 100 });
    scrollTo({ element: area, top: 0 });

    expect(area).toHaveAttribute("data-overflowing", "true");
  });

  it("is scrolled to its end once scrolled as far as its content goes, and not before", () => {
    render(<Area />);
    const area = screen.getByTestId("area");
    Object.defineProperty(area, "scrollHeight", { configurable: true, value: 400 });
    Object.defineProperty(area, "clientHeight", { configurable: true, value: 100 });

    scrollTo({ element: area, top: 200 });
    expect(area).toHaveAttribute("data-scrolled-to-end", "false");

    scrollTo({ element: area, top: 300 });
    expect(area).toHaveAttribute("data-scrolled-to-end", "true");
  });

  it("doesn't overflow while its content fits", () => {
    render(<Area />);

    expect(screen.getByTestId("area")).toHaveAttribute("data-overflowing", "false");
  });
});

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

const scrollTo = (element: HTMLElement, top: number) =>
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

    scrollTo(area, 40);
    expect(area).toHaveAttribute("data-scrolled-down", "true");

    scrollTo(area, 0);
    expect(area).toHaveAttribute("data-scrolled-down", "false");
  });

  it("overflows while its content is taller than it", () => {
    render(<Area />);
    const area = screen.getByTestId("area");

    Object.defineProperty(area, "scrollHeight", { configurable: true, value: 400 });
    Object.defineProperty(area, "clientHeight", { configurable: true, value: 100 });
    scrollTo(area, 0);

    expect(area).toHaveAttribute("data-overflowing", "true");
  });

  it("is scrolled to its end once scrolled as far as its content goes, and not before", () => {
    render(<Area />);
    const area = screen.getByTestId("area");
    Object.defineProperty(area, "scrollHeight", { configurable: true, value: 400 });
    Object.defineProperty(area, "clientHeight", { configurable: true, value: 100 });

    scrollTo(area, 200);
    expect(area).toHaveAttribute("data-scrolled-to-end", "false");

    scrollTo(area, 300);
    expect(area).toHaveAttribute("data-scrolled-to-end", "true");
  });

  it("doesn't overflow while its content fits", () => {
    render(<Area />);

    expect(screen.getByTestId("area")).toHaveAttribute("data-overflowing", "false");
  });
});

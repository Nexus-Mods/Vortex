import { act, render, screen } from "@testing-library/react";
import React from "react";
import { describe, expect, it } from "vitest";

import { FilterScrollArea } from "./FilterScrollArea";

const overflow = (area: HTMLElement) =>
  act(() => {
    Object.defineProperty(area, "scrollHeight", { configurable: true, value: 800 });
    Object.defineProperty(area, "clientHeight", { configurable: true, value: 560 });
    area.dispatchEvent(new Event("scroll"));
  });

interface IScrollToOptions {
  /** The scroll area. */
  area: HTMLElement;
  /** How far down to scroll it, in pixels. */
  top: number;
}

const scrollTo = ({ area, top }: IScrollToOptions) =>
  act(() => {
    area.scrollTop = top;
    area.dispatchEvent(new Event("scroll"));
  });

describe("FilterScrollArea", () => {
  it("shows its children", () => {
    render(
      <FilterScrollArea>
        <div data-testid="rows" />
      </FilterScrollArea>,
    );

    expect(screen.getByTestId("filter-scroll-area")).toContainElement(screen.getByTestId("rows"));
  });

  it("positions its children's absolute parts within itself, so they can't stretch the menu", () => {
    render(<FilterScrollArea>rows</FilterScrollArea>);

    expect(screen.getByTestId("filter-scroll-area")).toHaveClass("relative");
  });

  it("gives way when the panel has less room than its height, keeping the reset in view", () => {
    render(<FilterScrollArea>rows</FilterScrollArea>);

    expect(screen.getByTestId("filter-scroll-area")).toHaveClass("shrink");
  });

  it("has no scrollbar to narrow its rows, nor a strip kept clear of its fades", () => {
    render(<FilterScrollArea>rows</FilterScrollArea>);
    const area = screen.getByTestId("filter-scroll-area");

    expect(area).toHaveClass("scrollbar-none");
    expect(area).toHaveClass("[--scrollbar-size:0px]");
  });

  it("isn't faded while its children fit", () => {
    render(<FilterScrollArea>rows</FilterScrollArea>);

    expect(screen.getByTestId("filter-scroll-area")).not.toHaveClass("scroll-fade");
  });

  it("fades its bottom edge, not its top, once its children overflow it", () => {
    render(<FilterScrollArea>rows</FilterScrollArea>);
    const area = screen.getByTestId("filter-scroll-area");

    overflow(area);

    expect(area).toHaveClass("scroll-fade");
    expect(area).not.toHaveClass("scroll-fade-top");
  });

  it("stops fading its bottom edge once scrolled to its end", () => {
    render(<FilterScrollArea>rows</FilterScrollArea>);
    const area = screen.getByTestId("filter-scroll-area");

    overflow(area);
    expect(area).not.toHaveClass("scroll-fade-bottom-none");

    scrollTo({ area, top: 240 });
    expect(area).toHaveClass("scroll-fade-bottom-none");
  });

  it("fades its top edge too once scrolled down", () => {
    render(<FilterScrollArea>rows</FilterScrollArea>);
    const area = screen.getByTestId("filter-scroll-area");

    overflow(area);
    scrollTo({ area, top: 40 });

    expect(area).toHaveClass("scroll-fade-top");
  });
});

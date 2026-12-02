import { describe, expect, it } from "vitest";

import type { IOverflowMetrics } from "@/ui/utils/fit_visible/fitVisible";

import { splitRoom } from "./splitRoom";

/** A row's widths: its items, its overflow control 60 wide, and what else it always shows. */
const row = (itemWidths: number[], fixedWidths: number[] = []): IOverflowMetrics => ({
  itemWidths,
  fixedWidths,
  overflowWidth: 60,
  gap: 0,
  padding: 0,
});

describe("splitRoom", () => {
  it("gives the second row all it needs when both fit", () => {
    expect(splitRoom({ room: 1000, first: row([100, 100]), second: row([100, 100]) })).toBe(200);
  });

  it("hands out items one at a time to whichever row uses less, until neither fits another", () => {
    const first = row([100, 100, 100, 100]);
    const second = row([100, 100, 100]);

    expect(splitRoom({ room: 500, first, second })).toBe(160);
  });

  it("gives the other row the room one can't use", () => {
    const first = row([100, 400]);
    const second = row([50, 50, 50, 50, 50, 50]);

    expect(splitRoom({ room: 500, first, second })).toBe(300);
  });

  it("counts what each row always shows", () => {
    const first = row([100, 100]);
    const second = row([100, 100], [80]);

    expect(splitRoom({ room: 400, first, second })).toBe(240);
  });

  it("gives the second row all it needs before the first has been measured", () => {
    expect(splitRoom({ room: 300, first: null, second: row([100, 100]) })).toBe(200);
  });
});

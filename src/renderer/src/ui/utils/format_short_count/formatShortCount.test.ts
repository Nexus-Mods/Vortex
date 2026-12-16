import { describe, expect, it } from "vitest";

import { formatShortCount } from "./formatShortCount";

describe("formatShortCount", () => {
  it("shows counts under a thousand in full", () => {
    expect(formatShortCount(0)).toBe("0");
    expect(formatShortCount(123)).toBe("123");
    expect(formatShortCount(999)).toBe("999");
  });

  it("abbreviates larger counts to one decimal", () => {
    expect(formatShortCount(1234)).toBe("1.2k");
    expect(formatShortCount(12345)).toBe("12.3k");
    expect(formatShortCount(1234567)).toBe("1.2m");
  });

  it("rounds down, never up", () => {
    expect(formatShortCount(19990)).toBe("19.9k");
    expect(formatShortCount(999999)).toBe("999.9k");
    expect(formatShortCount(1999999)).toBe("1.9m");
  });

  it("drops a trailing .0", () => {
    expect(formatShortCount(1000)).toBe("1k");
    expect(formatShortCount(20000)).toBe("20k");
    expect(formatShortCount(1000000)).toBe("1m");
  });
});

import { describe, expect, it } from "vitest";

import { formatCount } from "./formatCount";

describe("formatCount", () => {
  it("groups a count for the language", () => {
    expect(formatCount({ count: 23757, language: "en" })).toBe("23,757");
    expect(formatCount({ count: 23757, language: "de" })).toBe("23.757");
  });

  it("falls back rather than throwing for a language tag that isn't valid", () => {
    expect(() => formatCount({ count: 23757, language: "pt_BR" })).not.toThrow();
    expect(formatCount({ count: 23757, language: "pt_BR" })).toBe(
      new Intl.NumberFormat().format(23757),
    );
  });
});

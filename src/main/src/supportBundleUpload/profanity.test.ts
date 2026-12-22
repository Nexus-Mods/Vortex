import { describe, expect, it } from "vitest";

import { maskProfanity } from "./profanity";

describe("maskProfanity", () => {
  it("leaves clean text alone", () => {
    const text = "Deployment fails after the update";
    expect(maskProfanity(text)).toEqual({ text, masked: false });
  });

  it("masks a profane word, keeping its first letter", () => {
    expect(maskProfanity("the fucking deploy wiped my mods")).toEqual({
      text: "the f***ing deploy wiped my mods",
      masked: true,
    });
  });

  // Letters spaced or dotted apart ("f u c k") are not caught; this filter is deliberately basic.
  it.each(["sh1t", "fuuuuck", "FUCK"])("masks the disguised spelling %j", (word) => {
    const result = maskProfanity(`this is ${word}`);
    expect(result.masked).toBe(true);
    expect(result.text).not.toContain(word);
  });

  it.each(["Scunthorpe", "assassin", "class", "Dickens", "shitake"])(
    "leaves the innocent word %j alone",
    (word) => {
      expect(maskProfanity(`mod for ${word}`)).toEqual({ text: `mod for ${word}`, masked: false });
    },
  );

  it("keeps the text the same length, so it stays within the description limit", () => {
    const text = "shit, it crashed again and the fucking log is empty";
    expect(maskProfanity(text).text).toHaveLength(text.length);
  });
});

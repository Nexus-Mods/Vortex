import { describe, it, expect } from "vitest";

import { knownArchiveExt, registerArchiveExtension } from "./archives";

describe("knownArchiveExt", () => {
  it("recognizes built-in archive extensions", () => {
    expect(knownArchiveExt("downloads/mod.zip")).toBe(true);
  });

  it("rejects unknown extensions", () => {
    expect(knownArchiveExt("notes.txt")).toBe(false);
  });

  it("recognizes extensions registered via registerArchiveType", () => {
    registerArchiveExtension("customfmt");
    expect(knownArchiveExt("mods/example.customfmt")).toBe(true);
  });
});

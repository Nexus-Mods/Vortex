import { describe, expect, it } from "vitest";

import { mergeIni, parseIni, serializeIni } from "./iniText";

describe("parseIni", () => {
  it("reads sections and keys in order", () => {
    const data = parseIni(
      "[General]\r\nsLanguage=ENGLISH\r\nuGridsToLoad=5\r\n[Display]\r\niSize W=1920\r\n",
    );

    expect(Object.keys(data)).toEqual(["General", "Display"]);
    expect(Object.entries(data.General)).toEqual([
      ["sLanguage", "ENGLISH"],
      ["uGridsToLoad", "5"],
    ]);
    expect(data.Display).toEqual({ "iSize W": "1920" });
  });

  it("drops comment lines", () => {
    expect(parseIni("; a comment\n[General]\n  ; indented\nsLanguage=ENGLISH\n")).toEqual({
      General: { sLanguage: "ENGLISH" },
    });
  });

  it("keeps ; and # inside a value", () => {
    expect(parseIni("[Archive]\nsResourceArchiveList=a.bsa;b.bsa # c\n")).toEqual({
      Archive: { sResourceArchiveList: "a.bsa;b.bsa # c" },
    });
  });

  it("keeps an = inside a value", () => {
    expect(parseIni("[General]\nsIntroSequence=a=b\n")).toEqual({
      General: { sIntroSequence: "a=b" },
    });
  });

  it("reads a header with a comment after it", () => {
    expect(parseIni("[Display] ; note\niSize W=1920\n")).toEqual({
      Display: { "iSize W": "1920" },
    });
  });

  it("ignores a repeated section, whatever its case", () => {
    expect(parseIni("[General]\na=1\n[Display]\nb=2\n[general]\nc=3\n")).toEqual({
      General: { a: "1" },
      Display: { b: "2" },
    });
  });

  it("keeps the first of a repeated key", () => {
    expect(parseIni("[General]\nsLanguage=ENGLISH\nSLANGUAGE=FRENCH\n")).toEqual({
      General: { sLanguage: "ENGLISH" },
    });
  });
});

describe("mergeIni", () => {
  it("writes onto the existing spelling", () => {
    expect(
      mergeIni(
        { Archive: { bInvalidateOlderFiles: "0" } },
        { ARCHIVE: { BINVALIDATEOLDERFILES: "1" } },
      ),
    ).toEqual({ Archive: { bInvalidateOlderFiles: "1" } });
  });

  it("adds what the target lacks", () => {
    expect(mergeIni({ General: { a: "1" } }, { General: { b: "2" }, Display: { c: "3" } })).toEqual(
      { General: { a: "1", b: "2" }, Display: { c: "3" } },
    );
  });
});

describe("serializeIni", () => {
  it("writes sections and keys in order", () => {
    expect(
      serializeIni({ General: { sLanguage: "ENGLISH" }, Display: { "iSize W": "1920" } }),
    ).toBe("[General]\r\nsLanguage=ENGLISH\r\n\r\n[Display]\r\niSize W=1920\r\n");
  });

  it("round-trips what it parses", () => {
    const text =
      "[General]\r\nsLanguage=ENGLISH\r\n\r\n[Archive]\r\nsResourceArchiveList=a.bsa;b.bsa\r\n";

    expect(serializeIni(parseIni(text))).toBe(text);
  });
});

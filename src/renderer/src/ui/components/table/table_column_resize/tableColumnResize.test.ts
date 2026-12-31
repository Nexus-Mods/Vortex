import { describe, expect, it } from "vitest";

import {
  columnTrack,
  columnTracks,
  DEFAULT_COLUMN_WIDTH,
  isResizable,
  keptWidth,
  minColumnWidth,
} from "./tableColumnResize";

describe("minColumnWidth", () => {
  it("is the column's own least", () => {
    expect(minColumnWidth({ width: "160px", minWidth: 120 })).toBe(120);
  });

  it("is 60px for a column without one, whatever its width", () => {
    expect(minColumnWidth({ width: "160px" })).toBe(60);
    expect(minColumnWidth({ width: "minmax(120px, 1fr)" })).toBe(60);
    expect(minColumnWidth({})).toBe(60);
  });
});

describe("isResizable", () => {
  it("is any column, unless it says not", () => {
    expect(isResizable({})).toBe(true);
    expect(isResizable({ resizable: false })).toBe(false);
  });
});

describe("columnTrack", () => {
  it("is the column's own track until it's resized", () => {
    expect(columnTrack({ width: "160px" })).toBe("160px");
    expect(columnTrack({})).toBe(DEFAULT_COLUMN_WIDTH);
  });

  it("fixes a fixed column at its resized width", () => {
    expect(columnTrack({ width: "160px" }, 240)).toBe("240px");
  });

  it("stops a column that shared what's left doing so, at its resized width", () => {
    expect(columnTrack({}, 400)).toBe("400px");
  });

  it("keeps a column kept at least a width sharing what's left above it", () => {
    expect(columnTrack({}, { atLeast: 500 })).toBe("minmax(500px, 1fr)");
    expect(columnTrack({ minWidth: 280 }, { atLeast: 100 })).toBe("minmax(280px, 1fr)");
  });

  it("never goes below the column's least", () => {
    expect(columnTrack({ width: "160px" }, 40)).toBe("60px");
    expect(columnTrack({ width: "160px", minWidth: 100 }, 80)).toBe("100px");
  });
});

describe("columnTracks", () => {
  const NAME = { id: "name" };
  const SIZE = { id: "size", width: "80px" as const };
  const ACTIONS = { id: "actions", width: "120px" as const, sticky: "end" as const };
  const none = () => undefined;

  it("leaves what's left to a column that shares it", () => {
    expect(columnTracks([NAME, SIZE, ACTIONS], none, true)).toEqual([
      DEFAULT_COLUMN_WIDTH,
      "80px",
      "120px",
    ]);
  });

  it("gives what's left to a gap before the sticky column once none shares it", () => {
    const widths: { [id: string]: number } = { name: 400 };
    expect(columnTracks([NAME, SIZE, ACTIONS], (id) => widths[id], true)).toEqual([
      "400px",
      "80px",
      "minmax(0, 1fr)",
      "120px",
    ]);
  });

  it("puts the gap last without a sticky column", () => {
    expect(columnTracks([SIZE], none, true)).toEqual(["80px", "minmax(0, 1fr)"]);
  });

  it("leaves a table whose columns don't resize as its columns have it", () => {
    expect(columnTracks([SIZE, ACTIONS], () => 300, false)).toEqual(["80px", "120px"]);
  });

  it("keeps a column that can't be resized at its own width", () => {
    expect(columnTracks([{ ...SIZE, resizable: false }], () => 300, true)).toEqual([
      "80px",
      "minmax(0, 1fr)",
    ]);
  });
});

describe("keptWidth", () => {
  it("keeps a width either side of the column's own, rounded", () => {
    expect(keptWidth({ width: "160px" }, 200.4)).toBe(200);
    expect(keptWidth({ width: "160px" }, 90.4)).toBe(90);
  });

  it("keeps no narrower than the column's least", () => {
    expect(keptWidth({ width: "160px" }, 20)).toBe(60);
    expect(keptWidth({ width: "160px", minWidth: 100 }, 80)).toBe(100);
  });

  it("keeps nothing for a fixed column back at its own width", () => {
    expect(keptWidth({ width: "160px" }, 160.3)).toBeUndefined();
  });

  it("keeps a column that shares what's left at its least, as its own would fill the table", () => {
    expect(keptWidth({ minWidth: 280 }, 280)).toBe(280);
    expect(keptWidth({ minWidth: 280 }, 200)).toBe(280);
  });
});

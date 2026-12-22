import { renderHook } from "@testing-library/react";
import { useContext } from "react";
import { describe, expect, it, vi } from "vitest";

import { createSafeArea, SafeAreaContext } from "./safeArea";

const row = () => document.createElement("button");

const release = () => {};

describe("createSafeArea", () => {
  it("runs a row's hover straight away while nothing holds the rows", () => {
    const enter = vi.fn<() => void>();

    createSafeArea().hover({ row: row(), enter });

    expect(enter).toHaveBeenCalledOnce();
  });

  it("holds a row's hover back while a submenu's safe area is open", () => {
    const area = createSafeArea();
    const enter = vi.fn<() => void>();
    area.start({ release });

    area.hover({ row: row(), enter });

    expect(enter).not.toHaveBeenCalled();
  });

  it("runs the hover of the row the pointer is on as the safe area ends", () => {
    const area = createSafeArea();
    const passed = vi.fn<() => void>();
    const under = vi.fn<() => void>();
    const { end } = area.start({ release });
    const first = row();
    area.hover({ row: first, enter: passed });
    area.leave(first);
    area.hover({ row: row(), enter: under });

    end();

    expect(passed).not.toHaveBeenCalled();
    expect(under).toHaveBeenCalledOnce();
  });

  it("runs nothing as it ends once the pointer has left every row", () => {
    const area = createSafeArea();
    const enter = vi.fn<() => void>();
    const { end } = area.start({ release });
    const left = row();
    area.hover({ row: left, enter });
    area.leave(left);

    end();

    expect(enter).not.toHaveBeenCalled();
  });

  it("runs hovers straight away again once it has ended", () => {
    const area = createSafeArea();
    const enter = vi.fn<() => void>();
    area.start({ release }).end();

    area.hover({ row: row(), enter });

    expect(enter).toHaveBeenCalledOnce();
  });

  // A newer submenu's safe area replaces the one before; the old one ending late mustn't free
  // the rows the new one holds.
  it("keeps holding rows when an earlier safe area ends after a later one started", () => {
    const area = createSafeArea();
    const enter = vi.fn<() => void>();
    const { end: endEarlier } = area.start({ release });
    area.start({ release });

    endEarlier();
    area.hover({ row: row(), enter });

    expect(enter).not.toHaveBeenCalled();
  });

  it("drops a held hover without running it once cancelled", () => {
    const area = createSafeArea();
    const enter = vi.fn<() => void>();
    const { end } = area.start({ release });
    area.hover({ row: row(), enter });

    area.cancel();
    end();

    expect(enter).not.toHaveBeenCalled();
  });

  it("stops holding rows once cancelled", () => {
    const onHolding = vi.fn<(holding: boolean) => void>();
    const area = createSafeArea({ onHolding });
    const enter = vi.fn<() => void>();
    area.start({ release });

    area.cancel();
    area.hover({ row: row(), enter });

    expect(enter).toHaveBeenCalledOnce();
    expect(onHolding).toHaveBeenLastCalledWith(false);
  });

  it("releases the row's own watch of the pointer once cancelled", () => {
    const area = createSafeArea();
    const releaseRow = vi.fn<(options: { closes: boolean }) => void>();
    area.start({ release: releaseRow });

    area.cancel();

    expect(releaseRow).toHaveBeenCalledExactlyOnceWith({ closes: false });
  });

  it("drops its own held hover without running it, leaving a newer safe area alone", () => {
    const area = createSafeArea();
    const enter = vi.fn<() => void>();
    const { drop } = area.start({ release });
    area.hover({ row: row(), enter });

    drop();

    expect(enter).not.toHaveBeenCalled();
  });

  it("leaves a newer safe area holding rows when an older one drops", () => {
    const area = createSafeArea();
    const enter = vi.fn<() => void>();
    const { drop } = area.start({ release });
    area.start({ release });

    drop();
    area.hover({ row: row(), enter });

    expect(enter).not.toHaveBeenCalled();
  });

  it("releases a running safe area, closing its row's panel, as a newer one replaces it", () => {
    const area = createSafeArea();
    const releaseOlder = vi.fn<(options: { closes: boolean }) => void>();
    area.start({ release: releaseOlder });

    area.start({ release });

    expect(releaseOlder).toHaveBeenCalledExactlyOnceWith({ closes: true });
  });

  it("says when it starts and ends holding rows", () => {
    const onHolding = vi.fn<(holding: boolean) => void>();
    const area = createSafeArea({ onHolding });

    const { end } = area.start({ release });
    end();

    expect(onHolding.mock.calls).toEqual([[true], [false]]);
  });
});

describe("SafeAreaContext", () => {
  it("never holds a row back outside a menu", () => {
    const { result } = renderHook(() => useContext(SafeAreaContext));
    const enter = vi.fn<() => void>();
    result.current.start({ release });

    result.current.hover({ row: row(), enter });

    expect(enter).toHaveBeenCalledOnce();
  });
});

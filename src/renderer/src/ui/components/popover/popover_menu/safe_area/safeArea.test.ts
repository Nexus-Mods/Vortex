import { describe, expect, it, vi } from "vitest";

import { createSafeArea } from "./safeArea";

const row = () => document.createElement("button");

describe("createSafeArea", () => {
  it("runs a row's hover straight away while nothing holds the rows", () => {
    const enter = vi.fn<() => void>();

    createSafeArea().hover(row(), enter);

    expect(enter).toHaveBeenCalledOnce();
  });

  it("holds a row's hover back while a submenu's safe area is open", () => {
    const area = createSafeArea();
    const enter = vi.fn<() => void>();
    area.start();

    area.hover(row(), enter);

    expect(enter).not.toHaveBeenCalled();
  });

  it("runs the hover of the row the pointer is on as the safe area ends", () => {
    const area = createSafeArea();
    const passed = vi.fn<() => void>();
    const under = vi.fn<() => void>();
    const end = area.start();
    const first = row();
    area.hover(first, passed);
    area.leave(first);
    area.hover(row(), under);

    end();

    expect(passed).not.toHaveBeenCalled();
    expect(under).toHaveBeenCalledOnce();
  });

  it("runs nothing as it ends once the pointer has left every row", () => {
    const area = createSafeArea();
    const enter = vi.fn<() => void>();
    const end = area.start();
    const left = row();
    area.hover(left, enter);
    area.leave(left);

    end();

    expect(enter).not.toHaveBeenCalled();
  });

  it("runs hovers straight away again once it has ended", () => {
    const area = createSafeArea();
    const enter = vi.fn<() => void>();
    area.start()();

    area.hover(row(), enter);

    expect(enter).toHaveBeenCalledOnce();
  });

  // A newer submenu's safe area replaces the one before; the old one ending late mustn't free
  // the rows the new one holds.
  it("keeps holding rows when an earlier safe area ends after a later one started", () => {
    const area = createSafeArea();
    const enter = vi.fn<() => void>();
    const endEarlier = area.start();
    area.start();

    endEarlier();
    area.hover(row(), enter);

    expect(enter).not.toHaveBeenCalled();
  });
});

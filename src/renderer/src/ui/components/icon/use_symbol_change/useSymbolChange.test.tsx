import { render, waitFor } from "@testing-library/react";
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Icon, type ISymbolIconProps } from "../Icon";

describe("useSymbolChange", () => {
  let animate: ReturnType<typeof vi.fn>;
  let finishes: Array<() => void>;
  let play: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    finishes = [];
    play = vi.fn();
    animate = vi.fn(() => ({
      finished: new Promise<void>((resolve) => finishes.push(resolve)),
      pause: vi.fn(),
      play,
      cancel: vi.fn(),
    }));
    HTMLElement.prototype.animate = animate as unknown as HTMLElement["animate"];
  });

  afterEach(() => {
    delete (HTMLElement.prototype as Partial<HTMLElement>).animate;
  });

  const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));

  const renderChanging = (props: Partial<ISymbolIconProps> = {}) => {
    const { container, rerender } = render(<Icon name="home" {...props} />);
    const icon = () => container.querySelector<HTMLElement>(".nxm-icon-symbol");
    const leaving = () => container.querySelector<HTMLElement>(".nxm-icon-leaving");
    const change = (next: Partial<ISymbolIconProps>) =>
      rerender(<Icon name="home" {...props} {...next} />);

    return { icon, leaving, change };
  };

  it("doesn't animate when first drawn", async () => {
    const { leaving } = renderChanging();
    await nextFrame();
    expect(animate).not.toHaveBeenCalled();
    expect(leaving()).toBeNull();
  });

  it("blurs the symbol it replaces away over the new one", () => {
    const { icon, leaving, change } = renderChanging();
    change({ name: "search" });
    expect(leaving()).toHaveAttribute("data-symbol", "home");
    expect(icon()).toHaveAttribute("data-symbol", "search");
    expect(animate).toHaveBeenCalledWith(
      expect.any(Array),
      expect.objectContaining({ pseudoElement: "::before" }),
    );
  });

  it("holds the blur at its start until two frames on", async () => {
    const { change } = renderChanging();
    change({ name: "search" });
    await nextFrame();
    expect(play).not.toHaveBeenCalled();
    await waitFor(() => expect(play).toHaveBeenCalled());
  });

  it("drops the replaced symbol once it has blurred away", async () => {
    const { leaving, change } = renderChanging();
    change({ name: "search" });
    finishes.forEach((finish) => finish());
    await waitFor(() => expect(leaving()).toBeNull());
  });

  it("blurs the replaced symbol away with the fill it was drawn with", () => {
    const { leaving, change } = renderChanging({ name: "keep_off", filled: false });
    change({ name: "keep", filled: true });
    expect(leaving()?.style.fontVariationSettings).toBe('"FILL" 0');
  });

  it("fades a new fill rather than blurring", () => {
    const { leaving, change } = renderChanging({ filled: false });
    change({ filled: true });
    expect(animate).toHaveBeenCalledWith(
      [
        expect.objectContaining({ fontVariationSettings: '"FILL" 0' }),
        expect.objectContaining({ fontVariationSettings: '"FILL" 1' }),
      ],
      expect.anything(),
    );
    expect(leaving()).toBeNull();
  });

  it("turns to a new rotation", () => {
    const { change } = renderChanging({ rotation: 0 });
    change({ rotation: 90 });
    expect(animate).toHaveBeenCalledWith(
      [expect.objectContaining({ rotate: "0deg" }), expect.objectContaining({ rotate: "90deg" })],
      expect.anything(),
    );
  });

  it("changes at once when it isn't animated", async () => {
    const { leaving, change } = renderChanging({ animated: false });
    change({ name: "search", filled: true });
    await nextFrame();
    expect(animate).not.toHaveBeenCalled();
    expect(leaving()).toBeNull();
  });
});

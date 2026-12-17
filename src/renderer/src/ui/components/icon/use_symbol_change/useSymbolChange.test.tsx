import { render, waitFor } from "@testing-library/react";
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Icon, type ISymbolIconProps } from "../Icon";

/** A stand-in for a Web Animation, which jsdom and happy-dom don't have. */
interface IFakeAnimation {
  keyframes: Keyframe[];
  options: KeyframeAnimationOptions;
  playState: AnimationPlayState;
  finished: Promise<void>;
  finish: () => void;
  pause: () => void;
  play: () => void;
  cancel: () => void;
}

describe("useSymbolChange", () => {
  let animations: IFakeAnimation[];

  beforeEach(() => {
    animations = [];
    HTMLElement.prototype.animate = vi.fn(
      (keyframes: Keyframe[], options: KeyframeAnimationOptions) => {
        let resolve = () => undefined as void;
        let reject = (_error: Error) => undefined as void;
        const finished = new Promise<void>((onResolve, onReject) => {
          resolve = onResolve;
          reject = onReject;
        });
        // Handled, as a browser marks it, so a cancel isn't an unhandled rejection.
        finished.catch(() => undefined);
        const animation: IFakeAnimation = {
          keyframes,
          options,
          playState: "running",
          finished,
          finish: () => {
            animation.playState = "finished";
            resolve();
          },
          pause: () => {
            animation.playState = "paused";
          },
          play: () => {
            animation.playState = "running";
          },
          cancel: () => {
            animation.playState = "idle";
            reject(new Error("cancelled"));
          },
        };
        animations.push(animation);
        return animation;
      },
    ) as unknown as HTMLElement["animate"];
  });

  afterEach(() => {
    delete (HTMLElement.prototype as Partial<HTMLElement>).animate;
    vi.restoreAllMocks();
  });

  const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));
  const playing = () => animations.filter(({ playState }) => playState === "running");
  /** The latest animation of a property, on the symbol itself or one blurring away. */
  const lastOf = (property: string) =>
    animations.findLast(({ keyframes }) => property in (keyframes[0] ?? {}));

  /** Stands in for what the browser shows part-way through an animation. */
  const showPartWay = (shown: Partial<CSSStyleDeclaration>) =>
    vi.spyOn(window, "getComputedStyle").mockReturnValue(shown as CSSStyleDeclaration);

  const renderChanging = (props: Partial<ISymbolIconProps> = {}) => {
    const { container, rerender, unmount } = render(<Icon name="home" {...props} />);
    const icon = () => container.querySelector<HTMLElement>(".nxm-icon-symbol");
    const leaving = () => [...container.querySelectorAll<HTMLElement>(".nxm-icon-leaving")];
    const change = (next: Partial<ISymbolIconProps>) =>
      rerender(<Icon name="home" {...props} {...next} />);

    return { icon, leaving, change, unmount };
  };

  it("doesn't animate when first drawn", async () => {
    const { leaving } = renderChanging();
    await nextFrame();
    expect(animations).toEqual([]);
    expect(leaving()).toEqual([]);
  });

  it("blurs the symbol it replaces away over the new one", () => {
    const { icon, leaving, change } = renderChanging();
    change({ name: "search" });
    expect(leaving().map((symbol) => symbol.dataset.symbol)).toEqual(["home"]);
    expect(icon()).toHaveAttribute("data-symbol", "search");
    expect(animations.some(({ options }) => options.pseudoElement === "::before")).toBe(true);
  });

  it("settles a turn fast and fades a blur evenly", () => {
    const { change } = renderChanging({ rotation: 0 });
    change({ name: "search", rotation: 90 });
    expect(lastOf("rotate")?.options.easing).toBe("cubic-bezier(0.2, 0.8, 0.2, 1)");
    expect(lastOf("filter")?.options.easing).toBe("ease");
  });

  it("holds the blur at its start until two frames on", async () => {
    const { change } = renderChanging();
    change({ name: "search" });
    await nextFrame();
    expect(playing()).toEqual([]);
    await waitFor(() => expect(playing()).not.toEqual([]));
  });

  it("finishes a held change rather than leave it at its start", () => {
    const { change, unmount } = renderChanging();
    change({ name: "search" });
    unmount();
    expect(animations.map(({ playState }) => playState)).toEqual(animations.map(() => "finished"));
  });

  it("drops the replaced symbol once it has blurred away", async () => {
    const { leaving, change } = renderChanging();
    change({ name: "search" });
    animations.forEach((animation) => animation.finish());
    await waitFor(() => expect(leaving()).toEqual([]));
  });

  it("blurs the replaced symbol away with the fill it was drawn with", () => {
    const { leaving, change } = renderChanging({ name: "keep_off", filled: false });
    change({ name: "keep", filled: true });
    expect(leaving()[0]?.style.fontVariationSettings).toBe('"FILL" 0');
  });

  it("fades a new fill rather than blurring", () => {
    const { leaving, change } = renderChanging({ filled: false });
    change({ filled: true });
    expect(lastOf("fontVariationSettings")?.keyframes).toEqual([
      expect.objectContaining({ fontVariationSettings: '"FILL" 0' }),
      expect.objectContaining({ fontVariationSettings: '"FILL" 1' }),
    ]);
    expect(leaving()).toEqual([]);
  });

  it("animates only what changed", () => {
    const { change } = renderChanging({ filled: false, rotation: 0 });
    change({ filled: true, rotation: 0 });
    expect(lastOf("rotate")).toBeUndefined();
  });

  it("turns to a new rotation", () => {
    const { change } = renderChanging({ rotation: 0 });
    change({ rotation: 90 });
    expect(lastOf("rotate")?.keyframes).toEqual([
      expect.objectContaining({ rotate: "0deg" }),
      expect.objectContaining({ rotate: "90deg" }),
    ]);
  });

  it("changes at once while the app turns motion down", async () => {
    document.documentElement.dataset.reduceMotion = "true";
    const { leaving, change } = renderChanging();
    change({ name: "search", rotation: 90 });
    await nextFrame();
    delete document.documentElement.dataset.reduceMotion;
    expect(animations).toEqual([]);
    expect(leaving()).toEqual([]);
  });

  it("changes at once when it isn't animated", async () => {
    const { leaving, change } = renderChanging({ animated: false });
    change({ name: "search", filled: true });
    await nextFrame();
    expect(animations).toEqual([]);
    expect(leaving()).toEqual([]);
  });

  describe("a change mid-way", () => {
    it("turns back from where it's turned to", async () => {
      const { change } = renderChanging({ rotation: 0 });
      change({ rotation: 90 });
      await waitFor(() => expect(playing()).not.toEqual([]));

      showPartWay({ rotate: "45deg", fontVariationSettings: "normal" });
      change({ rotation: 0 });

      expect(lastOf("rotate")?.keyframes).toEqual([
        expect.objectContaining({ rotate: "45deg" }),
        expect.objectContaining({ rotate: "0deg" }),
      ]);
    });

    it("keeps turning when the fill changes mid-turn", async () => {
      const { change } = renderChanging({ filled: false, rotation: 0 });
      change({ filled: false, rotation: 90 });
      await waitFor(() => expect(playing()).not.toEqual([]));

      showPartWay({ rotate: "45deg", fontVariationSettings: '"FILL" 0' });
      change({ filled: true, rotation: 90 });

      expect(lastOf("rotate")?.playState).toBe("running");
    });

    it("keeps a replaced symbol blurring away and blurs the next away from how it shows", async () => {
      const { leaving, change } = renderChanging();
      change({ name: "search" });
      await waitFor(() => expect(playing()).not.toEqual([]));

      showPartWay({ opacity: "0.5", filter: "blur(1px)" });
      change({ name: "close" });

      expect(leaving().map((symbol) => symbol.dataset.symbol)).toEqual(["home", "search"]);
      const searchAway = animations.filter(({ options }) => !options.pseudoElement).at(-1);
      expect(searchAway?.keyframes[0]).toEqual({ opacity: "0.5", filter: "blur(1px)" });
    });

    it("holds a change made before the last one started, and plays them together", async () => {
      const { leaving, change } = renderChanging();
      change({ name: "search" });
      change({ name: "close" });

      expect(leaving().map((symbol) => symbol.dataset.symbol)).toEqual(["home", "search"]);
      await waitFor(() => expect(playing()).toHaveLength(3));
      expect(animations.filter(({ playState }) => playState === "idle")).toHaveLength(1);
    });

    it("turns from where it shows when changed again before it started", () => {
      const { change } = renderChanging({ rotation: 0 });
      change({ rotation: 90 });

      showPartWay({ rotate: "0deg", fontVariationSettings: "normal" });
      change({ rotation: 0 });

      expect(lastOf("rotate")?.keyframes).toEqual([
        expect.objectContaining({ rotate: "0deg" }),
        expect.objectContaining({ rotate: "0deg" }),
      ]);
    });
  });
});

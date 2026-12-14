import { act, fireEvent, render } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React, { type ComponentProps, createRef } from "react";
import { describe, expect, it, vi } from "vitest";

import type { GalleryInput, IGalleryImage } from "../gallery.types";
import { GalleryStrip, type IGalleryStripHandle } from "./GalleryStrip";

// The user's adult content setting isn't needed here.
vi.mock("react-redux", () => ({ useSelector: () => undefined }));
vi.mock("@/extensions/nexus_integration/selectors", () => ({ userInfo: () => undefined }));

/** A picture in each size, named for `name`. */
const picture = (name: string): IGalleryImage => ({
  url: `${name}.png`,
  thumbnailUrl: `${name}-thumb.png`,
  blurredUrl: `${name}-blurred-large.png`,
  blurredThumbnailUrl: `${name}-blurred.png`,
});

/** A box with only the edges the strip reads. */
const rect = (left: number, right: number) => ({ left, right }) as DOMRect;

/** A strip 200 wide over 1000 of thumbnails, measured once mounted; returns the undo. */
const stubStripSizes = () => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private readonly onResize: (entries: unknown[]) => void) {}
      observe = () => this.onResize([]);
      disconnect = () => undefined;
    },
  );
  const sizes = { scrollWidth: 1000, clientWidth: 200 };
  const restore = Object.entries(sizes).map(([key, value]) => {
    const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, key);
    Object.defineProperty(HTMLElement.prototype, key, { configurable: true, get: () => value });
    return () => original && Object.defineProperty(HTMLElement.prototype, key, original);
  });

  return () => {
    restore.forEach((undo) => undo());
    vi.unstubAllGlobals();
  };
};

const renderStrip = (props: Partial<ComponentProps<typeof GalleryStrip>> = {}) => {
  const onPick = vi.fn<(index: number, input: GalleryInput) => void>();
  const result = render(
    <GalleryStrip images={[picture("a")]} isAdult={false} picked={0} onPick={onPick} {...props} />,
  );

  return { ...result, onPick };
};

describe("GalleryStrip", () => {
  it("says which of its sides have more thumbnails beyond them, as it scrolls", () => {
    const restore = stubStripSizes();

    try {
      const { getByRole } = renderStrip({ images: ["a", "b", "c", "d", "e", "f"].map(picture) });
      const track = getByRole("toolbar");
      const strip = track.parentElement!;

      expect(strip).toHaveAttribute("data-more-forward");
      expect(strip).not.toHaveAttribute("data-more-back");

      track.scrollLeft = 300;
      fireEvent.scroll(track);

      expect(strip).toHaveAttribute("data-more-forward");
      expect(strip).toHaveAttribute("data-more-back");
    } finally {
      restore();
    }
  });

  it("moves focus to the picked thumbnail when paging to an end takes the arrow away", async () => {
    const restore = stubStripSizes();
    const scrollBy = vi.fn<(options?: ScrollToOptions) => void>();
    Object.defineProperty(HTMLElement.prototype, "scrollBy", {
      configurable: true,
      value: scrollBy,
    });

    try {
      const { getByRole, getByTestId } = renderStrip({
        images: ["a", "b", "c", "d", "e", "f"].map(picture),
      });
      const track = getByRole("toolbar");
      const thumbnails = track.querySelectorAll("button");

      await userEvent.click(getByTestId("gallery-strip-forward"));

      expect(getByTestId("gallery-strip-forward")).toHaveFocus();

      track.scrollLeft = 600;
      fireEvent.scroll(track);
      await userEvent.click(getByTestId("gallery-strip-forward"));

      expect(thumbnails[0]).toHaveFocus();
      expect(scrollBy).toHaveBeenCalledTimes(2);
    } finally {
      delete (HTMLElement.prototype as Partial<HTMLElement>).scrollBy;
      restore();
    }
  });

  it("puts focus on its picked thumbnail when asked", () => {
    const ref = createRef<IGalleryStripHandle>();
    const { getAllByRole } = renderStrip({ images: [picture("a"), picture("b")], picked: 1, ref });

    act(() => ref.current?.focusPicked());

    expect(getAllByRole("button", { name: /^Image/ })[1]).toHaveFocus();
  });

  it("shows the strip of thumbnails even with only one picture", () => {
    const { getByRole } = renderStrip();

    expect(getByRole("toolbar", { name: "Images" })).toBeInTheDocument();
  });

  it("fills the strip to five with still placeholders when there are fewer pictures", () => {
    const { container } = renderStrip({ images: [picture("a"), picture("b")] });
    const placeholders = container.querySelectorAll("[data-gallery-placeholder]");

    expect(placeholders).toHaveLength(3);
    expect(placeholders[0]).not.toHaveClass("nxm-gallery-loading");
  });

  it("pulses the placeholders while more pictures load", () => {
    const { container } = renderStrip({ isLoading: true });
    const placeholders = container.querySelectorAll("[data-gallery-placeholder]");

    expect(placeholders).toHaveLength(4);
    expect(placeholders[0]).toHaveClass("nxm-gallery-loading");
  });

  it("fills a placeholder's slot in place when its picture arrives, so it stays under the tile", () => {
    const thumb = picture("a");
    const { container, rerender, onPick } = renderStrip({ images: [thumb], isLoading: true });
    const slot = container.querySelectorAll("[data-gallery-placeholder]")[0];

    rerender(
      <GalleryStrip images={[thumb, picture("b")]} isAdult={false} picked={0} onPick={onPick} />,
    );

    expect(slot.isConnected).toBe(true);
    expect(slot.querySelector("button")).toBeInTheDocument();
    expect(slot).not.toHaveClass("nxm-gallery-loading");
  });

  it("frames each thumbnail over its slot's background, rather than adding its own", () => {
    const { getByRole } = renderStrip();
    const frame = getByRole("button", { name: /^Image/ }).querySelector(".nxm-image");

    expect(frame).toHaveClass("nxm-gallery-strip-picture");
    expect(frame?.querySelector(".nxm-image-frame")).toBeInTheDocument();
  });

  it("fades the thumbnails in one after another, those past the strip with the last", () => {
    const images = Array.from({ length: 7 }, (_, index) => picture(`${index}`));
    const { getAllByRole } = renderStrip({ images });
    const thumbnails = getAllByRole("button", { name: /^Image/ });

    expect(thumbnails[0]).toHaveClass("nxm-gallery-strip-thumbnail");
    expect(thumbnails.map((thumbnail) => thumbnail.style.animationDelay)).toEqual([
      "0ms",
      "60ms",
      "120ms",
      "180ms",
      "240ms",
      "240ms",
      "240ms",
    ]);
  });

  it("shows the server's blurred thumbnails for adult pictures, blurring them no further", () => {
    const images = [picture("a"), picture("b")];
    const { container, rerender, onPick } = renderStrip({ images, isAdult: true });
    const sources = () =>
      [...container.querySelectorAll("img")].map((img) => img.getAttribute("src"));

    expect(sources()).toEqual(["a-blurred.png", "b-blurred.png"]);
    expect(container.querySelector(".nxm-image-media-blurred")).not.toBeInTheDocument();

    rerender(<GalleryStrip images={images} isAdult={false} picked={0} onPick={onPick} />);

    expect(sources()).toEqual(["a-thumb.png", "b-thumb.png"]);
  });

  it("marks a comparison's thumbnail, in its pill and its label, and only then", () => {
    const { getAllByRole, getAllByTestId } = renderStrip({
      images: [{ ...picture("after"), before: picture("before") }, picture("plain")],
    });
    const [compared, plain] = getAllByRole("button", { name: /^Image/ }).map((button) =>
      button.getAttribute("aria-label"),
    );

    expect(getAllByTestId("gallery-compare-pill")).toHaveLength(1);
    expect(compared).not.toBe(plain);
  });

  it("tells which thumbnail was clicked, and with the arrow keys which was reached", async () => {
    const images = [picture("a"), picture("b"), picture("c")];
    const { getAllByRole, onPick } = renderStrip({ images });
    const thumbnails = getAllByRole("button", { name: /^Image/ });

    await userEvent.click(thumbnails[2]);
    expect(onPick).toHaveBeenLastCalledWith(2, "pointer");

    act(() => thumbnails[0].focus());
    await userEvent.keyboard("{ArrowRight}");
    expect(onPick).toHaveBeenLastCalledWith(1, "keyboard");

    await userEvent.keyboard("{End}");
    expect(onPick).toHaveBeenLastCalledWith(2, "keyboard");
  });

  it("stops at the ends", async () => {
    const images = [picture("a"), picture("b"), picture("c")];
    const first = renderStrip({ images });

    act(() => first.getAllByRole("button", { name: /^Image/ })[0].focus());
    await userEvent.keyboard("{ArrowLeft}");
    expect(first.onPick).not.toHaveBeenCalled();
    first.unmount();

    const last = renderStrip({ images, picked: 2 });

    act(() => last.getAllByRole("button", { name: /^Image/ })[2].focus());
    await userEvent.keyboard("{ArrowRight}");
    expect(last.onPick).not.toHaveBeenCalled();
  });

  it("scrolls sideways on the mouse wheel while it can, leaving the wheel to the page at its ends", () => {
    const { getByRole } = renderStrip({ images: ["a", "b", "c", "d", "e", "f"].map(picture) });
    const strip = getByRole("toolbar");
    Object.defineProperties(strip, {
      scrollWidth: { configurable: true, value: 1000 },
      clientWidth: { configurable: true, value: 200 },
    });
    const wheel = (deltaY: number) => {
      const event = new WheelEvent("wheel", { deltaY, bubbles: true, cancelable: true });
      act(() => {
        strip.dispatchEvent(event);
      });
      return event.defaultPrevented;
    };

    expect(wheel(-100)).toBe(false);
    expect(strip.scrollLeft).toBe(0);

    expect(wheel(100)).toBe(true);
    expect(strip.scrollLeft).toBe(100);

    strip.scrollLeft = 800;

    expect(wheel(100)).toBe(false);
    expect(strip.scrollLeft).toBe(800);
  });

  it("makes the picked thumbnail its one tab stop, and scrolls itself, never the page, to show it", () => {
    const images = [picture("a"), picture("b"), picture("c")];
    const scrollIntoView = vi.fn<() => void>();
    Element.prototype.scrollIntoView = scrollIntoView;
    const { getAllByRole, getByRole, rerender, onPick } = renderStrip({ images });
    const thumbnails = () => getAllByRole("button", { name: /^Image/ });
    vi.spyOn(getByRole("toolbar"), "getBoundingClientRect").mockReturnValue(rect(0, 200));
    vi.spyOn(thumbnails()[2], "getBoundingClientRect").mockReturnValue(rect(300, 400));

    expect(thumbnails().map((thumbnail) => thumbnail.tabIndex)).toEqual([0, -1, -1]);
    expect(thumbnails()[0]).toHaveAttribute("aria-pressed", "true");

    rerender(<GalleryStrip images={images} isAdult={false} picked={2} onPick={onPick} />);

    expect(thumbnails().map((thumbnail) => thumbnail.tabIndex)).toEqual([-1, -1, 0]);
    expect(getByRole("toolbar").scrollLeft).toBe(300);
    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it("scrolls by whole thumbnails, so its snapping leaves the picked one in view", () => {
    const images = ["a", "b", "c", "d"].map(picture);
    const { getAllByRole, getByRole, rerender, onPick } = renderStrip({ images });
    const thumbnails = getAllByRole("button", { name: /^Image/ });
    vi.spyOn(getByRole("toolbar"), "getBoundingClientRect").mockReturnValue(rect(0, 200));
    thumbnails.forEach((thumbnail, index) =>
      vi
        .spyOn(thumbnail, "getBoundingClientRect")
        .mockReturnValue(rect(index * 110, index * 110 + 100)),
    );

    rerender(<GalleryStrip images={images} isAdult={false} picked={3} onPick={onPick} />);

    expect(getByRole("toolbar").scrollLeft).toBe(330);
  });

  it("leaves an arrow, Home or End key that can't move the pick to whatever holds the strip", () => {
    const images = [picture("a"), picture("b")];
    const { getAllByRole, rerender, onPick } = renderStrip({ images });
    const thumbnails = () => getAllByRole("button", { name: /^Image/ });

    expect(fireEvent.keyDown(thumbnails()[0], { key: "ArrowLeft" })).toBe(true);
    expect(fireEvent.keyDown(thumbnails()[0], { key: "Home" })).toBe(true);

    rerender(<GalleryStrip images={images} isAdult={false} picked={1} onPick={onPick} />);

    expect(fireEvent.keyDown(thumbnails()[1], { key: "ArrowRight" })).toBe(true);
    expect(fireEvent.keyDown(thumbnails()[1], { key: "End" })).toBe(true);
    expect(fireEvent.keyDown(thumbnails()[1], { key: "ArrowLeft" })).toBe(false);
  });
});

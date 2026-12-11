import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React, { type ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { settleTransitions } from "@/test-utils/transitions";

import { Gallery } from "./Gallery";
import type { IGalleryImage } from "./gallery.types";

// The user's adult content setting isn't needed here.
vi.mock("react-redux", () => ({ useSelector: () => undefined }));
vi.mock("@/extensions/nexus_integration/selectors", () => ({ userInfo: () => undefined }));

const { emit } = vi.hoisted(() => ({
  emit: vi.fn<(event: string, payload: { eventName: string; properties: object }) => void>(),
}));
vi.mock("@/contexts/main_context/MainContext", async () => {
  const { createContext } = await import("react");

  return { MainContext: createContext({ api: { events: { emit } } }) };
});

/** A picture in each size, named for `name`. */
const picture = (name: string, title?: string): IGalleryImage => ({
  url: `${name}.png`,
  thumbnailUrl: `${name}-thumb.png`,
  blurredUrl: `${name}-blurred-large.png`,
  blurredThumbnailUrl: `${name}-blurred.png`,
  title,
});

const comparison = (title?: string): IGalleryImage => ({
  ...picture("after", title),
  before: picture("before"),
});

const element = (props: Partial<ComponentProps<typeof Gallery>> = {}) => (
  <Gallery
    galleryType="mod"
    images={[picture("a")]}
    isAdult={false}
    picked={0}
    trackingProperties={{ mod_uid: "1704-1" }}
    onPick={vi.fn<(index: number) => void>()}
    {...props}
  />
);

/** The main picture's frame, not a thumbnail's. */
const main = (container: HTMLElement) =>
  container.querySelector<HTMLElement>("[data-testid='gallery-main'] .nxm-image");

/** What each event of `name` said. */
const propertiesOf = (name: string) =>
  emit.mock.calls
    .filter(([, event]) => event.eventName === name)
    .map(([, event]) => event.properties);

afterEach(() => emit.mockClear());

describe("Gallery", () => {
  it("shows its picture whole in a 16:9 frame", () => {
    const { container } = render(element({ images: [picture("tall")] }));
    const img = main(container)!.querySelector("img");

    expect(main(container)).toHaveClass("nxm-gallery-picture");
    expect(img).toHaveClass("nxm-image-media-contain");
  });

  it("keeps the picture's place while loading with nothing to show yet", () => {
    const { container } = render(element({ images: [], isLoading: true }));

    expect(container.querySelectorAll("[data-gallery-placeholder]")).toHaveLength(6);
  });

  it("spins in the picture's place while the pictures load, then shows it", () => {
    const images = [picture("farm")];
    const { container, rerender } = render(element({ images, isLoading: true }));

    expect(main(container)?.querySelector(".nxm-image-spinner")).toBeInTheDocument();
    expect(main(container)?.querySelector("img")).not.toHaveAttribute("src");

    rerender(element({ images }));
    expect(main(container)?.querySelector("img")).toHaveAttribute("src", "farm.png");
  });

  it("shows the server's blurred picture large for adult pictures", () => {
    const { container, rerender } = render(element({ isAdult: true }));

    expect(main(container)?.querySelector("img")).toHaveAttribute("src", "a-blurred-large.png");

    rerender(element());

    expect(main(container)?.querySelector("img")).toHaveAttribute("src", "a.png");
  });

  it("shows a comparison large as a slider, and a plain picture once another is picked", () => {
    const { rerender } = render(element({ images: [comparison(), picture("plain")] }));

    expect(screen.queryByRole("slider")).toBeInTheDocument();

    rerender(element({ images: [comparison(), picture("plain")], picked: 1 }));

    expect(screen.queryByRole("slider")).not.toBeInTheDocument();
  });

  it("names a comparison's pictures by its title, where it has one", () => {
    const alts = (title?: string) => {
      const { container, unmount } = render(element({ images: [comparison(title)] }));
      const result = [...main(container)!.parentElement!.querySelectorAll("img")].map(
        (img) => img.alt,
      );
      unmount();
      return result;
    };

    expect(alts("At night")).not.toEqual(alts());
  });

  it("names its picture by the title its author gave it", () => {
    const { container } = render(element({ images: [picture("farm", "The farm in spring")] }));

    expect(main(container)?.querySelector("img")).toHaveAttribute("alt", "The farm in spring");
  });

  it("opens full screen on the picture clicked, counting how", async () => {
    const images = [picture("a"), picture("b"), picture("c")];
    const { container } = render(element({ images, picked: 1 }));

    await userEvent.click(main(container)!.querySelector("img")!);

    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(propertiesOf("app_gallery_viewer_opened")).toEqual([
      { mod_uid: "1704-1", image_index: 2, image_count: 3, trigger: "image", gallery_type: "mod" },
    ]);
  });

  it("opens full screen from a click beside a letterboxed picture, or on one that failed to load", async () => {
    const { container } = render(element());

    fireEvent.error(main(container)!.querySelector("img")!);
    await userEvent.click(main(container)!);

    expect(await screen.findByRole("dialog")).toBeInTheDocument();
  });

  it("shows and counts the first picture everywhere when the one picked is out of range", async () => {
    render(element({ images: [picture("a"), picture("b")], picked: 5 }));

    await userEvent.click(screen.getByTestId("gallery-expand"));

    expect(await screen.findByTestId("gallery-viewer-counter")).toHaveTextContent("1 / 2");
    expect(screen.getAllByRole("button", { name: /^Image/ })[0]).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(propertiesOf("app_gallery_viewer_opened")[0]).toMatchObject({ image_index: 1 });
  });

  it("opens full screen from its expand button, on a comparison too", async () => {
    render(element({ images: [comparison()] }));

    await userEvent.click(screen.getByRole("slider"));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    await userEvent.click(screen.getByTestId("gallery-expand"));

    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(propertiesOf("app_gallery_viewer_opened")).toEqual([
      {
        mod_uid: "1704-1",
        image_index: 1,
        image_count: 1,
        trigger: "expand_button",
        gallery_type: "mod",
      },
    ]);
  });

  it("keeps the expand button out of sight until the picture is hovered or focused, but reachable", () => {
    render(element());
    const button = screen.getByTestId("gallery-expand");

    expect(button).toHaveClass("nxm-gallery-expand");
    expect(button).not.toBeDisabled();
  });

  it("opens nothing while the pictures load", async () => {
    const { container } = render(element({ isLoading: true }));

    expect(screen.queryByTestId("gallery-expand")).not.toBeInTheDocument();

    await userEvent.click(main(container)!);

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("tells a pick in either view, counting where and how", async () => {
    const onPick = vi.fn<(index: number) => void>();
    const images = [picture("a"), picture("b"), picture("c")];
    render(element({ images, onPick }));

    await userEvent.click(screen.getAllByRole("button", { name: /^Image/ })[1]);
    expect(onPick).toHaveBeenLastCalledWith(1);

    await userEvent.click(screen.getByTestId("gallery-expand"));
    await userEvent.click(await screen.findByTestId("gallery-viewer-next"));
    expect(onPick).toHaveBeenLastCalledWith(1);

    expect(propertiesOf("app_gallery_image_selected")).toEqual([
      {
        mod_uid: "1704-1",
        image_index: 2,
        image_count: 3,
        input: "pointer",
        surface: "inline",
        gallery_type: "mod",
      },
      {
        mod_uid: "1704-1",
        image_index: 2,
        image_count: 3,
        input: "pointer",
        surface: "viewer",
        gallery_type: "mod",
      },
    ]);
  });

  it("counts paging the strip", async () => {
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
    const { scrollBy } = HTMLElement.prototype;
    HTMLElement.prototype.scrollBy = vi.fn<() => void>();

    try {
      render(element({ images: ["a", "b", "c", "d", "e", "f"].map((name) => picture(name)) }));

      await userEvent.click(await screen.findByTestId("gallery-strip-forward"));

      expect(propertiesOf("app_gallery_paged")).toEqual([
        { mod_uid: "1704-1", direction: "forward", surface: "inline", gallery_type: "mod" },
      ]);
    } finally {
      restore.forEach((undo) => undo());
      HTMLElement.prototype.scrollBy = scrollBy;
      vi.unstubAllGlobals();
    }
  });

  it("puts focus on the picked thumbnail once full screen closes", async () => {
    const images = [picture("a"), picture("b")];
    const { rerender } = render(element({ images }));

    await userEvent.click(screen.getByTestId("gallery-expand"));
    await settleTransitions();
    await act(async () => {
      rerender(element({ images, picked: 1 }));
    });
    await userEvent.click(within(screen.getByRole("dialog")).getByTestId("gallery-viewer-close"));
    await settleTransitions();

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /^Image/ })[1]).toHaveFocus();
  });

  it("follows a pick made in full screen once it closes", async () => {
    const images = [picture("a"), picture("b")];
    const onPick = vi.fn<(index: number) => void>();
    const { container, rerender } = render(element({ images, onPick }));

    await userEvent.click(screen.getByTestId("gallery-expand"));
    await act(async () => {
      rerender(element({ images, onPick, picked: 1 }));
    });
    await userEvent.keyboard("{Escape}");
    await settleTransitions();

    expect(main(container)?.querySelector("img")).toHaveAttribute("src", "b.png");
    expect(screen.getAllByRole("button", { name: /^Image/ })[1]).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });
});

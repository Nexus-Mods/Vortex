import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React, { type ComponentProps, type KeyboardEvent } from "react";
import { describe, expect, it, vi } from "vitest";

import { settleTransitions } from "@/test-utils/transitions";

import type { GalleryInput, IGalleryImage } from "../gallery.types";
import { GalleryViewer } from "./GalleryViewer";

// The user's adult content setting isn't needed here.
vi.mock("react-redux", () => ({ useSelector: () => undefined }));
vi.mock("@/extensions/nexus_integration/selectors", () => ({ userInfo: () => undefined }));

const { useTrackOpenModal } = vi.hoisted(() => ({
  useTrackOpenModal: vi.fn<(isOpen: boolean) => void>(),
}));
vi.mock("@/ui/components/modal/use_open_modals/useOpenModals.hook", () => ({ useTrackOpenModal }));

/** A picture in each size, named for `name`. */
const picture = (name: string): IGalleryImage => ({
  url: `${name}.png`,
  thumbnailUrl: `${name}-thumb.png`,
  blurredUrl: `${name}-blurred-large.png`,
  blurredThumbnailUrl: `${name}-blurred.png`,
});

const three = [picture("a"), picture("b"), picture("c")];
const comparison = { ...picture("after"), before: picture("before") };

const viewer = (props: Partial<ComponentProps<typeof GalleryViewer>> = {}) => {
  const onPick = vi.fn<(index: number, input: GalleryInput) => void>();
  const onClose = vi.fn<() => void>();
  const element = (overrides: Partial<ComponentProps<typeof GalleryViewer>> = {}) => (
    <GalleryViewer
      isOpen
      images={three}
      isAdult={false}
      picked={1}
      onClose={onClose}
      onPick={onPick}
      {...props}
      {...overrides}
    />
  );

  return { element, onPick, onClose };
};

const renderViewer = (props: Partial<ComponentProps<typeof GalleryViewer>> = {}) => {
  const parts = viewer(props);
  const result = render(parts.element());

  return { ...result, ...parts };
};

const sources = () =>
  [
    ...within(screen.getByRole("dialog"))
      .getByTestId("gallery-viewer-frame")
      .querySelectorAll("img"),
  ].map((img) => img.getAttribute("src"));

describe("GalleryViewer", () => {
  it("shows the picked picture full size, with its counter", async () => {
    renderViewer();
    await settleTransitions();

    expect(sources()).toEqual(["b.png"]);
    expect(screen.getByTestId("gallery-viewer-counter")).toHaveTextContent(/2\D+3/);
  });

  it("covers the app behind it with a solid background", async () => {
    renderViewer();
    await settleTransitions();

    expect(screen.getByTestId("gallery-viewer-backdrop")).toHaveClass(
      "nxm-gallery-viewer-backdrop",
    );
  });

  it("shows nothing while closed", () => {
    renderViewer({ isOpen: false });

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("shows a blurred user the server's blurred picture, never the original", async () => {
    renderViewer({ isAdult: true });
    await settleTransitions();

    expect(sources()).toEqual(["b-blurred-large.png"]);
  });

  it("fits a blurred picture at its own shape, as it does the original", async () => {
    renderViewer({ isAdult: true });
    await settleTransitions();

    expect(screen.getByRole("dialog").querySelector("img")).toHaveClass("nxm-image-media-contain");
  });

  it("shows a comparison as a slider", async () => {
    renderViewer({ images: [comparison], picked: 0 });
    await settleTransitions();

    expect(screen.getByRole("slider")).toBeInTheDocument();
  });

  it("moves with the side arrows, hiding each at its end", async () => {
    const { onPick, rerender, element } = renderViewer({ picked: 0 });

    expect(screen.queryByTestId("gallery-viewer-previous")).not.toBeInTheDocument();
    await userEvent.click(screen.getByTestId("gallery-viewer-next"));
    expect(onPick).toHaveBeenLastCalledWith(1, "pointer");

    rerender(element({ picked: 2 }));

    expect(screen.queryByTestId("gallery-viewer-next")).not.toBeInTheDocument();
    await userEvent.click(screen.getByTestId("gallery-viewer-previous"));
    expect(onPick).toHaveBeenLastCalledWith(1, "pointer");
  });

  it("moves with the arrow keys from anywhere in it, stopping at the ends", async () => {
    const { onPick, rerender, element } = renderViewer();
    await settleTransitions();

    act(() => screen.getByTestId("gallery-viewer-close").focus());
    await userEvent.keyboard("{ArrowRight}");
    expect(onPick).toHaveBeenLastCalledWith(2, "keyboard");
    await userEvent.keyboard("{ArrowLeft}");
    expect(onPick).toHaveBeenLastCalledWith(0, "keyboard");

    onPick.mockClear();
    rerender(element({ picked: 0 }));
    act(() => screen.getByTestId("gallery-viewer-close").focus());
    await userEvent.keyboard("{ArrowLeft}");
    expect(onPick).not.toHaveBeenCalled();
  });

  it("keeps the arrow keys working once a side arrow reaches the end", async () => {
    const { onPick, rerender, element } = renderViewer();
    await settleTransitions();

    await userEvent.click(screen.getByTestId("gallery-viewer-next"));
    rerender(element({ picked: 2 }));
    await userEvent.keyboard("{ArrowLeft}");

    expect(onPick).toHaveBeenLastCalledWith(1, "keyboard");
  });

  it("names itself, and says which picture it's on as that changes", async () => {
    renderViewer();
    await settleTransitions();

    expect(screen.getByRole("dialog")).toHaveAccessibleName();
    expect(screen.getByTestId("gallery-viewer-counter")).toHaveAttribute("aria-live", "polite");
  });

  it("stays open on a click between the strip's thumbnails or on its counter", async () => {
    const { onClose } = renderViewer();
    await settleTransitions();

    await userEvent.click(within(screen.getByRole("dialog")).getByRole("toolbar"));
    await userEvent.click(screen.getByTestId("gallery-viewer-counter"));

    expect(onClose).not.toHaveBeenCalled();
  });

  it("leaves the arrow keys to a comparison's slider while it has focus", async () => {
    const { onPick } = renderViewer({ images: [picture("a"), comparison], picked: 1 });
    await settleTransitions();

    act(() => screen.getByRole("slider").focus());
    await userEvent.keyboard("{ArrowLeft}");

    expect(onPick).not.toHaveBeenCalled();
  });

  it("keeps ArrowLeft from reaching what's behind it", async () => {
    const prevented: boolean[] = [];
    const { element } = viewer({ picked: 0 });
    render(
      <div onKeyDown={(event: KeyboardEvent) => prevented.push(event.defaultPrevented)}>
        {element()}
      </div>,
    );
    await settleTransitions();

    act(() => screen.getByTestId("gallery-viewer-close").focus());
    await userEvent.keyboard("{ArrowLeft}");

    expect(prevented).toEqual([true]);
  });

  it("jumps to a picture picked in its strip", async () => {
    const { onPick } = renderViewer();

    await userEvent.click(
      within(screen.getByRole("dialog")).getAllByRole("button", { name: /^Image/ })[2],
    );

    expect(onPick).toHaveBeenLastCalledWith(2, "pointer");
  });

  it("closes from its button", async () => {
    const { onClose } = renderViewer();

    await userEvent.click(screen.getByTestId("gallery-viewer-close"));

    expect(onClose).toHaveBeenCalledOnce();
  });

  it("closes on the first Escape once open, with nothing else to close first", async () => {
    const { onClose } = renderViewer();
    await settleTransitions();

    await userEvent.keyboard("{Escape}");

    expect(onClose).toHaveBeenCalledOnce();
  });

  it("closes on a click on the background, not on the picture", async () => {
    const { onClose } = renderViewer();
    const area = screen.getByTestId("gallery-viewer-frame");

    await userEvent.click(area.querySelector("img")!);
    expect(onClose).not.toHaveBeenCalled();

    await userEvent.click(area);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("stays open on a click on a picture that failed to load", async () => {
    const { onClose } = renderViewer();
    const area = screen.getByTestId("gallery-viewer-frame");

    fireEvent.error(area.querySelector("img")!);
    await userEvent.click(area.querySelector(".nxm-image-fallback")!);

    expect(onClose).not.toHaveBeenCalled();
  });

  it("tells older modals one is open while it is", async () => {
    const { rerender, element } = renderViewer();

    expect(useTrackOpenModal).toHaveBeenLastCalledWith(true);

    await act(async () => {
      rerender(element({ isOpen: false }));
    });

    expect(useTrackOpenModal).toHaveBeenLastCalledWith(false);
  });
});

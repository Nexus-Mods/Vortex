import { Dialog, DialogBackdrop, DialogPanel } from "@headlessui/react";
import React, { type KeyboardEvent, type MouseEvent, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/ui/components/button/Button";
import { CompareSlider } from "@/ui/components/compare_slider/CompareSlider";
import { AdultAwareImage } from "@/ui/components/image/AdultAwareImage";
import { useTrackOpenModal } from "@/ui/components/modal/use_open_modals/useOpenModals.hook";
import { Tooltip } from "@/ui/components/tooltip/Tooltip";

import type { GalleryDirection, GalleryInput, IGalleryImage } from "../gallery.types";
import { GalleryStrip } from "../gallery_strip/GalleryStrip";

interface IGalleryViewerProps {
  /** The pictures to move between. */
  images: IGalleryImage[];
  /** Shown while true. */
  isOpen: boolean;
  /** The picture shown, and the strip's picked thumbnail. */
  picked: number;
  /** Blurs every picture for a user who hasn't opted into adult content. */
  isAdult: boolean;
  /** Told the index picked and how: by the strip, the side arrows or the arrow keys. */
  onPick: (index: number, input: GalleryInput) => void;
  /** Told which way the strip's arrows paged it. */
  onPage?: (direction: GalleryDirection) => void;
  /** Told to close: the close button, Escape or a click on the background. */
  onClose: () => void;
  /** Called once it has gone and Headless UI has put focus back, to move focus somewhere else. */
  onClosed?: () => void;
}

interface IClosedSignalProps {
  /** Called once, a microtask after this unmounts. */
  onClosed?: () => void;
}

/**
 * Calls `onClosed` a microtask after it unmounts. Inside the panel, its cleanup runs after the
 * focus trap's, which wraps it, so its microtask lands after Headless UI puts focus back.
 */
const ClosedSignal = ({ onClosed }: IClosedSignalProps) => {
  const onClosedRef = useRef(onClosed);
  onClosedRef.current = onClosed;

  useEffect(() => () => queueMicrotask(() => onClosedRef.current?.()), []);

  return null;
};

/** Whether a click landed on the picture, a control, the strip or the counter, rather than the background. */
const isOnContent = (target: EventTarget) =>
  target instanceof Element && !!target.closest("img, button, input, [data-gallery-content]");

interface IViewerPictureProps {
  /** The picture shown, if there is one. */
  image?: IGalleryImage;
  /** Blurs it for a user who hasn't opted into adult content. */
  isAdult: boolean;
}

/** The picture fitted to the space, or a comparison's slider in the largest 16:9 box that fits. */
const ViewerPicture = ({ image, isAdult }: IViewerPictureProps) => {
  if (!image) {
    return null;
  }

  if (image.before) {
    return (
      <div className="w-[min(100cqw,calc(100cqh*16/9))]">
        <CompareSlider
          after={{ src: image.url, blurredSrc: image.blurredUrl }}
          before={{ src: image.before.url, blurredSrc: image.before.blurredUrl }}
          isAdult={isAdult}
          key={image.url}
          title={image.title}
        />
      </div>
    );
  }

  return (
    <AdultAwareImage
      alt={image.title ?? ""}
      blurredSrc={image.blurredUrl}
      className="size-full"
      isAdult={isAdult}
      isStyled={false}
      key={image.url}
      src={image.url}
    />
  );
};

/**
 * A gallery filling the Vortex window over a solid background, so nothing behind shows through: a counter and a close button along
 * the top, the picture between previous and next arrows, and the strip along the bottom. The
 * picture is fitted to the space at its own shape, never past its natural size; a comparison is a
 * slider in its 16:9 box, as large as fits. The arrow keys move from anywhere in it, stopping at
 * the ends, except while the slider has focus, and never reach what's behind it. Escape, the
 * close button and a click on the background close it; a click between the strip's thumbnails or
 * on the counter doesn't. A side arrow that reaches an end hands focus to the panel, since the
 * arrow it was on goes, so the arrow keys keep working. It opens with focus on itself rather
 * than its first control, so no tooltip opens with it to swallow the first Escape. Built on Headless UI's `Dialog`, it tells
 * the legacy modals it's open so they leave Escape and focus to it.
 */
export const GalleryViewer = ({
  images,
  isOpen,
  picked,
  isAdult,
  onPick,
  onPage,
  onClose,
  onClosed,
}: IGalleryViewerProps) => {
  const { t } = useTranslation();
  const panelRef = useRef<HTMLDivElement>(null);
  useTrackOpenModal(isOpen);

  const shown = images[picked];
  const hasPrevious = picked > 0;
  const hasNext = picked < images.length - 1;

  const moveByKey = (event: KeyboardEvent) => {
    if (event.defaultPrevented || event.target instanceof HTMLInputElement) {
      return;
    }

    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];

    if (!step) {
      return;
    }

    event.preventDefault();

    const next = picked + step;

    if (next < 0 || next >= images.length) {
      return;
    }

    onPick(next, "keyboard");
  };

  const moveByButton = (next: number) => {
    onPick(next, "pointer");

    if (next === 0 || next === images.length - 1) {
      panelRef.current?.focus();
    }
  };

  const closeOnBackground = (event: MouseEvent) => {
    if (isOnContent(event.target)) {
      return;
    }

    onClose();
  };

  return (
    <Dialog
      aria-label={t("Images")}
      className="fixed inset-0 z-modal flex"
      initialFocus={panelRef}
      open={isOpen}
      onClose={onClose}
    >
      <DialogBackdrop
        className="fixed inset-0 bg-surface-base"
        data-testid="gallery-viewer-backdrop"
      />

      <DialogPanel
        className="relative flex size-full flex-col gap-y-3 p-4 focus-visible:outline-none"
        ref={panelRef}
        tabIndex={-1}
        onClick={closeOnBackground}
        onKeyDown={moveByKey}
      >
        <ClosedSignal onClosed={onClosed} />

        <div className="flex items-center justify-between">
          <span
            aria-live="polite"
            className="text-neutral-strong"
            data-gallery-content
            data-testid="gallery-viewer-counter"
          >
            {`${picked + 1} / ${images.length}`}
          </span>

          <Tooltip content={t("Close")}>
            <Button
              appearance="scrim"
              aria-label={t("Close")}
              brand="neutral"
              data-testid="gallery-viewer-close"
              leftIcon="close"
              size="sm"
              onClick={onClose}
            />
          </Tooltip>
        </div>

        <div className="relative flex min-h-0 flex-1 items-center justify-center gap-x-3">
          <div className="w-8 shrink-0">
            {hasPrevious && (
              <Tooltip content={t("Previous image")}>
                <Button
                  appearance="scrim"
                  aria-label={t("Previous image")}
                  brand="neutral"
                  data-testid="gallery-viewer-previous"
                  leftIcon="chevron_left"
                  size="sm"
                  onClick={() => moveByButton(picked - 1)}
                />
              </Tooltip>
            )}
          </div>

          <div
            className="[container-type:size] flex size-full min-w-0 items-center justify-center"
            data-testid="gallery-viewer-picture"
          >
            <ViewerPicture image={shown} isAdult={isAdult} />
          </div>

          <div className="flex w-8 shrink-0 justify-end">
            {hasNext && (
              <Tooltip content={t("Next image")}>
                <Button
                  appearance="scrim"
                  aria-label={t("Next image")}
                  brand="neutral"
                  data-testid="gallery-viewer-next"
                  leftIcon="chevron_right"
                  size="sm"
                  onClick={() => moveByButton(picked + 1)}
                />
              </Tooltip>
            )}
          </div>
        </div>

        <div data-gallery-content className="mx-auto w-full max-w-3xl">
          <GalleryStrip
            images={images}
            isAdult={isAdult}
            picked={picked}
            onPage={onPage}
            onPick={onPick}
          />
        </div>
      </DialogPanel>
    </Dialog>
  );
};

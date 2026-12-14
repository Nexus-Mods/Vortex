import React, {
  forwardRef,
  type KeyboardEvent,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/ui/components/button/Button";
import { AdultAwareImage } from "@/ui/components/image/AdultAwareImage";
import { Pill } from "@/ui/components/pill/Pill";
import { Tooltip } from "@/ui/components/tooltip/Tooltip";
import { joinClasses } from "@/ui/utils/joinClasses";

import type { GalleryDirection, GalleryInput, IGalleryImage } from "../gallery.types";

/** How many thumbnails the strip fits; fewer pictures are made up with placeholders. */
const STRIP_LENGTH = 5;

/** How long each thumbnail waits after the one before it to fade in. */
const FADE_STAGGER_MS = 60;

interface IGalleryStripProps {
  /** The pictures, as thumbnails. */
  images: IGalleryImage[];
  /** The picked thumbnail's index; it's the strip's one tab stop. */
  picked: number;
  /** Blurs every thumbnail for a user who hasn't opted into adult content. */
  isAdult: boolean;
  /** Pulses the empty slots, while more pictures are coming. */
  isLoading?: boolean;
  /** Told the index picked and how. */
  onPick: (index: number, input: GalleryInput) => void;
  /** Told which way the arrows paged the strip. */
  onPage?: (direction: GalleryDirection) => void;
}

/** What a ref to the strip can do. */
export interface IGalleryStripHandle {
  /** Puts focus on the picked thumbnail. */
  focusPicked: () => void;
}

/**
 * A gallery's thumbnails in a row that scrolls sideways, with arrows at its ends while there's more
 * to see. Clicking a thumbnail, or the arrow keys, Home and End on the strip, picks it; the picked
 * one is the strip's one tab stop, and the strip scrolls to it whenever it changes, however it was
 * picked: only itself, never the page, and by whole thumbnails, so its snapping leaves the picked
 * one clear of its scroll padding. The strip always holds at least five slots, each a placeholder
 * until its thumbnail fades in over it, one after another; the empty ones pulse while more pictures
 * load. A comparison's thumbnail, its after picture, carries a Compare pill. While hovered, the
 * mouse wheel scrolls it sideways as long as it can move that way; at its ends the wheel is left to
 * the page. It says which of its sides have more beyond them, for a use that wants to show it. An
 * arrow that pages to an end, and so goes, hands its focus to the picked thumbnail, so the keys
 * keep working. A ref to it can put focus on the picked thumbnail.
 */
export const GalleryStrip = forwardRef<IGalleryStripHandle, IGalleryStripProps>(
  ({ images, picked, isAdult, isLoading, onPick, onPage }, ref) => {
    const { t } = useTranslation();
    const stripRef = useRef<HTMLDivElement>(null);
    const thumbnailsRef = useRef<Array<HTMLButtonElement | null>>([]);

    useImperativeHandle(
      ref,
      () => ({ focusPicked: () => thumbnailsRef.current[picked]?.focus() }),
      [picked],
    );
    const [canScroll, setCanScroll] = useState({ back: false, forward: false });

    const updateCanScroll = () => {
      const strip = stripRef.current;

      if (!strip) {
        return;
      }

      setCanScroll({
        back: strip.scrollLeft > 0,
        forward: strip.scrollLeft + strip.clientWidth < strip.scrollWidth - 1,
      });
    };

    useEffect(() => {
      const strip = stripRef.current;

      if (!strip) {
        return undefined;
      }

      const observer = new ResizeObserver(updateCanScroll);
      observer.observe(strip);

      return () => observer.disconnect();
    }, [images]);

    useEffect(() => {
      const strip = stripRef.current;

      if (!strip) {
        return undefined;
      }

      const scrollOnWheel = (event: WheelEvent) => {
        if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) {
          return;
        }

        const end = strip.scrollWidth - strip.clientWidth;
        const next = Math.min(end, Math.max(0, strip.scrollLeft + event.deltaY));

        if (next === strip.scrollLeft) {
          return;
        }

        event.preventDefault();
        strip.scrollLeft = next;
        updateCanScroll();
      };

      strip.addEventListener("wheel", scrollOnWheel, { passive: false });

      return () => strip.removeEventListener("wheel", scrollOnWheel);
    }, []);

    useEffect(() => {
      const strip = stripRef.current;
      const thumbnail = thumbnailsRef.current[picked];

      if (!strip || !thumbnail) {
        return;
      }

      const padding = parseFloat(getComputedStyle(strip).scrollPaddingInlineStart) || 0;
      const track = strip.getBoundingClientRect();
      const box = thumbnail.getBoundingClientRect();

      if (box.left < track.left + padding) {
        strip.scrollLeft += box.left - track.left - padding;
      } else if (box.right > track.right - padding) {
        const needed = box.right - track.right + padding;
        const starts = thumbnailsRef.current.flatMap((other) =>
          other ? [other.getBoundingClientRect().left - track.left - padding] : [],
        );
        strip.scrollLeft += Math.min(...starts.filter((start) => start >= needed));
      }
    }, [picked]);

    const pick = (index: number, input: GalleryInput) => {
      onPick(index, input);
      thumbnailsRef.current[index]?.focus();
    };

    const pickByKey = (event: KeyboardEvent) => {
      const next = {
        ArrowLeft: picked - 1,
        ArrowRight: picked + 1,
        Home: 0,
        End: images.length - 1,
      }[event.key];

      if (next === undefined || next < 0 || next >= images.length || next === picked) {
        return;
      }

      event.preventDefault();
      pick(next, "keyboard");
    };

    const page = (direction: 1 | -1, arrow: HTMLElement) => {
      const strip = stripRef.current;

      if (!strip) {
        return;
      }

      const target = strip.scrollLeft + direction * strip.clientWidth;
      const reachesEnd = target <= 0 || target >= strip.scrollWidth - strip.clientWidth - 1;

      strip.scrollBy({ left: direction * strip.clientWidth, behavior: "smooth" });
      onPage?.(direction === 1 ? "forward" : "back");

      if (reachesEnd && arrow === document.activeElement) {
        thumbnailsRef.current[picked]?.focus({ preventScroll: true });
      }
    };

    return (
      <div
        className="nxm-gallery-strip"
        data-more-back={canScroll.back || undefined}
        data-more-forward={canScroll.forward || undefined}
      >
        <div
          aria-label={t("Images")}
          className="nxm-gallery-strip-track"
          ref={stripRef}
          role="toolbar"
          onKeyDown={pickByKey}
          onScroll={updateCanScroll}
        >
          {Array.from({ length: Math.max(STRIP_LENGTH, images.length) }, (_, index) => {
            const image = images[index];

            return (
              <div
                aria-hidden={!image || undefined}
                className={joinClasses(["nxm-gallery-strip-slot"], {
                  "nxm-gallery-loading": isLoading && !image,
                })}
                data-gallery-placeholder={!image || undefined}
                key={index}
              >
                {!!image && (
                  <button
                    aria-label={t(
                      image.before
                        ? "Image {{index}} of {{count}}, a before and after comparison"
                        : "Image {{index}} of {{count}}",
                      { index: index + 1, count: images.length },
                    )}
                    aria-pressed={index === picked}
                    className="nxm-gallery-strip-thumbnail"
                    ref={(element) => (thumbnailsRef.current[index] = element)}
                    style={{
                      animationDelay: `${Math.min(index, STRIP_LENGTH - 1) * FADE_STAGGER_MS}ms`,
                    }}
                    tabIndex={index === picked ? 0 : -1}
                    type="button"
                    onClick={() => pick(index, "pointer")}
                  >
                    <AdultAwareImage
                      alt=""
                      blurredSrc={image.blurredThumbnailUrl}
                      className="nxm-gallery-strip-picture"
                      isAdult={isAdult}
                      src={image.thumbnailUrl}
                    />
                  </button>
                )}

                {!!image?.before && (
                  <Pill
                    appearance="scrim"
                    aria-hidden
                    className="nxm-gallery-strip-compare-pill"
                    data-testid="gallery-compare-pill"
                  >
                    {t("Compare")}
                  </Pill>
                )}
              </div>
            );
          })}
        </div>

        {canScroll.back && (
          <Tooltip content={t("Earlier images")}>
            <Button
              appearance="scrim"
              aria-label={t("Earlier images")}
              brand="neutral"
              className="nxm-gallery-strip-back"
              data-testid="gallery-strip-back"
              leftIcon="chevron_left"
              size="sm"
              onClick={(event) => page(-1, event.currentTarget)}
            />
          </Tooltip>
        )}

        {canScroll.forward && (
          <Tooltip content={t("Later images")}>
            <Button
              appearance="scrim"
              aria-label={t("Later images")}
              brand="neutral"
              className="nxm-gallery-strip-forward"
              data-testid="gallery-strip-forward"
              leftIcon="chevron_right"
              size="sm"
              onClick={(event) => page(1, event.currentTarget)}
            />
          </Tooltip>
        )}
      </div>
    );
  },
);

GalleryStrip.displayName = "GalleryStrip";

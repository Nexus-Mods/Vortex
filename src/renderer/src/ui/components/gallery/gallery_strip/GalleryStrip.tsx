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

/** A thumbnail's width, a fifth of the strip less its gaps. */
const THUMBNAIL_WIDTH = "w-[calc((100%-4*0.375rem)/5)]";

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
  /** Classes for the strip's outer row, such as the viewer's width. */
  className?: string;
}

/** What a ref to the strip can do. */
export interface IGalleryStripHandle {
  /** Puts focus on the picked thumbnail. */
  focusPicked: () => void;
}

/**
 * A gallery's thumbnails in a row that scrolls sideways, with arrows at its ends while there's
 * more to see. Clicking a thumbnail, or the arrow keys, Home and End on the strip, picks it; the
 * picked one is the strip's one tab stop, and the strip scrolls to it whenever it changes, however
 * it was picked. The strip always holds at least five slots, each a placeholder until its thumbnail
 * fades in over it, one after another; the empty ones pulse while more pictures load. A
 * comparison's thumbnail, its after picture, carries a Compare pill. While hovered, the mouse wheel
 * scrolls it sideways as long as it can move that way; at its ends the wheel is left to the page.
 * A ref to it can put focus on the picked thumbnail.
 */
export const GalleryStrip = forwardRef<IGalleryStripHandle, IGalleryStripProps>(
  ({ images, picked, isAdult, isLoading, onPick, onPage, className }, ref) => {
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
      thumbnailsRef.current[picked]?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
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

      if (next === undefined) {
        return;
      }

      event.preventDefault();

      if (next < 0 || next >= images.length || next === picked) {
        return;
      }

      pick(next, "keyboard");
    };

    const page = (direction: 1 | -1) => {
      stripRef.current?.scrollBy({
        left: direction * stripRef.current.clientWidth,
        behavior: "smooth",
      });
      onPage?.(direction === 1 ? "forward" : "back");
    };

    return (
      <div className={joinClasses(["relative flex items-center", className])}>
        <div
          aria-label={t("Images")}
          className="-m-1 flex min-w-0 flex-1 snap-x scroll-px-1 scrollbar-none gap-x-1.5 overflow-x-auto p-1"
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
                className={joinClasses(
                  [
                    THUMBNAIL_WIDTH,
                    "relative aspect-mod shrink-0 snap-start rounded-xs bg-surface-translucent-mid",
                  ],
                  { "animate-pulse": isLoading && !image },
                )}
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
                    className="block w-full animate-fade-in rounded-xs"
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
                      className={joinClasses(["w-full rounded-xs bg-transparent"], {
                        "[&_.nxm-image-frame]:border-neutral-strong": index === picked,
                      })}
                      imageType="mod"
                      isAdult={isAdult}
                      src={image.thumbnailUrl}
                    />
                  </button>
                )}

                {!!image?.before && (
                  <Pill
                    appearance="scrim"
                    aria-hidden
                    className="pointer-events-none absolute top-1 left-1"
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
              className="absolute left-1"
              data-testid="gallery-strip-back"
              leftIcon="chevron_left"
              size="sm"
              onClick={() => page(-1)}
            />
          </Tooltip>
        )}

        {canScroll.forward && (
          <Tooltip content={t("Later images")}>
            <Button
              appearance="scrim"
              aria-label={t("Later images")}
              brand="neutral"
              className="absolute right-1"
              data-testid="gallery-strip-forward"
              leftIcon="chevron_right"
              size="sm"
              onClick={() => page(1)}
            />
          </Tooltip>
        )}
      </div>
    );
  },
);

GalleryStrip.displayName = "GalleryStrip";

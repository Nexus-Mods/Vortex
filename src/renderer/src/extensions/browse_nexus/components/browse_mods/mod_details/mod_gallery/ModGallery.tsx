import React, { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import type { ModImage } from "@/extensions/nexus_integration/queries/mod/mod.query";
import type { IModModelPreview } from "@/extensions/nexus_integration/queries/mod_model_previews/modModelPreviews.query";
import { Button } from "@/ui/components/button/Button";
import { CompareSlider } from "@/ui/components/compare_slider/CompareSlider";
import { AdultAwareImage } from "@/ui/components/image/AdultAwareImage";
import { Pill } from "@/ui/components/pill/Pill";
import { joinClasses } from "@/ui/utils/joinClasses";

import type {
  GalleryDirection,
  SelectionInput,
} from "../../../../hooks/browse_mods_tracking/browseModsTracker";
import { ModelPreview } from "./ModelPreview";

/**
 * One picture in a mod's gallery, as the API sends it, with its title where it has one, and the
 * picture before the mod where it's the after picture of a before/after comparison.
 */
export type IGalleryImage = ModImage & { title?: string; before?: ModImage };

/** How many thumbnails the strip fits; fewer pictures are made up with placeholders. */
const STRIP_LENGTH = 5;

/** How long each thumbnail waits after the one before it to fade in. */
const FADE_STAGGER_MS = 60;

/** A thumbnail's width, a fifth of the strip less its gaps. */
const THUMBNAIL_WIDTH = "w-[calc((100%-4*0.375rem)/5)]";

const NO_MODELS: IModModelPreview[] = [];

interface IModGalleryProps {
  /** The pictures, the first shown large to begin with. */
  images: IGalleryImage[];
  /** Blurs every picture for a user who hasn't opted into adult content. */
  isAdult: boolean;
  /** Pulses the placeholders, while more pictures are coming. */
  isLoading?: boolean;
  models?: IModModelPreview[];
  /** Told the picture now shown large, its index and how it was picked, as another is picked. */
  onPick?: (image: IGalleryImage, index: number, input: SelectionInput) => void;
  /** Told which way the strip's arrows paged it. */
  onPage?: (direction: GalleryDirection) => void;
}

/**
 * A mod's pictures: the picked one large, over a strip of them all that scrolls sideways, with
 * arrows at its ends while there's more to see. Clicking a thumbnail, or the arrow keys on the
 * strip, picks it. The strip always holds at least five slots, each a placeholder until its
 * thumbnail fades in over it, one after another; the empty ones pulse while more pictures load.
 * For a user who blurs adult content, an adult mod's pictures are the server's blurred ones,
 * through `AdultAwareImage`, so the unblurred ones are never fetched. A before/after comparison,
 * under its after picture's thumbnail, shows large as a {@link CompareSlider}. The large picture
 * is never a scroll anchor: a new one sits higher or lower in its 16:9 frame, and the browser
 * would scroll the details to follow it.
 */
export const ModGallery = ({
  images,
  isAdult,
  isLoading,
  models = NO_MODELS,
  onPick,
  onPage,
}: IModGalleryProps) => {
  const { t } = useTranslation();
  const count = images.length + models.length;
  const stripRef = useRef<HTMLDivElement>(null);
  const thumbnailsRef = useRef<Array<HTMLButtonElement | null>>([]);

  const [picked, setPicked] = useState(0);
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
  }, [images, models]);

  const pick = (index: number, input: SelectionInput) => {
    setPicked(index);

    if (index < images.length) {
      onPick?.(images[index], index, input);
    }

    thumbnailsRef.current[index]?.focus();
    thumbnailsRef.current[index]?.scrollIntoView({ block: "nearest", inline: "nearest" });
  };

  const pickByKey = (event: KeyboardEvent) => {
    const next = { ArrowLeft: picked - 1, ArrowRight: picked + 1, Home: 0, End: count - 1 }[
      event.key
    ];

    if (next === undefined || next < 0 || next >= count) {
      return;
    }

    event.preventDefault();
    pick(next, "keyboard");
  };

  const page = (direction: 1 | -1) => {
    stripRef.current?.scrollBy({
      left: direction * stripRef.current.clientWidth,
      behavior: "smooth",
    });
    onPage?.(direction === 1 ? "forward" : "back");
  };

  const shownModel = isLoading ? undefined : models[picked - images.length];
  const shown = shownModel ? undefined : (images[picked] ?? images[0]);

  if (!shown && !shownModel && !isLoading) {
    return null;
  }

  return (
    <div className="flex flex-col gap-y-2">
      {shownModel ? (
        <ModelPreview
          className="block aspect-mod w-full rounded-sm bg-surface-translucent-low [overflow-anchor:none]"
          isInteractive
          key={shownModel.id}
          previewId={shownModel.id}
        />
      ) : shown?.before && !isLoading ? (
        <CompareSlider
          after={{ src: shown.url, blurredSrc: shown.blurred_large_thumbnail_url }}
          before={{ src: shown.before.url, blurredSrc: shown.before.blurred_large_thumbnail_url }}
          isAdult={isAdult}
          key={shown.url}
          title={shown.title}
        />
      ) : shown ? (
        <AdultAwareImage
          alt={shown.title ?? ""}
          blurredSrc={isLoading ? undefined : shown.blurred_large_thumbnail_url}
          className="w-full rounded-sm [overflow-anchor:none]"
          imageType="mod"
          isAdult={isAdult}
          isLoading={isLoading}
          src={isLoading ? undefined : shown.url}
        />
      ) : (
        <div
          aria-hidden
          data-gallery-placeholder
          className={joinClasses(["aspect-mod w-full rounded-sm bg-surface-translucent-mid"], {
            "animate-pulse": isLoading,
          })}
        />
      )}

      <div className="relative flex items-center">
        <div
          aria-label={t("Images")}
          className="-m-1 flex min-w-0 flex-1 snap-x scroll-px-1 scrollbar-none gap-x-1.5 overflow-x-auto p-1"
          ref={stripRef}
          role="toolbar"
          onKeyDown={pickByKey}
          onScroll={updateCanScroll}
        >
          {Array.from({ length: Math.max(STRIP_LENGTH, count) }, (_, index) => {
            const image = images[index];
            const model = models[index - images.length];
            const isEmpty = !image && !model;

            return (
              <div
                aria-hidden={isEmpty || undefined}
                className={joinClasses(
                  [
                    THUMBNAIL_WIDTH,
                    "relative aspect-mod shrink-0 snap-start rounded-xs bg-surface-translucent-mid",
                  ],
                  { "animate-pulse": isLoading && isEmpty },
                )}
                data-gallery-placeholder={isEmpty || undefined}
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
                      blurredSrc={image.blurred_thumbnail_url}
                      className={joinClasses(["w-full rounded-xs bg-transparent"], {
                        "[&_.nxm-image-frame]:border-neutral-strong": index === picked,
                      })}
                      imageType="mod"
                      isAdult={isAdult}
                      src={image.thumbnail_url}
                    />
                  </button>
                )}

                {!!image?.before && (
                  <Pill
                    appearance="scrim"
                    aria-hidden
                    className="pointer-events-none absolute top-1 left-1"
                    data-testid="mod-gallery-compare-pill"
                  >
                    {t("Compare")}
                  </Pill>
                )}

                {!!model && (
                  <button
                    aria-label={t("3D model {{index}} of {{count}}", {
                      index: index - images.length + 1,
                      count: models.length,
                    })}
                    aria-pressed={index === picked}
                    className={joinClasses(
                      ["block w-full animate-fade-in rounded-xs border border-transparent"],
                      { "border-neutral-strong": index === picked },
                    )}
                    ref={(element) => (thumbnailsRef.current[index] = element)}
                    tabIndex={index === picked ? 0 : -1}
                    type="button"
                    onClick={() => pick(index, "pointer")}
                  >
                    <ModelPreview
                      className="pointer-events-none block aspect-mod w-full rounded-xs"
                      previewId={model.id}
                    />
                  </button>
                )}

                {!!model && (
                  <Pill
                    appearance="scrim"
                    aria-hidden
                    className="pointer-events-none absolute top-1 left-1"
                  >
                    {t("3D")}
                  </Pill>
                )}
              </div>
            );
          })}
        </div>

        {canScroll.back && (
          <Button
            appearance="scrim"
            brand="neutral"
            className="absolute left-1"
            leftIcon="chevron_left"
            size="sm"
            title={t("Earlier images")}
            onClick={() => page(-1)}
          />
        )}

        {canScroll.forward && (
          <Button
            appearance="scrim"
            brand="neutral"
            className="absolute right-1"
            leftIcon="chevron_right"
            size="sm"
            title={t("Later images")}
            onClick={() => page(1)}
          />
        )}
      </div>
    </div>
  );
};

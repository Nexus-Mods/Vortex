import React, { useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/ui/components/button/Button";
import { CompareSlider } from "@/ui/components/compare_slider/CompareSlider";
import { AdultAwareImage } from "@/ui/components/image/AdultAwareImage";
import { Tooltip } from "@/ui/components/tooltip/Tooltip";
import { joinClasses } from "@/ui/utils/joinClasses";

import type {
  GalleryInput,
  GallerySurface,
  GalleryTrigger,
  IGalleryImage,
  IGalleryTrackingScope,
} from "./gallery.types";
import { GalleryStrip } from "./gallery_strip/GalleryStrip";
import { useGalleryTracker } from "./gallery_tracker/galleryTracker";
import { GalleryViewer } from "./gallery_viewer/GalleryViewer";

interface IGalleryProps extends IGalleryTrackingScope {
  /** The pictures, in order. */
  images: IGalleryImage[];
  /** Blurs every picture for a user who hasn't opted into adult content. */
  isAdult: boolean;
  /** Pulses the placeholders, and opens nothing, while more pictures are coming. */
  isLoading?: boolean;
  /** The picked picture's index, inline and in full screen. */
  picked: number;
  /** Told the new index, from either view. */
  onPick: (index: number) => void;
}

interface ILargePictureProps {
  /** The picked picture, if there is one yet. */
  image?: IGalleryImage;
  /** Blurs it for a user who hasn't opted into adult content. */
  isAdult: boolean;
  /** Spins in its place, or pulses an empty one, while the pictures load. */
  isLoading?: boolean;
  /** Asked to open full screen, from a click on a plain picture. */
  onOpen: (trigger: GalleryTrigger) => void;
}

/** The picked picture in its 16:9 frame, a comparison's slider, or an empty frame while loading. */
const LargePicture = ({ image, isAdult, isLoading, onOpen }: ILargePictureProps) => {
  if (!image) {
    return (
      <div
        aria-hidden
        data-gallery-placeholder
        className={joinClasses(["aspect-mod w-full rounded-sm bg-surface-translucent-mid"], {
          "animate-pulse": isLoading,
        })}
      />
    );
  }

  if (image.before && !isLoading) {
    return (
      <CompareSlider
        after={{ src: image.url, blurredSrc: image.blurredUrl }}
        before={{ src: image.before.url, blurredSrc: image.before.blurredUrl }}
        isAdult={isAdult}
        key={image.url}
        title={image.title}
      />
    );
  }

  return (
    <AdultAwareImage
      alt={image.title ?? ""}
      blurredSrc={isLoading ? undefined : image.blurredUrl}
      className={joinClasses(["w-full rounded-sm [overflow-anchor:none]"], {
        "cursor-zoom-in": !isLoading,
      })}
      imageType="mod"
      isAdult={isAdult}
      isLoading={isLoading}
      src={isLoading ? undefined : image.url}
      onClick={() => onOpen("image")}
    />
  );
};

/**
 * A gallery: the picked picture large, in a 16:9 frame it's fitted into whole, over a strip of
 * them all. Clicking the picture, or the expand button that shows at its top right while it's
 * hovered or focused, opens it in a {@link GalleryViewer} filling the window; the button is the
 * way in for a comparison, whose clicks move its slider, and for the keyboard. Neither opens
 * anything while the pictures load. Closing leaves focus on the picked thumbnail and the gallery on
 * the picture last viewed. A comparison shows large as a {@link CompareSlider}. Counts opening
 * full screen, picks and paging in either view, each as the `galleryType` it's given. The large
 * picture is never a scroll anchor: a new one sits higher or lower in its frame, and the browser
 * would scroll the page to follow it.
 */
export const Gallery = ({
  images,
  isAdult,
  isLoading,
  picked,
  onPick,
  galleryType,
  trackingProperties,
}: IGalleryProps) => {
  const { t } = useTranslation();
  const stripRef = useRef<HTMLDivElement>(null);
  const [isViewerOpen, setIsViewerOpen] = useState(false);
  const tracker = useGalleryTracker({ galleryType, trackingProperties });

  const shown = images[picked] ?? images[0];

  const open = (trigger: GalleryTrigger) => {
    if (isLoading) {
      return;
    }

    setIsViewerOpen(true);
    tracker.trackViewerOpened({
      image_index: picked + 1,
      image_count: images.length,
      trigger,
    });
  };

  const pick = (surface: GallerySurface) => (index: number, input: GalleryInput) => {
    onPick(index);
    tracker.trackImageSelected({
      image_index: index + 1,
      image_count: images.length,
      input,
      surface,
    });
  };

  if (!shown && !isLoading) {
    return null;
  }

  return (
    <div className="flex flex-col gap-y-2">
      <div className="group relative" data-testid="gallery-large">
        <LargePicture image={shown} isAdult={isAdult} isLoading={isLoading} onOpen={open} />

        {!!shown && !isLoading && (
          <Tooltip content={t("View full screen")}>
            <Button
              appearance="scrim"
              aria-label={t("View full screen")}
              brand="neutral"
              className="absolute top-2.5 right-2.5 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100"
              data-testid="gallery-expand"
              leftIcon="fullscreen"
              size="sm"
              onClick={() => open("expand_button")}
            />
          </Tooltip>
        )}
      </div>

      <div ref={stripRef}>
        <GalleryStrip
          images={images}
          isAdult={isAdult}
          isLoading={isLoading}
          picked={picked}
          onPage={(direction) => tracker.trackPaged({ direction, surface: "inline" })}
          onPick={pick("inline")}
        />
      </div>

      <GalleryViewer
        images={images}
        isAdult={isAdult}
        isOpen={isViewerOpen}
        picked={picked}
        onClose={() => setIsViewerOpen(false)}
        onClosed={() =>
          stripRef.current?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]')?.focus()
        }
        onPage={(direction) => tracker.trackPaged({ direction, surface: "viewer" })}
        onPick={pick("viewer")}
      />
    </div>
  );
};

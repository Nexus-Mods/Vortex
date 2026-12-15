import React from "react";

import { CompareSlider } from "@/ui/components/compare_slider/CompareSlider";
import { AdultAwareImage } from "@/ui/components/image/AdultAwareImage";
import { joinClasses } from "@/ui/utils/joinClasses";

import type { GalleryTrigger, IGalleryImage } from "./gallery.types";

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
export const LargePicture = ({ image, isAdult, isLoading, onOpen }: ILargePictureProps) => {
  if (!image) {
    return (
      <div
        aria-hidden
        data-gallery-placeholder
        className={joinClasses(["nxm-gallery-placeholder"], { "nxm-gallery-loading": isLoading })}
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
    <div
      className={joinClasses({ "nxm-gallery-picture-zoomable": !isLoading })}
      onClick={() => onOpen("image")}
    >
      <AdultAwareImage
        alt={image.title ?? ""}
        blurredSrc={isLoading ? undefined : image.blurredUrl}
        className="nxm-gallery-picture"
        isAdult={isAdult}
        isLoading={isLoading}
        src={isLoading ? undefined : image.url}
      />
    </div>
  );
};

import React from "react";

import { CompareSlider } from "@/ui/components/compare_slider/CompareSlider";
import { AdultAwareImage } from "@/ui/components/image/AdultAwareImage";

import type { IGalleryImage } from "../gallery.types";

interface IViewerPictureProps {
  /** The picture shown, if there is one. */
  image?: IGalleryImage;
  /** Blurs it for a user who hasn't opted into adult content. */
  isAdult: boolean;
}

/** The picture fitted to the space, or a comparison's slider in the largest 16:9 box that fits. */
export const ViewerPicture = ({ image, isAdult }: IViewerPictureProps) => {
  if (!image) {
    return null;
  }

  if (image.before) {
    return (
      <div className="nxm-gallery-viewer-compare">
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
      blurredFit="contain"
      blurredSrc={image.blurredUrl}
      className="nxm-gallery-viewer-picture"
      isAdult={isAdult}
      isStyled={false}
      key={image.url}
      src={image.url}
    />
  );
};

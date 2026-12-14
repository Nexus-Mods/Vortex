/**
 * Gallery Demo Component
 * Demonstrates pictures of mixed shapes, opened full screen from the picture or its button
 */

import React, { useState } from "react";

import { Typography } from "@/ui/components/typography/Typography";

import { Gallery } from "./Gallery";
import type { IGalleryImage } from "./gallery.types";

/** A picsum picture by id at a size, its thumbnail a smaller copy. */
const picture = (id: number, width: number, height: number, title: string): IGalleryImage => ({
  url: `https://picsum.photos/id/${id}/${width}/${height}`,
  thumbnailUrl: `https://picsum.photos/id/${id}/${Math.round(width / 4)}/${Math.round(height / 4)}`,
  title,
});

const images: IGalleryImage[] = [
  picture(1015, 1920, 1080, "16:9"),
  {
    ...picture(1016, 1920, 1080, "A comparison"),
    before: {
      url: "https://picsum.photos/id/1016/1920/1080?grayscale",
      thumbnailUrl: "https://picsum.photos/id/1016/480/270?grayscale",
    },
  },
  picture(1018, 1600, 1200, "4:3"),
  picture(1019, 2520, 1080, "21:9, wider than the frame"),
  picture(1020, 1080, 1920, "9:16, taller than the frame"),
  picture(1021, 1920, 1080, "Another 16:9"),
];

export const GalleryDemo = () => {
  const [picked, setPicked] = useState(0);

  return (
    <div className="space-y-8">
      <div className="rounded-sm bg-surface-mid p-4">
        <Typography as="h2" typographyType="heading-sm">
          Gallery
        </Typography>

        <Typography appearance="subdued">
          The picked picture large, fitted whole into a 16:9 frame, over a strip of thumbnails.
          Click the picture, or hover it and use the button at its top right, to view it filling the
          window; a comparison opens from the button. Move with the arrows, the arrow keys or the
          strip, and close with Escape, the close button or a click on the background.
        </Typography>
      </div>

      <div className="max-w-2xl">
        <Gallery
          galleryType="mod"
          images={images}
          isAdult={false}
          picked={picked}
          trackingProperties={{ mod_uid: "1704-1" }}
          onPick={setPicked}
        />
      </div>
    </div>
  );
};

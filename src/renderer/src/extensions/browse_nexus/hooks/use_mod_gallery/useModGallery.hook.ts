import { skipToken, useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";

import {
  type Mod,
  type ModImage,
  modQuery,
} from "@/extensions/nexus_integration/queries/mod/mod.query";
import type { ModSummary } from "@/extensions/nexus_integration/queries/mod_search/modSearch.query";
import type { IExtensionApi } from "@/types/IExtensionContext";
import type { IGalleryImage, IGalleryPicture } from "@/ui/components/gallery/gallery.types";

/**
 * A mod's picture as the API sends it, with its title where it has one, and the picture before the
 * mod where it's the after picture of a before/after comparison.
 */
export type ModGalleryImage = ModImage & { title?: string; before?: ModImage };

/**
 * A before/after comparison's after image starts its title with `[compare:<before id>:<before
 * path>]`, and the API leaves the before image out of the gallery, so the site reads the pair from
 * the title. shortcut: parsed here until the v3 API sends the pair as a field (LAZ-1675).
 */
const COMPARE_PREFIX = /^\[compare:\d+:(?:[^\]]*\/)?([^/\]]+)\]/;

/**
 * A gallery image with its comparison's before image, in each size, when it's a comparison's
 * after image. Both are in the same folder, so each size's URL names the before file instead.
 */
const withComparison = (image: ModGalleryImage): ModGalleryImage => {
  const title = image.title ?? "";
  const match = COMPARE_PREFIX.exec(title);

  if (!match) {
    return image;
  }

  // The path's last segment swapped, keeping any query or fragment. An address that doesn't parse
  // can't load either way, so it's left as it is.
  const beforeFile = (src: string) => {
    const url = URL.parse(src);

    if (!url) {
      return src;
    }

    url.pathname = url.pathname.replace(/[^/]*$/, () => match[1]);
    return url.href;
  };

  return {
    ...image,
    title: title.slice(match[0].length).trim(),
    before: {
      url: beforeFile(image.url),
      thumbnail_url: beforeFile(image.thumbnail_url),
      large_thumbnail_url: beforeFile(image.large_thumbnail_url),
      blurred_thumbnail_url: beforeFile(image.blurred_thumbnail_url),
      blurred_large_thumbnail_url: beforeFile(image.blurred_large_thumbnail_url),
    },
  };
};

/**
 * A mod's images in the authors' order, led by its primary image when they don't include it, as
 * a picture or a comparison's before picture, or the search's thumbnail until the mod's own query
 * has them, standing in for every size.
 */
const getGalleryImages = (summary: ModSummary, mod?: Mod): ModGalleryImage[] => {
  if (!mod) {
    if (!summary.thumbnail_url) {
      return [];
    }

    return [
      {
        url: summary.thumbnail_url,
        thumbnail_url: summary.thumbnail_url,
        large_thumbnail_url: summary.thumbnail_url,
        blurred_thumbnail_url: summary.blurred_thumbnail_url,
        blurred_large_thumbnail_url: summary.blurred_thumbnail_url,
      },
    ];
  }

  const primary = mod.primary_image;
  const gallery = mod.gallery_images.map(withComparison);

  if (!primary || gallery.some(({ url, before }) => [url, before?.url].includes(primary.url))) {
    return gallery;
  }

  return [primary, ...gallery];
};

/** One size set of a picture, in the gallery's shape. */
const toGalleryPicture = (image: ModImage): IGalleryPicture => ({
  url: image.url,
  thumbnailUrl: image.thumbnail_url,
  blurredUrl: image.blurred_large_thumbnail_url,
  blurredThumbnailUrl: image.blurred_thumbnail_url,
});

/** A mod's picture in the gallery's shape, with its title and its comparison's before picture. */
const toGalleryImage = (image: ModGalleryImage): IGalleryImage => ({
  ...toGalleryPicture(image),
  title: image.title,
  ...(image.before && { before: toGalleryPicture(image.before) }),
});

interface IPickedInOptions {
  /** The last pick, and the mod it was made in. */
  pick?: { modId: string; index: number };
  /** The open mod. */
  modId?: string;
  /** How many pictures it has. */
  count: number;
}

/** The pick's index while it's for the open mod and in its gallery, otherwise the first. */
const pickedIn = ({ pick, modId, count }: IPickedInOptions) => {
  if (!pick || pick.modId !== modId || pick.index >= count) {
    return 0;
  }

  return pick.index;
};

/**
 * The open mod's gallery, in the gallery's shape, with the index picked in it and the picture
 * behind Browse, in the API's shape for its large size: the picked one, or the first until one is.
 * Another mod's gallery starts over at its first.
 */
export const useModGallery = (api: IExtensionApi, mod?: ModSummary) => {
  const { data: details } = useQuery(modQuery(api, mod?.id ?? skipToken));
  const pictures = useMemo(() => (mod ? getGalleryImages(mod, details) : []), [mod, details]);
  const images = useMemo(() => pictures.map(toGalleryImage), [pictures]);
  const [pick, setPick] = useState<{ modId: string; index: number }>();
  const picked = pickedIn({ pick, modId: mod?.id, count: pictures.length });

  const setPicked = (index: number) => {
    if (!mod) {
      return;
    }

    setPick({ modId: mod.id, index });
  };

  return { images, picked, setPicked, backdrop: pictures[picked] };
};

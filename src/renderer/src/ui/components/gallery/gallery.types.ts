/** One side of a picture: full size, and the server's blurred versions for a blurred user. */
export interface IGalleryPicture {
  /** Full size, shown large. */
  url: string;
  /** Small, for the strip. */
  thumbnailUrl: string;
  /** The full size picture, blurred by the server. */
  blurredUrl?: string | null;
  /** The thumbnail, blurred by the server. */
  blurredThumbnailUrl?: string | null;
}

/** A gallery picture, with its author's title and, for a comparison's after picture, the one before. */
export interface IGalleryImage extends IGalleryPicture {
  /** Its author's title, named in its alt text. */
  title?: string;
  /** Where this is a comparison's after picture: the picture before. */
  before?: IGalleryPicture;
}

/** Which kind of gallery this is, named in its events. */
export type GalleryType = "mod" | "collection";

/** How a picture was picked. */
export type GalleryInput = "pointer" | "keyboard";

/** Which view a pick or a page happened in. */
export type GallerySurface = "inline" | "viewer";

/** Which way a strip was paged. */
export type GalleryDirection = "back" | "forward";

/** What opened the full-screen view. */
export type GalleryTrigger = "image" | "expand_button";

/** What else a gallery's events carry, such as `{ mod_uid }`. */
export type GalleryTrackingProperties = Record<string, string | number | boolean>;

/** What every gallery event says about where it came from. */
export interface IGalleryTrackingScope {
  /** Names the gallery in its events; nothing else depends on it. */
  galleryType: GalleryType;
  /** Added to every event, such as `{ mod_uid }`. */
  trackingProperties?: GalleryTrackingProperties;
}

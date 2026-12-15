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

/** A gallery picture, with its author's title and, for a comparison's after picture, its before. */
export interface IGalleryImage extends IGalleryPicture {
  /** Its author's title, named in its alt text. */
  title?: string;
  /** Where this is a comparison's after picture: the picture before. */
  before?: IGalleryPicture;
}

/** How a picture was picked. */
export type GalleryInput = "pointer" | "keyboard";

/** Which view a pick or a page happened in. */
export type GallerySurface = "inline" | "viewer";

/** Which way a strip was paged. */
export type GalleryDirection = "back" | "forward";

/** What opened the full-screen view. */
export type GalleryTrigger = "image" | "expand_button";

/** What a mod's gallery adds to every event. */
export interface IModGalleryTrackingProperties {
  /** The mod's composite UID. */
  mod_uid: string;
}

/** A mod's gallery, as its events name and describe it. */
export interface IModGalleryTrackingScope {
  /** Names the gallery in its events; nothing else depends on it. */
  galleryType: "mod";
  /** Added to every event. */
  trackingProperties: IModGalleryTrackingProperties;
}

/** What every gallery event says about where it came from, one shape per kind of gallery. */
export type GalleryTrackingScope = IModGalleryTrackingScope;

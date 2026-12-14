import { useContext, useMemo } from "react";

import { MainContext } from "@/contexts/main_context/MainContext";
import type { IExtensionApi } from "@/types/IExtensionContext";

import type {
  GalleryDirection,
  GalleryInput,
  GallerySurface,
  GalleryTrigger,
  IGalleryTrackingScope,
} from "../gallery.types";

/**
 * A gallery's analytics, one typed method per event. Every event carries `gallery_type` and the
 * caller's own properties, which never stand in for it. Game, profile and user ride along as
 * super properties. Pure, so it can be built outside React.
 */
export const createGalleryTracker = (
  api: IExtensionApi,
  { galleryType, trackingProperties }: IGalleryTrackingScope,
) => {
  const track = (eventName: string, properties: Record<string, unknown>) => {
    const all = { ...trackingProperties, ...properties, gallery_type: galleryType };

    api.events.emit("analytics-track-mixpanel-event", {
      eventName,
      properties: Object.fromEntries(
        Object.entries(all).filter(([, value]) => value !== undefined),
      ),
    });
  };

  return {
    // The full-screen view opening, on the picture it opened on, by the picture or its button.
    trackViewerOpened: (props: {
      /** Which picture it opened on, counting from 1. */
      image_index: number;
      /** How many pictures the gallery has. */
      image_count: number;
      /** Whether the picture or its button opened it. */
      trigger: GalleryTrigger;
    }) => track("app_gallery_viewer_opened", props),

    // A picture picked, in either view.
    trackImageSelected: (props: {
      /** Which picture, counting from 1. */
      image_index: number;
      /** How many pictures the gallery has. */
      image_count: number;
      /** Whether it was clicked or picked with the keys. */
      input: GalleryInput;
      /** Whether it was picked inline or full screen. */
      surface: GallerySurface;
    }) => track("app_gallery_image_selected", props),

    // A strip paged by its arrows, in either view.
    trackPaged: (props: {
      /** Which way the strip was paged. */
      direction: GalleryDirection;
      /** Whether the strip was inline or full screen. */
      surface: GallerySurface;
    }) => track("app_gallery_paged", props),
  };
};

export type GalleryTracker = ReturnType<typeof createGalleryTracker>;

/**
 * The tracker for a gallery, built once per api and scope. Reads the context itself rather than
 * through `@/contexts`, which would pull the app's layout into every gallery.
 */
export const useGalleryTracker = ({
  galleryType,
  trackingProperties,
}: IGalleryTrackingScope): GalleryTracker => {
  const { api } = useContext(MainContext);
  const propertiesKey = JSON.stringify(trackingProperties ?? {});

  return useMemo(
    () => createGalleryTracker(api, { galleryType, trackingProperties: JSON.parse(propertiesKey) }),
    [api, galleryType, propertiesKey],
  );
};

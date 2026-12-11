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
      image_index: number;
      image_count: number;
      trigger: GalleryTrigger;
    }) => track("app_gallery_viewer_opened", props),

    // A picture picked, `image_index` counting from 1, in either view.
    trackImageSelected: (props: {
      image_index: number;
      image_count: number;
      input: GalleryInput;
      surface: GallerySurface;
    }) => track("app_gallery_image_selected", props),

    // A strip paged by its arrows, in either view.
    trackPaged: (props: { direction: GalleryDirection; surface: GallerySurface }) =>
      track("app_gallery_paged", props),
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

import { useContext, useMemo } from "react";

import { MainContext } from "@/contexts/main_context/MainContext";

import type { GalleryTrackingScope } from "../gallery.types";
import { createGalleryTracker, type GalleryTracker } from "./galleryTracker";

/**
 * The tracker for a gallery, built once per api and scope. Reads the context itself rather than
 * through `@/contexts`, which would pull the app's layout into every gallery.
 */
export const useGalleryTracker = ({
  galleryType,
  trackingProperties,
}: GalleryTrackingScope): GalleryTracker => {
  const { api } = useContext(MainContext);
  const propertiesKey = JSON.stringify(trackingProperties);

  return useMemo(
    () => createGalleryTracker(api, { galleryType, trackingProperties: JSON.parse(propertiesKey) }),
    [api, galleryType, propertiesKey],
  );
};

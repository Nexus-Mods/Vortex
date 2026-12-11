import { describe, expect, it, vi } from "vitest";

import type { IExtensionApi } from "@/types/IExtensionContext";

import { createGalleryTracker } from "./galleryTracker";

const trackerFor = (scope: Parameters<typeof createGalleryTracker>[1]) => {
  const emit = vi.fn<(event: string, payload: { properties: Record<string, unknown> }) => void>();
  const tracker = createGalleryTracker({ events: { emit } } as unknown as IExtensionApi, scope);

  return { emit, tracker };
};

describe("createGalleryTracker", () => {
  it("sends each event with the gallery type and the caller's properties", () => {
    const { emit, tracker } = trackerFor({
      galleryType: "mod",
      trackingProperties: { mod_uid: "1704-1" },
    });

    tracker.trackViewerOpened({ image_index: 2, image_count: 5, trigger: "expand_button" });
    tracker.trackImageSelected({
      image_index: 3,
      image_count: 5,
      input: "keyboard",
      surface: "viewer",
    });
    tracker.trackPaged({ direction: "forward", surface: "inline" });

    expect(emit.mock.calls).toEqual([
      [
        "analytics-track-mixpanel-event",
        {
          eventName: "app_gallery_viewer_opened",
          properties: {
            mod_uid: "1704-1",
            image_index: 2,
            image_count: 5,
            trigger: "expand_button",
            gallery_type: "mod",
          },
        },
      ],
      [
        "analytics-track-mixpanel-event",
        {
          eventName: "app_gallery_image_selected",
          properties: {
            mod_uid: "1704-1",
            image_index: 3,
            image_count: 5,
            input: "keyboard",
            surface: "viewer",
            gallery_type: "mod",
          },
        },
      ],
      [
        "analytics-track-mixpanel-event",
        {
          eventName: "app_gallery_paged",
          properties: {
            mod_uid: "1704-1",
            direction: "forward",
            surface: "inline",
            gallery_type: "mod",
          },
        },
      ],
    ]);
  });

  it("leaves out properties with no value, and lets none stand in for the gallery type", () => {
    const { emit, tracker } = trackerFor({
      galleryType: "collection",
      trackingProperties: { gallery_type: "mod", extra: undefined as unknown as string },
    });

    tracker.trackPaged({ direction: "back", surface: "viewer" });

    expect(emit.mock.calls[0][1].properties).toEqual({
      direction: "back",
      surface: "viewer",
      gallery_type: "collection",
    });
  });
});

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import React, { type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ModSummary } from "@/extensions/nexus_integration/queries/mod_search/modSearch.query";
import type { IExtensionApi } from "@/types/IExtensionContext";
import { queryClient } from "@/util/query_client/queryClient";

const mocks = vi.hoisted(() => ({ mods: {} as Record<string, unknown> }));

vi.mock("@/extensions/nexus_integration/nexusV3Client", () => ({
  createVortexNexusV3Client: () => ({
    getModById: (id: string) =>
      id in mocks.mods ? Promise.resolve(mocks.mods[id]) : new Promise(() => undefined),
  }),
}));

import { useModGallery } from "./useModGallery.hook";

const summary = (id: string, thumbnail_url: string | null = "thumb.png") =>
  ({
    id,
    thumbnail_url,
    blurred_thumbnail_url: thumbnail_url && thumbnail_url.replace(".png", "-blurred.png"),
  }) as ModSummary;

const primary = (name: string) => ({
  url: `${name}.png`,
  thumbnail_url: `${name}-thumb.png`,
  large_thumbnail_url: `${name}-large.png`,
  blurred_thumbnail_url: `${name}-blurred.png`,
  blurred_large_thumbnail_url: `${name}-blurred-large.png`,
});

const image = (name: string, title = "") => ({ ...primary(name), id: name, title });

/** The gallery's shape for one of the pictures above. */
const shown = (name: string, title?: string) => ({
  url: `${name}.png`,
  thumbnailUrl: `${name}-thumb.png`,
  blurredUrl: `${name}-blurred-large.png`,
  blurredThumbnailUrl: `${name}-blurred.png`,
  title,
});

const renderGallery = (mod?: ModSummary) => {
  const client = new QueryClient({ defaultOptions: queryClient.getDefaultOptions() });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return renderHook(
    (props: { mod?: ModSummary }) => useModGallery({} as IExtensionApi, props.mod),
    {
      initialProps: { mod },
      wrapper,
    },
  );
};

/** Renders the mod's gallery and waits for its own images to arrive. */
const loadedGallery = async (mod: ModSummary) => {
  const view = renderGallery(mod);
  await waitFor(() => expect(view.result.current.images[0]?.thumbnailUrl).not.toBe("thumb.png"));
  return view;
};

describe("useModGallery", () => {
  beforeEach(() => {
    mocks.mods = {};
  });

  it("has no gallery or backdrop without a mod", () => {
    const { result } = renderGallery();

    expect(result.current.images).toEqual([]);
    expect(result.current.backdrop).toBeUndefined();
  });

  it("shows the search's thumbnail until the mod's own images arrive", () => {
    const { result } = renderGallery(summary("1"));

    expect(result.current.images).toEqual([
      {
        url: "thumb.png",
        thumbnailUrl: "thumb.png",
        blurredUrl: "thumb-blurred.png",
        blurredThumbnailUrl: "thumb-blurred.png",
      },
    ]);
    expect(result.current.backdrop?.large_thumbnail_url).toBe("thumb.png");
    expect(renderGallery(summary("1", null)).result.current.images).toEqual([]);
  });

  it("shows the gallery in the authors' order, titled, with the first behind", async () => {
    mocks.mods["1"] = {
      primary_image: primary("a"),
      gallery_images: [image("a", "Front"), image("b")],
    };

    const { result } = await loadedGallery(summary("1"));

    expect(result.current.images).toEqual([shown("a", "Front"), shown("b", "")]);
    expect(result.current.picked).toBe(0);
    expect(result.current.backdrop?.large_thumbnail_url).toBe("a-large.png");
  });

  it("puts the primary image first when the gallery doesn't have it", async () => {
    mocks.mods["1"] = { primary_image: primary("p"), gallery_images: [image("a")] };

    const { result } = await loadedGallery(summary("1"));

    expect(result.current.images).toEqual([shown("p"), shown("a", "")]);
  });

  it("pairs a comparison's after image with its before image, named in its title", async () => {
    const sizes = (file: string) => ({
      url: `https://cdn/mods/1/images/57/${file}?v=2#top`,
      thumbnail_url: `https://cdn/mods/1/images/thumbnails/57/${file}`,
      large_thumbnail_url: `https://img/1/t/large/5/57/${file}`,
      blurred_thumbnail_url: `https://img/1/tb/med/5/57/${file}`,
      blurred_large_thumbnail_url: `https://img/1/tb/large/5/57/${file}`,
    });
    mocks.mods["1"] = {
      primary_image: null,
      gallery_images: [
        { ...sizes("57-after.png"), id: "2", title: "[compare:1:57/57-before.png] At night" },
        image("b", "[compare] isn't one"),
      ],
    };

    const { result } = await loadedGallery(summary("1"));

    const gallerySizes = (file: string) => ({
      url: `https://cdn/mods/1/images/57/${file}?v=2#top`,
      thumbnailUrl: `https://cdn/mods/1/images/thumbnails/57/${file}`,
      blurredUrl: `https://img/1/tb/large/5/57/${file}`,
      blurredThumbnailUrl: `https://img/1/tb/med/5/57/${file}`,
    });

    expect(result.current.images).toEqual([
      { ...gallerySizes("57-after.png"), title: "At night", before: gallerySizes("57-before.png") },
      shown("b", "[compare] isn't one"),
    ]);
  });

  it("doesn't put the primary image first when it's a comparison's before image", async () => {
    mocks.mods["1"] = {
      primary_image: primary("https://cdn/57/before"),
      gallery_images: [image("https://cdn/57/after", "[compare:1:57/before.png]")],
    };

    const { result } = await loadedGallery(summary("1"));

    expect(result.current.images.map(({ url }) => url)).toEqual(["https://cdn/57/after.png"]);
  });

  it("shows nothing for a mod with no images", async () => {
    mocks.mods["1"] = { primary_image: null, gallery_images: [] };

    const { result } = renderGallery(summary("1"));

    await waitFor(() => expect(result.current.images).toEqual([]));
    expect(result.current.backdrop).toBeUndefined();
  });

  it("puts the picked image behind, until another mod opens", async () => {
    mocks.mods["1"] = { primary_image: null, gallery_images: [image("a"), image("b")] };
    mocks.mods["2"] = { primary_image: null, gallery_images: [image("c")] };
    const { result, rerender } = await loadedGallery(summary("1"));

    act(() => result.current.setPicked(1));
    expect(result.current.picked).toBe(1);
    expect(result.current.backdrop?.url).toBe("b.png");

    rerender({ mod: summary("2") });
    await waitFor(() => expect(result.current.backdrop?.url).toBe("c.png"));
  });

  it("starts a mod's gallery at its first picture when it's opened again", async () => {
    mocks.mods["1"] = { primary_image: null, gallery_images: [image("a"), image("b"), image("c")] };
    mocks.mods["2"] = { primary_image: null, gallery_images: [image("d")] };
    const { result, rerender } = await loadedGallery(summary("1"));

    act(() => result.current.setPicked(2));
    rerender({ mod: summary("2") });
    await waitFor(() => expect(result.current.backdrop?.url).toBe("d.png"));
    rerender({ mod: summary("1") });

    expect(result.current.picked).toBe(0);
    expect(result.current.backdrop?.url).toBe("a.png");
  });

  it("starts another mod's gallery at its first picture", async () => {
    mocks.mods["1"] = { primary_image: null, gallery_images: [image("a"), image("b"), image("c")] };
    mocks.mods["2"] = { primary_image: null, gallery_images: [image("d"), image("e")] };
    const { result, rerender } = await loadedGallery(summary("1"));

    act(() => result.current.setPicked(2));
    rerender({ mod: summary("2") });

    expect(result.current.picked).toBe(0);
    await waitFor(() => expect(result.current.backdrop?.url).toBe("d.png"));
    expect(result.current.picked).toBe(0);
  });
});

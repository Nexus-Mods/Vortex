import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React from "react";
import { describe, it, expect, vi } from "vitest";

import {
  HOVER_REFRESH_FLOOR,
  scheduleMembershipRefresh,
} from "@/extensions/nexus_integration/membership";
import type { IExtensionApi } from "@/types/IExtensionContext";

import { CollectionTile, type ICollectionTileProps } from "./CollectionTile";

// Isolate the tile from heavy app utilities — none are exercised by these tests.
// schedule() runs its trigger immediately so hover tests can observe the effect synchronously.
vi.mock("@/util/Debouncer", () => ({
  default: class {
    schedule(_onExpire: unknown, trigger?: () => void) {
      trigger?.();
      return undefined;
    }
  },
}));
vi.mock("@/util/util", () => ({ delayed: () => Promise.resolve() }));
vi.mock("@/util/selectors", () => ({ isCollectionModPresent: () => false }));
// the tile only asks for a refresh; the scheduler itself is covered by membership.test.ts
vi.mock("@/extensions/nexus_integration/membership", () => ({
  scheduleMembershipRefresh: vi.fn(),
  HOVER_REFRESH_FLOOR: 5 * 60 * 1000,
}));
// Fills in `{{…}}`, which the shared stub leaves alone, so the tooltip shows the count.
const { t, i18n } = vi.hoisted(() => ({
  t: (key: string, options?: Record<string, string>) =>
    key.replace(/{{(\w+)}}/g, (_, name: string) => options?.[name] ?? ""),
  i18n: { language: "en" },
}));

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useTranslation: () => Object.assign([t, undefined, true], { t, i18n, ready: true }),
}));

// --- Helpers ---

// A minimal, fully-typed stand-in for the fields of ICollection the tile reads,
// so tests can assert against the fixture rather than hardcoded strings.
interface TestCollection {
  badges: { description: string; name: string }[];
  category: { name: string };
  endorsements: number;
  latestPublishedRevision: { adultContent: boolean; modCount: number; totalSize: number };
  name: string;
  slug: string;
  summary: string;
  tileImage: { thumbnailUrl: string };
  user: { avatar: string; name: string };
}

const makeCollection = (overrides: Partial<TestCollection> = {}): TestCollection => ({
  badges: [],
  category: { name: "Gameplay" },
  endorsements: 1234,
  latestPublishedRevision: { adultContent: false, modCount: 42, totalSize: 1024 },
  name: "My Collection",
  slug: "my-collection",
  summary: "A great collection of mods.",
  tileImage: { thumbnailUrl: "tile.png" },
  user: { avatar: "avatar.png", name: "Author Name" },
  ...overrides,
});

// state present so the canBeAdded/login logic runs
const makeApi = () => {
  const emit = vi.fn();
  const api = { events: { emit }, getState: () => ({}) } as unknown as IExtensionApi;
  return { api, emit };
};

const renderComponent = ({
  collection = makeCollection(),
  isLoggedIn,
}: { collection?: TestCollection; isLoggedIn?: boolean } = {}) => {
  const onAddCollection = vi.fn();
  const onViewPage = vi.fn();
  const { api, emit } = makeApi();

  const { container } = render(
    <CollectionTile
      api={api}
      collection={collection as unknown as ICollectionTileProps["collection"]}
      isLoggedIn={isLoggedIn}
      onAddCollection={onAddCollection}
      onViewPage={onViewPage}
    />,
  );

  return { api, collection, container, emit, onAddCollection, onViewPage };
};

// --- Tests ---

describe("CollectionTile", () => {
  describe("content", () => {
    it("renders the collection name, author, category and summary", () => {
      const { collection } = renderComponent();
      expect(screen.getByText(collection.name)).toBeInTheDocument();
      expect(screen.getByText(collection.user.name)).toBeInTheDocument();
      expect(screen.getByText(collection.category.name)).toBeInTheDocument();
      expect(screen.getByText(collection.summary)).toBeInTheDocument();
    });

    it("renders the tile image with the collection name as alt text", () => {
      const { collection } = renderComponent();
      expect(screen.getByRole("img", { name: collection.name })).toBeInTheDocument();
    });

    it("rounds the endorsement count down, like the website", () => {
      renderComponent({ collection: makeCollection({ endorsements: 19990 }) });
      expect(screen.getByTestId("collection-tile-endorsements")).toHaveTextContent("19.9k");
    });

    it("shows the exact endorsement count on hover", async () => {
      renderComponent({ collection: makeCollection({ endorsements: 19990 }) });
      await userEvent.hover(screen.getByTestId("collection-tile-endorsements"));
      expect(await screen.findByRole("tooltip")).toHaveTextContent("19,990");
    });

    it("does not show the Adult label for non-adult collections", () => {
      renderComponent();
      expect(screen.queryByText("Adult")).not.toBeInTheDocument();
    });

    it("shows the Adult label for adult collections", () => {
      const collection = makeCollection({
        latestPublishedRevision: { adultContent: true, modCount: 1, totalSize: 1 },
      });
      renderComponent({ collection });
      expect(screen.getByText("Adult")).toBeInTheDocument();
    });
  });

  describe("actions", () => {
    it("calls onViewPage when the view page button is clicked", async () => {
      const { onViewPage } = renderComponent();
      await userEvent.click(screen.getByRole("button", { name: /view page/i }));
      expect(onViewPage).toHaveBeenCalledOnce();
    });

    it("offers the add-collection action when logged in", () => {
      renderComponent({ isLoggedIn: true });
      expect(screen.getByRole("button", { name: /add collection/i })).toBeInTheDocument();
    });

    it("prompts to log in when logged out", () => {
      renderComponent({ isLoggedIn: false });
      expect(screen.getByRole("button", { name: /log in to add/i })).toBeInTheDocument();
    });
  });

  describe("hover", () => {
    it("does not refresh the membership while logged out", () => {
      // asserted against this render's own api, so a call from an earlier test can't satisfy it
      const { api } = renderComponent({ isLoggedIn: false });
      fireEvent.mouseEnter(screen.getByTestId("collection-tile"));
      expect(scheduleMembershipRefresh).not.toHaveBeenCalledWith(api, HOVER_REFRESH_FLOOR);
    });

    it("refreshes the membership while logged in, floored", () => {
      const { api } = renderComponent({ isLoggedIn: true });
      fireEvent.mouseEnter(screen.getByTestId("collection-tile"));
      expect(scheduleMembershipRefresh).toHaveBeenCalledWith(api, HOVER_REFRESH_FLOOR);
    });
  });
});

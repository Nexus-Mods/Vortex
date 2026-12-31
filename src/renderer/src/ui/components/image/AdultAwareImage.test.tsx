import { render } from "@testing-library/react";
import React from "react";
import { useSelector } from "react-redux";
import { describe, it, expect, vi, beforeEach } from "vitest";

import { AdultAwareImage } from "./AdultAwareImage";

// react-redux is mocked so we can drive the logged-in user's preference directly.
vi.mock("react-redux", () => ({ useSelector: vi.fn() }));
// avoid pulling the real selector module (and its transitive deps) into the test.
vi.mock("@/extensions/nexus_integration/selectors", () => ({ userInfo: () => undefined }));

// --- Helpers ---

const mockUserInfo = (value: { adultBlurImages?: boolean } | undefined) => {
  (useSelector as unknown as ReturnType<typeof vi.fn>).mockReturnValue(value);
};

const renderComponent = (props: Partial<React.ComponentProps<typeof AdultAwareImage>> = {}) => {
  render(<AdultAwareImage alt="img" isAdult={true} src="x.png" {...props} />);
};

const getImg = () => document.querySelector("img");

beforeEach(() => {
  vi.clearAllMocks();
});

// --- Tests ---

describe("AdultAwareImage", () => {
  it("blurs adult content when the user opts into blurring", () => {
    mockUserInfo({ adultBlurImages: true });
    renderComponent();
    expect(getImg()).toHaveClass("nxm-image-media-blurred");
  });

  it("does not blur adult content when the user opts out", () => {
    mockUserInfo({ adultBlurImages: false });
    renderComponent();
    expect(getImg()).not.toHaveClass("nxm-image-media-blurred");
  });

  it("never blurs non-adult content", () => {
    mockUserInfo({ adultBlurImages: true });
    renderComponent({ isAdult: false });
    expect(getImg()).not.toHaveClass("nxm-image-media-blurred");
  });

  it("blurs adult content by default when no user is logged in", () => {
    mockUserInfo(undefined);
    renderComponent();
    expect(getImg()).toHaveClass("nxm-image-media-blurred");
  });

  describe("with a version the server blurred", () => {
    it("shows that instead, without blurring it again, filling the frame as a blur does", () => {
      mockUserInfo({ adultBlurImages: true });
      renderComponent({ blurredSrc: "x-blurred.png" });

      expect(getImg()).toHaveAttribute("src", "x-blurred.png");
      expect(getImg()).not.toHaveClass("nxm-image-media-blurred");
      expect(getImg()).toHaveClass("nxm-image-media-cover");
    });

    it("fits it inside the frame whole when asked to", () => {
      mockUserInfo({ adultBlurImages: true });
      renderComponent({ blurredSrc: "x-blurred.png", blurredFit: "contain" });

      expect(getImg()).toHaveAttribute("src", "x-blurred.png");
      expect(getImg()).toHaveClass("nxm-image-media-contain");
    });

    it("shows the picture itself when the user opts out of blurring", () => {
      mockUserInfo({ adultBlurImages: false });
      renderComponent({ blurredSrc: "x-blurred.png" });

      expect(getImg()).toHaveAttribute("src", "x.png");
    });

    it("shows the picture itself for content that isn't adult", () => {
      mockUserInfo({ adultBlurImages: true });
      renderComponent({ isAdult: false, blurredSrc: "x-blurred.png" });

      expect(getImg()).toHaveAttribute("src", "x.png");
    });
  });
});

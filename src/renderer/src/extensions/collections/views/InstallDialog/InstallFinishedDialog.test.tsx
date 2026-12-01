import { render, screen } from "@testing-library/react";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { IExtensionApi } from "@/types/IExtensionContext";
import {
  getFailedOptionalMods,
  getFailedRequiredMods,
  isActiveSessionStalled,
} from "@/util/collectionInstallSessionSelectors";

import type InstallDriver from "../../util/InstallDriver";
import InstallFinishedDialog from "./InstallFinishedDialog";

const { translate, useSelector } = vi.hoisted(() => ({
  translate: vi.fn((key: string) => key),
  useSelector: vi.fn(),
}));

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: translate }) }));
vi.mock("react-redux", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useSelector,
}));
vi.mock("@/controls/Modal", () => {
  const content = ({ children }: React.PropsWithChildren) => <>{children}</>;
  return {
    default: Object.assign(content, {
      Header: content,
      Title: content,
      Body: content,
      Footer: content,
    }),
  };
});
vi.mock("../CollectionTile", () => ({ default: () => null }));

const countKey = "{{count}} mod could not be installed";
const requiredExplanation =
  "Some required mods failed to install (for example after a network interruption), " +
  "so the collection is not fully installed. Review the failed mods to retry them.";

function renderReview({ required = 0, optional = 0, stalled = false }) {
  useSelector.mockImplementation((selector) => {
    if (selector === getFailedRequiredMods) return Array.from({ length: required });
    if (selector === getFailedOptionalMods) return Array.from({ length: optional });
    if (selector === isActiveSessionStalled) return stalled;
    return {};
  });
  const driver = {
    collection: { id: "collection", attributes: { name: "FallUI Series" } },
    step: "review",
    onUpdate: () => vi.fn(),
    collectionInfo: { user: { memberId: 1 } },
  } as unknown as InstallDriver;

  render(
    <InstallFinishedDialog
      api={{ NAMESPACE: "collection" } as IExtensionApi}
      driver={driver}
      editCollection={vi.fn()}
      onClone={vi.fn()}
    />,
  );
}

describe("InstallFinishedDialog", () => {
  beforeEach(() => {
    translate.mockClear();
    useSelector.mockReset();
  });

  it("describes the optional failures in a stalled install", () => {
    renderReview({ optional: 2, stalled: true });

    expect(translate).toHaveBeenCalledWith(
      "The collection installation stalled. Review the failed optional mods to retry them.",
      { ns: "collection" },
    );
    expect(translate).not.toHaveBeenCalledWith(requiredExplanation, { ns: "collection" });
    expect(translate).toHaveBeenCalledWith(countKey, { count: 2, ns: "collection" });
    expect(screen.getByRole("button", { name: "View failed mods" })).toBeEnabled();
  });

  it("describes a stall with no recorded failures without offering a failed-mod list", () => {
    renderReview({ stalled: true });

    expect(translate).toHaveBeenCalledWith(
      "The collection installation stalled before it could finish.",
      { ns: "collection" },
    );
    expect(translate).not.toHaveBeenCalledWith(countKey, { count: 0, ns: "collection" });
    expect(screen.queryByRole("button", { name: "View failed mods" })).toBeNull();
    expect(screen.getByRole("button", { name: "Close" })).toBeEnabled();
  });

  it("keeps the required-failure explanation when a required mod failed", () => {
    renderReview({ required: 1 });

    expect(translate).toHaveBeenCalledWith(requiredExplanation, { ns: "collection" });
    expect(translate).toHaveBeenCalledWith(countKey, { count: 1, ns: "collection" });
    expect(screen.getByRole("button", { name: "View failed mods" })).toBeEnabled();
  });
});

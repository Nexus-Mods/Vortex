import { renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { useIsModalOpenOver, useOpenedAt, useTrackOpenModal } from "./useOpenModals.hook";

// A legacy modal: when it opened, and whether a new modal is open over it.
const renderLegacyModal = () =>
  renderHook(() => {
    const openedAt = useOpenedAt(true);
    return useIsModalOpenOver(openedAt);
  });

describe("useOpenModals", () => {
  it("reports nothing over a legacy modal when no new modal is open", () => {
    const legacy = renderLegacyModal();

    expect(legacy.result.current).toBe(false);
  });

  it("reports a new modal over a legacy one while it's open", () => {
    const legacy = renderLegacyModal();
    const modal = renderHook(({ isOpen }) => useTrackOpenModal(isOpen), {
      initialProps: { isOpen: true },
    });

    expect(legacy.result.current).toBe(true);

    modal.rerender({ isOpen: false });

    expect(legacy.result.current).toBe(false);
  });

  it("reports nothing over a legacy modal opened after the new one", () => {
    const modal = renderHook(() => useTrackOpenModal(true));
    const legacy = renderLegacyModal();

    expect(legacy.result.current).toBe(false);

    modal.unmount();
  });

  it("reports a new modal over a legacy one until the last of several closes", () => {
    const legacy = renderLegacyModal();
    const first = renderHook(() => useTrackOpenModal(true));
    const second = renderHook(() => useTrackOpenModal(true));

    first.unmount();

    expect(legacy.result.current).toBe(true);

    second.unmount();

    expect(legacy.result.current).toBe(false);
  });

  it("reports nothing over a legacy modal that isn't open", () => {
    const legacy = renderHook(() => useIsModalOpenOver(useOpenedAt(false)));
    const modal = renderHook(() => useTrackOpenModal(true));

    expect(legacy.result.current).toBe(false);

    modal.unmount();
  });
});

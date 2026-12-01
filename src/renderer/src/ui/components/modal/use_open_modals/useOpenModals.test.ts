import { renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { useIsModalOpen, useTrackOpenModal } from "./useOpenModals.hook";

describe("useOpenModals", () => {
  it("reports no modal open when none has registered", () => {
    const { result } = renderHook(() => useIsModalOpen());

    expect(result.current).toBe(false);
  });

  it("reports a modal open while one is open", () => {
    const { result } = renderHook(() => useIsModalOpen());
    const modal = renderHook(({ isOpen }) => useTrackOpenModal(isOpen), {
      initialProps: { isOpen: true },
    });

    expect(result.current).toBe(true);

    modal.rerender({ isOpen: false });

    expect(result.current).toBe(false);
  });

  it("stays open until the last of several modals closes", () => {
    const { result } = renderHook(() => useIsModalOpen());
    const first = renderHook(() => useTrackOpenModal(true));
    const second = renderHook(() => useTrackOpenModal(true));

    first.unmount();

    expect(result.current).toBe(true);

    second.unmount();

    expect(result.current).toBe(false);
  });
});

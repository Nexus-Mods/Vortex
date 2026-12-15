import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { useTableCollapse } from "./useTableCollapse.hook";

const NONE: ReadonlyArray<string | undefined> = [];

describe("useTableCollapse", () => {
  describe("kept by the table", () => {
    it("collapses and opens a group", () => {
      const { result } = renderHook(() => useTableCollapse({ opening: NONE }));

      act(() => result.current.toggle("a"));
      expect([...result.current.collapsed]).toEqual(["a"]);

      act(() => result.current.toggle("a"));
      expect([...result.current.collapsed]).toEqual([]);
    });

    it("collapses and opens every group", () => {
      const { result } = renderHook(() => useTableCollapse({ opening: NONE }));

      act(() => result.current.setAllExpanded({ expanded: false, groupIds: ["a", "b"] }));
      expect([...result.current.collapsed]).toEqual(["a", "b"]);

      act(() => result.current.setAllExpanded({ expanded: true, groupIds: ["a", "b"] }));
      expect([...result.current.collapsed]).toEqual([]);
    });

    it("keeps two changes made together", () => {
      const { result } = renderHook(() => useTableCollapse({ opening: NONE }));

      act(() => {
        result.current.toggle("a");
        result.current.toggle("b");
      });

      expect([...result.current.collapsed]).toEqual(["a", "b"]);
    });

    it("opens a group it's bringing into view, which stays open after", () => {
      const { result, rerender } = renderHook(({ opening }) => useTableCollapse({ opening }), {
        initialProps: { opening: NONE },
      });
      act(() => result.current.setAllExpanded({ expanded: false, groupIds: ["a", "b"] }));

      rerender({ opening: ["a", undefined] });
      expect([...result.current.collapsed]).toEqual(["b"]);

      rerender({ opening: NONE });
      expect([...result.current.collapsed]).toEqual(["b"]);
    });
  });

  describe("kept by the page", () => {
    it("shows what it's given, handing each change back", () => {
      const onCollapsedChange = vi.fn();
      const { result, rerender } = renderHook(
        ({ collapsed }) => useTableCollapse({ collapsed, onCollapsedChange, opening: NONE }),
        { initialProps: { collapsed: ["a"] } },
      );

      expect([...result.current.collapsed]).toEqual(["a"]);

      act(() => result.current.toggle("b"));
      expect(onCollapsedChange).toHaveBeenLastCalledWith(["a", "b"]);
      expect([...result.current.collapsed]).toEqual(["a"]);

      rerender({ collapsed: ["a", "b"] });
      expect([...result.current.collapsed]).toEqual(["a", "b"]);

      act(() => result.current.toggle("a"));
      expect(onCollapsedChange).toHaveBeenLastCalledWith(["b"]);
    });

    it("shows a group it's bringing into view open, and hands back that it opened", () => {
      const onCollapsedChange = vi.fn();
      const { result } = renderHook(() =>
        useTableCollapse({ collapsed: ["a", "b"], onCollapsedChange, opening: [undefined, "b"] }),
      );

      expect([...result.current.collapsed]).toEqual(["a"]);
      expect(onCollapsedChange).toHaveBeenCalledExactlyOnceWith(["a"]);
    });

    it("collapses and opens only the groups it has, keeping the rest", () => {
      const onCollapsedChange = vi.fn();
      const { result } = renderHook(() =>
        useTableCollapse({ collapsed: ["other:x", "a"], onCollapsedChange, opening: NONE }),
      );

      act(() => result.current.setAllExpanded({ expanded: false, groupIds: ["a", "b"] }));
      expect(onCollapsedChange).toHaveBeenLastCalledWith(["other:x", "a", "b"]);

      act(() => result.current.setAllExpanded({ expanded: true, groupIds: ["a", "b"] }));
      expect(onCollapsedChange).toHaveBeenLastCalledWith(["other:x"]);
    });

    it("builds two changes made together on each other", () => {
      const onCollapsedChange = vi.fn();
      const given = ["a"];
      const { result } = renderHook(() =>
        useTableCollapse({ collapsed: given, onCollapsedChange, opening: NONE }),
      );

      act(() => {
        result.current.toggle("b");
        result.current.toggle("c");
      });

      expect(onCollapsedChange).toHaveBeenLastCalledWith(["a", "b", "c"]);
    });

    it("keeps its own when given a list without a way to hand changes back", () => {
      const { result } = renderHook(() => useTableCollapse({ collapsed: ["a"], opening: NONE }));

      act(() => result.current.toggle("b"));

      expect([...result.current.collapsed]).toEqual(["b"]);
    });

    it("hands nothing back while no group it's bringing into view is collapsed", () => {
      const onCollapsedChange = vi.fn();
      renderHook(() => useTableCollapse({ collapsed: ["a"], onCollapsedChange, opening: ["b"] }));

      expect(onCollapsedChange).not.toHaveBeenCalled();
    });
  });
});

import { onlineManager, QueryClient, QueryObserver } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";

import { queryClient } from "./queryClient";

const client = () => new QueryClient({ defaultOptions: queryClient.getDefaultOptions() });

const failing = () => {
  const queryFn = vi.fn().mockRejectedValue(new Error("offline"));
  return { queryKey: ["offline-test"], queryFn };
};

describe("queryClient", () => {
  it("fails a query offline rather than waiting to be online", async () => {
    const query = failing();
    onlineManager.setOnline(false);

    try {
      await expect(client().fetchQuery(query)).rejects.toThrow("offline");
    } finally {
      onlineManager.setOnline(true);
    }
  });

  it("fails a mutation offline rather than waiting to be online", async () => {
    const mutationFn = vi.fn().mockRejectedValue(new Error("offline"));
    const mutating = client();
    onlineManager.setOnline(false);

    try {
      await expect(
        mutating.getMutationCache().build(mutating, { mutationFn }).execute(undefined),
      ).rejects.toThrow("offline");
    } finally {
      onlineManager.setOnline(true);
    }
  });

  it("asks again, once the connection's back, after failing offline", async () => {
    const query = failing();
    onlineManager.setOnline(false);
    const reconnecting = client();
    reconnecting.mount();
    const observer = new QueryObserver(reconnecting, query);
    const unsubscribe = observer.subscribe(() => {});

    try {
      await vi.waitFor(() => expect(observer.getCurrentResult().status).toBe("error"));
      onlineManager.setOnline(true);

      await vi.waitFor(() => expect(query.queryFn).toHaveBeenCalledTimes(2));
    } finally {
      unsubscribe();
      reconnecting.unmount();
      onlineManager.setOnline(true);
    }
  });
});

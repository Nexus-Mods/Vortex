import { describe, expect, it, vi } from "vitest";

import type { IState } from "@/types/IState";

import { onLoggingIn } from "./onLoggingIn";

/** An api whose Nexus account can be changed, telling the watcher each time, as a store would. */
const accountApi = (loggedIn: boolean) => {
  let state = { confidential: { account: { nexus: loggedIn ? { APIKey: "key" } : {} } } };
  let changed = () => {};
  const api = {
    getState: () => state as unknown as IState,
    onStateChange: (_path: string[], callback: () => void) => {
      changed = callback;
    },
  };

  /** Sets the account, as logging in, out, or refreshing a token does. */
  const setAccount = (nexus: object) => {
    state = { confidential: { account: { nexus } } };
    changed();
  };

  return { api, setAccount };
};

describe("onLoggingIn", () => {
  it("calls back on logging in", () => {
    const { api, setAccount } = accountApi(false);
    const onLogin = vi.fn<() => void>();
    onLoggingIn(api, onLogin);

    setAccount({ APIKey: "key" });

    expect(onLogin).toHaveBeenCalledTimes(1);
  });

  it("doesn't call back as the account changes while logged in, as a token refresh does", () => {
    const { api, setAccount } = accountApi(true);
    const onLogin = vi.fn<() => void>();
    onLoggingIn(api, onLogin);

    setAccount({ APIKey: "refreshed" });

    expect(onLogin).not.toHaveBeenCalled();
  });

  it("calls back again on logging in after logging out", () => {
    const { api, setAccount } = accountApi(true);
    const onLogin = vi.fn<() => void>();
    onLoggingIn(api, onLogin);

    setAccount({});
    setAccount({ APIKey: "key" });

    expect(onLogin).toHaveBeenCalledTimes(1);
  });
});

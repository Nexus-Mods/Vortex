import type { IState } from "@/types/IState";

import { isLoggedIn } from "../../../nexus_integration/selectors";

/** What watching the login needs of the api. */
interface IAccountApi {
  /** The current state. */
  getState: () => IState;
  /** Calls back on each change under a state path; unset, as the api can leave it, nothing is watched. */
  onStateChange?: (path: string[], callback: () => void) => void;
}

/**
 * Calls back each time the user logs in to Nexus Mods: on the change from logged out to logged in,
 * not on every change to the account while logged in, as a token refresh is.
 */
export const onLoggingIn = (api: IAccountApi, onLogin: () => void) => {
  let loggedIn = isLoggedIn(api.getState());

  api.onStateChange?.(["confidential", "account", "nexus"], () => {
    const nowLoggedIn = isLoggedIn(api.getState());
    if (!loggedIn && nowLoggedIn) {
      onLogin();
    }

    loggedIn = nowLoggedIn;
  });
};

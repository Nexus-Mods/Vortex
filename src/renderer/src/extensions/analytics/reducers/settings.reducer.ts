import { actionsToReducerSpec } from "@/reducers/builder";

import * as actions from "../actions/analytics.action";

/** settings.analytics: whether the user agreed to send analytics */
export interface ISettingsAnalytics {
  // undefined until the user has answered
  enabled?: boolean;
  // what analytics events are sent under; only exists while enabled is true
  installId?: string;
}

declare module "@/types/IState" {
  interface ISettings {
    analytics: ISettingsAnalytics;
  }
}

/**
 * reducer for changes to analytics settings
 */
const settingsReducer = actionsToReducerSpec<ISettingsAnalytics, typeof actions>(
  {
    enabled: undefined, // TODO, set me to false
  },
  actions,
  {
    setAnalytics: (state, payload) => ({ ...state, enabled: payload }),
    setAnalyticsInstallId: (state, payload) => ({ ...state, installId: payload }),
  },
);

export default settingsReducer;

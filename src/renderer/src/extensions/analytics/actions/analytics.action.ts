import * as reduxAct from "redux-act";

import safeCreateAction from "../../../actions/safeCreateAction";

/**
 * changes the 'analytics' toggle, which is either on or off
 */
export const setAnalytics = safeCreateAction(
  "SET_UPDATE_ANALYTICS",
  (analytics: boolean) => analytics,
);

/**
 * Sets the install's analytics id, or clears it when consent is withdrawn so
 * the next consent period starts under a new one.
 */
export const setAnalyticsInstallId = safeCreateAction(
  "SET_ANALYTICS_INSTALL_ID",
  (installId: string | undefined) => installId,
);

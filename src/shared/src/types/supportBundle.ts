/** What the renderer hands main to upload one support bundle. */
export interface ISupportBundleSendInput {
  /** The archive `prepareSupportBundle` wrote. Main refuses anything outside the bundles folder. */
  archivePath: string;
  /** The user's description of what happened. */
  message: string;
  nexusUsername: string;
  nexusUserId: number;
}

export interface ISupportBundleSendResult {
  /**
   * A short code for the user to quote when they contact us, e.g. `VTX-7K3Q-9DMP`. It is in the
   * report's text and tags, so pasting it into Sentry's feedback search finds the report.
   */
  reference: string;
  /** Sentry's own ID for the report. Found in Sentry's feedback search with `id:<eventId>`. */
  eventId: string;
}

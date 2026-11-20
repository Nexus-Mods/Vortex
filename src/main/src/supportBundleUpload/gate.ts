/**
 * Who may upload a support bundle. Proof of concept: development and beta builds only, so a
 * stable build never initialises Sentry and never talks to it.
 */
import { app } from "electron";

/** A DSN only says where to send; it is not a secret. */
export const SENTRY_DSN: string =
  process.env.VORTEX_SENTRY_DSN ??
  "https://0fc3cb1489dc7f5b19397563c51d689c@o4512457986015232.ingest.de.sentry.io/4512464722133072";

/** The environment reports are filed under in Sentry, or undefined for a build that may not upload. */
export function sentryEnvironment(): "development" | "beta" | undefined {
  if (process.env.NODE_ENV === "development") return "development";
  if (app.getVersion().includes("-beta")) return "beta";
  return undefined;
}

export function isSupportBundleUploadEnabled(): boolean {
  return sentryEnvironment() !== undefined && SENTRY_DSN !== "";
}

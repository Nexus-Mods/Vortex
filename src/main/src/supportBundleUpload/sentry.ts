/**
 * Sentry, used for one thing: receiving support bundles. Everything it would otherwise capture
 * (errors, crashes, breadcrumbs, sessions, traces) stays off, and Vortex's own OpenTelemetry
 * setup stays the only tracer provider.
 */
import * as Sentry from "@sentry/electron/main";
import { app } from "electron";

import { isSupportBundleUploadEnabled, sentryEnvironment, SENTRY_DSN } from "./gate";

/** Call once, after the OpenTelemetry provider is registered and before the app is ready. */
export function initSentry(): void {
  if (!isSupportBundleUploadEnabled()) return;

  Sentry.init({
    dsn: SENTRY_DSN,
    release: `vortex@${app.getVersion()}`,
    environment: sentryEnvironment(),
    defaultIntegrations: false,
    enableOpenTelemetrySetup: false,
    // Otherwise the client hooks every later module load in main to instrument libraries.
    enableRuntimeChannelInjection: false,
    dataCollection: { userInfo: false },
    // Only main talks to Sentry, so skip the privileged protocol the SDK registers for renderers.
    ipcMode: Sentry.IPCMode.Classic,
    // The default transport keeps a failed upload on disk and retries it later. The dialog needs
    // a straight answer instead: the bundle was accepted, or it was not.
    transport: Sentry.makeElectronTransport,
  });
}

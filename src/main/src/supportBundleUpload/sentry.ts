/**
 * Sentry, used for one thing: receiving support bundles. Everything it would otherwise capture
 * (errors, crashes, breadcrumbs, sessions, traces) stays off, and Vortex's own OpenTelemetry
 * setup stays the only tracer provider.
 *
 * The SDK is only loaded in builds that may upload, so stable builds never load it.
 */
// Type only: erased at build, so it does not load the SDK.
import type * as SentryMainModule from "@sentry/electron/main";
import { app } from "electron";

import { log } from "../logging";
import { isSupportBundleUploadEnabled, sentryEnvironment, SENTRY_DSN } from "./gate";

type SentryMain = typeof SentryMainModule;

let sentryModule: Promise<SentryMain> | undefined;

/** The SDK, loaded on first use. Only call this once the upload gate is open. */
export function loadSentry(): Promise<SentryMain> {
  sentryModule ??= import("@sentry/electron/main");
  return sentryModule;
}

/**
 * Call once, after the OpenTelemetry provider is registered and before the app is ready. A failure
 * is logged rather than thrown: it only costs the upload, never startup.
 */
export async function initSentry(): Promise<void> {
  if (!isSupportBundleUploadEnabled()) return;

  try {
    const Sentry = await loadSentry();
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
  } catch (err) {
    log("warn", "could not initialise Sentry, support bundle upload will fail", { error: err });
  }
}

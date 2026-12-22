import type { BrowserContext, Locator, Page } from "@playwright/test";

import { CookieConsent } from "../selectors/cookieConsent";

// The consent CMP loads asynchronously after navigation, so wait briefly for an
// accept control to appear rather than checking once (which races the dialog and
// usually misses it). Best-effort: pages without a CMP just wait out the timeout.
const CONSENT_WAIT_MS = 8_000;
const CONSENT_DISMISS_MS = 5_000;

// Browser contexts that have already accepted consent. The choice is stored in the
// context's cookies, so later pages in it don't show the CMP again, and waiting
// CONSENT_WAIT_MS for it on every navigation only burns time.
const acceptedContexts = new WeakSet<BrowserContext>();

function acceptControl(consent: CookieConsent): Locator {
  return consent.quantcastAccept
    .or(consent.cookiebotAllowAll)
    .or(consent.cookiebotAcceptId)
    .or(consent.consentManagerAccept)
    .first();
}

/**
 * Accept the consent prompt if it is on screen right now, without waiting for it.
 * For polling loops that may land on a page where the CMP shows up late.
 */
export async function acceptConsentIfShown(page: Page): Promise<void> {
  const accept = acceptControl(new CookieConsent(page));
  if (await accept.isVisible().catch(() => false)) {
    await accept.click().catch(() => undefined);
    acceptedContexts.add(page.context());
  }
}

// Accept rather than dismiss — some download-flow JS is gated on consent state.
export async function acceptConsent(page: Page): Promise<void> {
  const consent = new CookieConsent(page);
  const accept = acceptControl(consent);

  if (acceptedContexts.has(page.context())) {
    // Already accepted in this context: only handle a prompt that is showing anyway.
    if (await accept.isVisible().catch(() => false)) {
      await accept.click().catch(() => undefined);
      await assertNoConsentDialog(consent, CONSENT_DISMISS_MS);
    } else {
      // A dialog whose accept control we don't recognise must still fail here.
      await assertNoConsentDialog(consent, 0);
    }
    return;
  }

  const appeared = await accept
    .waitFor({ state: "visible", timeout: CONSENT_WAIT_MS })
    .then(() => true)
    .catch(() => false);
  if (appeared) {
    await accept.click().catch(() => undefined);
    await assertNoConsentDialog(consent, CONSENT_DISMISS_MS);
    acceptedContexts.add(page.context());
    return;
  }

  // Quantcast can render inside an iframe.
  for (const frame of page.frames()) {
    const acceptInFrame = frame.locator("button#accept-btn, button:has-text('Allow all')").first();
    if (await acceptInFrame.isVisible().catch(() => false)) {
      await acceptInFrame.click().catch(() => undefined);
      acceptedContexts.add(page.context());
      return;
    }
  }

  await assertNoConsentDialog(consent, 0);
  // No CMP within CONSENT_WAIT_MS: the context already holds a consent choice.
  acceptedContexts.add(page.context());
}

async function assertNoConsentDialog(consent: CookieConsent, timeoutMs: number): Promise<void> {
  const dialog = consent.anyConsentDialog.first();
  const closed =
    timeoutMs > 0
      ? await dialog
          .waitFor({ state: "hidden", timeout: timeoutMs })
          .then(() => true)
          .catch(() => false)
      : !(await dialog.isVisible().catch(() => false));
  if (!closed) {
    throw new Error(
      `A cookie consent dialog is still open on ${consent.page.url()} and no known accept ` +
        "control dismissed it. The CMP may have changed; update selectors/cookieConsent.ts.",
    );
  }
}

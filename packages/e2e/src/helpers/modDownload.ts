import {
  type ElectronApplication,
  expect,
  type Locator,
  type Page,
  type Request,
} from "@playwright/test";

import { test } from "../fixtures/vortex-app";
import { NexusModPage } from "../selectors/nexusModPage";
import { acceptConsent, acceptConsentIfShown } from "./consent";
import { describeScreen } from "./diagnostics";
import { installNxmCapture, readCapturedNxm, waitForNxmUrl } from "./nxmCapture";
import { PollIntervals, Timeouts } from "./timeouts";

export async function downloadModViaModManager(
  nexusPage: Page,
  vortexApp: ElectronApplication,
  modUrl: string,
): Promise<void> {
  const modPage = new NexusModPage(nexusPage);
  let nxmUrl: string | null = null;

  await test.step(`Start a Mod Manager download from ${modUrl}`, async () => {
    // Premium triggers a direct nxm:// navigation, which Chrome can't follow and
    // which never lands in the DOM — but the attempt surfaces as a network
    // request. Listen from before the first click: a premium user's download can
    // fire as soon as the button is pressed.
    const nxmRequest = listenForNxmRequest(nexusPage);

    try {
      await nexusPage.goto(modUrl, { waitUntil: "domcontentloaded", timeout: Timeouts.NETWORK });
      await acceptConsent(nexusPage);

      // Hook window.open / location.assign / nxm link clicks. Registered as an init
      // script as well, so it also covers the page the modal's Download leads to.
      await installNxmCapture(nexusPage);

      await expect(modPage.modManagerDownload).toBeVisible({ timeout: Timeouts.NETWORK });
      await modPage.modManagerDownload.click({ timeout: Timeouts.NETWORK });

      nxmUrl = await waitForNxmUrlFromDownloadFlow(nexusPage, modPage, nxmRequest);
    } finally {
      nxmRequest.stop();
    }
  });

  await test.step("Forward the nxm:// URL to Vortex", async () => {
    // waitForNxmUrl may scrape the URL from the page DOM, where the query
    // separators are HTML-entity-encoded (&amp;). Left encoded, Vortex's
    // download_link request is malformed and the server returns HTTP 403.
    const url = (nxmUrl as string).replace(/&amp;/g, "&");
    await vortexApp.evaluate(({ BrowserWindow }, u) => {
      const target = BrowserWindow.getAllWindows().find((win) =>
        win.webContents.getURL().includes("index.html"),
      );
      if (target === undefined) throw new Error("Vortex main window not found");
      target.webContents.send("external-url", u, undefined, false);
    }, url);
  });
}

interface NxmRequestListener {
  /** The first nxm:// request the page made since listening began, if any. */
  url(): string | null;
  stop(): void;
}

function listenForNxmRequest(page: Page): NxmRequestListener {
  let url: string | null = null;
  const onRequest = (req: Request): void => {
    if (url === null && req.url().startsWith("nxm:")) url = req.url();
  };
  page.on("request", onRequest);
  return {
    url: () => url,
    stop: () => page.off("request", onRequest),
  };
}

/**
 * Note a step the test had to retry, so a recovery that a user might hit too
 * shows in the report instead of passing silently. Never put a URL in it:
 * nxm:// and CDN links carry account details, and the report can be public.
 */
function recordRecovery(description: string): void {
  test.info().annotations.push({ type: "recovery", description });
}

/**
 * Follow the Nexus download flow after the Mod Manager download click, until it
 * hands over an nxm:// URL.
 *
 * What follows the click depends on the mod and the account, so this reacts to
 * whichever step shows up rather than waiting out each possibility in turn:
 * - a mod with file-level requirements opens the "Download mod file" modal,
 *   whose primary Download action fires nxm:// (premium: the modal only says
 *   the download is starting — there's nothing to click);
 * - a free user then lands on a page with a "Slow download" button, whose
 *   countdown ends in nxm://;
 * - premium fires nxm:// straight away.
 *
 * It polls because the flow has no single page state to wait for: it ends in an
 * nxm:// request or a hooked navigation, not a DOM change, and the controls it
 * may need to press differ by mod and account.
 */
async function waitForNxmUrlFromDownloadFlow(
  nexusPage: Page,
  modPage: NexusModPage,
  nxmRequest: NxmRequestListener,
): Promise<string> {
  // A control still showing well after its click (e.g. pressed before the page
  // hydrated) is pressed again, and the test records that it had to.
  const lastClicked = new Map<Locator, number>();
  const clickIfShown = async (
    control: Locator,
    label: string,
    reclickAfterMs: number,
  ): Promise<boolean> => {
    const last = lastClicked.get(control);
    if (last !== undefined && Date.now() - last < reclickAfterMs) return false;
    if (!(await control.isVisible().catch(() => false))) return false;
    if (last !== undefined) {
      recordRecovery(
        `"${label}" was still showing ${reclickAfterMs / 1000} s after its click; pressed it again`,
      );
    }
    lastClicked.set(control, Date.now());
    await control.click({ timeout: Timeouts.MODAL }).catch((e: unknown) => {
      const reason = (e instanceof Error ? e.message : String(e)).split("\n")[0];
      recordRecovery(`Clicking "${label}" failed (${reason}); will retry while it shows`);
    });
    return true;
  };

  const deadline = Date.now() + Timeouts.NETWORK;
  while (nxmRequest.url() === null && Date.now() < deadline) {
    const hooked = await readCapturedNxm(nexusPage);
    if (hooked !== null) return nxmRequest.url() ?? hooked;

    await acceptConsentIfShown(nexusPage);
    if (await clickIfShown(modPage.modalDownloadLink, "Download", PollIntervals.RECLICK_MODAL)) {
      continue;
    }
    if (
      await clickIfShown(
        modPage.slowDownloadButton,
        "Slow download",
        PollIntervals.RECLICK_SLOW_DOWNLOAD,
      )
    ) {
      continue;
    }

    // Ends at once if the nxm:// request fires.
    await nexusPage
      .waitForEvent("request", {
        predicate: (req) => req.url().startsWith("nxm:"),
        timeout: PollIntervals.POLL,
      })
      .catch(() => undefined);
  }

  // DOM scan is the last resort: the slow-download flow can write the nxm:// URL
  // into the page (anchor href / data attribute) instead of navigating to it.
  const url = nxmRequest.url() ?? (await waitForNxmUrl(nexusPage, Timeouts.MODAL));
  if (url === null) {
    throw new Error(
      "The Nexus download flow never produced an nxm:// URL. " +
        `On the Nexus page: ${await describeScreen(nexusPage)}`,
    );
  }
  return url;
}

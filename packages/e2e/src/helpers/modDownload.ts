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
import { installNxmCapture, readCapturedNxm, waitForNxmUrl } from "./nxmCapture";
import { Timeouts } from "./timeouts";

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
    const fromRequest: { url: string | null } = { url: null };
    const onRequest = (req: Request): void => {
      if (fromRequest.url === null && req.url().startsWith("nxm:")) fromRequest.url = req.url();
    };
    nexusPage.on("request", onRequest);

    try {
      await nexusPage.goto(modUrl, { waitUntil: "domcontentloaded", timeout: Timeouts.NETWORK });
      await acceptConsent(nexusPage);

      // Hook window.open / location.assign / nxm link clicks. Registered as an init
      // script as well, so it also covers the page the modal's Download leads to.
      await installNxmCapture(nexusPage);

      await expect(modPage.modManagerDownload).toBeVisible({ timeout: Timeouts.NETWORK });
      await modPage.modManagerDownload.click({ timeout: Timeouts.NETWORK });

      // What follows the click depends on the mod and the account, so react to
      // whichever step shows up rather than waiting out each possibility in turn:
      // - a mod with file-level requirements opens the "Download mod file" modal,
      //   whose primary Download action fires nxm:// (premium: the modal only says
      //   the download is starting — there's nothing to click);
      // - a free user then lands on a page with a "Slow download" button, whose
      //   countdown ends in nxm://;
      // - premium fires nxm:// straight away.
      // A control that is still showing well after its click (e.g. pressed before
      // the page hydrated) is pressed again; the slow-download countdown is ~5s.
      const lastClicked = new Map<Locator, number>();
      const clickIfShown = async (control: Locator, cooldownMs: number): Promise<boolean> => {
        const last = lastClicked.get(control);
        if (last !== undefined && Date.now() - last < cooldownMs) return false;
        if (!(await control.isVisible().catch(() => false))) return false;
        lastClicked.set(control, Date.now());
        await control.click({ timeout: Timeouts.MODAL }).catch(() => undefined);
        return true;
      };

      const deadline = Date.now() + Timeouts.NETWORK;
      while (fromRequest.url === null && Date.now() < deadline) {
        const hooked = await readCapturedNxm(nexusPage);
        if (hooked !== null) {
          nxmUrl = hooked;
          break;
        }

        await acceptConsentIfShown(nexusPage);
        if (await clickIfShown(modPage.modalDownloadLink, 10_000)) continue;
        if (await clickIfShown(modPage.slowDownloadButton, 20_000)) continue;

        await nexusPage.waitForTimeout(250);
      }

      // DOM scan is the last resort: the slow-download flow can write the nxm:// URL
      // into the page (anchor href / data attribute) instead of navigating to it.
      nxmUrl = fromRequest.url ?? nxmUrl ?? (await waitForNxmUrl(nexusPage, Timeouts.MODAL));
      expect(nxmUrl).not.toBeNull();
    } finally {
      nexusPage.off("request", onRequest);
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

import type { BrowserContext, Page } from "@playwright/test";

// Chrome has no nxm:// protocol handler in the test browser, so navigation
// silently fails and Playwright's framenavigated/popup events don't fire.
// Hook the JS entry points instead. Captured URL lands on globalThis.__capturedNxm.
export async function installNxmCapture(page: Page): Promise<void> {
  // Also register it for every later document in the context, so a navigation
  // (e.g. the download modal leading to the file's page) can't drop the hooks
  // before they're re-installed.
  const context = page.context();
  if (!initScriptContexts.has(context)) {
    initScriptContexts.add(context);
    await context.addInitScript(nxmCaptureHooks).catch(() => undefined);
  }
  await page.evaluate(nxmCaptureHooks).catch(() => undefined);
}

/** The nxm:// URL caught by the installNxmCapture hooks so far, if any. */
export async function readCapturedNxm(page: Page): Promise<string | null> {
  const captured = await page
    .evaluate(() => (globalThis as { __capturedNxm?: string }).__capturedNxm ?? null)
    .catch(() => null);
  return typeof captured === "string" && captured.startsWith("nxm:") ? captured : null;
}

const initScriptContexts = new WeakSet<BrowserContext>();

// Runs in the page (via evaluate or as an init script). Idempotent: hooking twice
// only wraps the previous hook, which passes non-nxm URLs through.
function nxmCaptureHooks(): void {
  const w = globalThis as unknown as {
    __capturedNxm?: string;
    open: (url?: string | URL, ...rest: unknown[]) => unknown;
    addEventListener: (type: string, fn: (e: unknown) => void, capture?: boolean) => void;
    location: {
      assign?: (url: string) => void;
      replace?: (url: string) => void;
    };
  };
  const originalOpen = w.open.bind(w);
  w.open = (url?: string | URL, ...rest: unknown[]) => {
    const s = typeof url === "string" ? url : (url?.toString() ?? "");
    if (s.startsWith("nxm:")) {
      w.__capturedNxm = s;
      return null;
    }
    return originalOpen(url, ...rest);
  };
  const origAssign = w.location.assign?.bind(w.location);
  if (origAssign !== undefined) {
    w.location.assign = (url: string) => {
      if (url.startsWith("nxm:")) {
        w.__capturedNxm = url;
        return;
      }
      origAssign(url);
    };
  }
  const origReplace = w.location.replace?.bind(w.location);
  if (origReplace !== undefined) {
    w.location.replace = (url: string) => {
      if (url.startsWith("nxm:")) {
        w.__capturedNxm = url;
        return;
      }
      origReplace(url);
    };
  }
  w.addEventListener(
    "click",
    (e: unknown) => {
      const target = (e as { target: { closest?: (s: string) => unknown } }).target;
      const link = target.closest?.("a") as { href?: string } | undefined;
      if (link?.href?.startsWith("nxm:") === true) {
        w.__capturedNxm = link.href;
      }
    },
    true,
  );
}

// DOM scan is the fallback — the slow-download flow writes the nxm:// URL into
// the rendered DOM (anchor href / data attribute) when the countdown completes.
export async function waitForNxmUrl(page: Page, timeoutMs: number): Promise<string | null> {
  try {
    const handle = await page.waitForFunction(
      () => {
        const hooked = (globalThis as { __capturedNxm?: string }).__capturedNxm;
        if (typeof hooked === "string" && hooked.startsWith("nxm:")) return hooked;
        // e2e has no DOM lib; this callback runs in the page, where document exists.
        const { document } = globalThis as unknown as {
          document: { documentElement: { outerHTML: string } };
        };
        const m = document.documentElement.outerHTML.match(/nxm:\/\/[^"'\s<>]+/i);
        return m?.[0] ?? null;
      },
      { timeout: timeoutMs },
    );
    return await handle.jsonValue();
  } catch {
    return null;
  }
}

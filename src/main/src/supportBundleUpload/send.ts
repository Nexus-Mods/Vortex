import { randomInt } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";

import { VortexError } from "@vortex/shared";
import type { ISupportBundleSendInput, ISupportBundleSendResult } from "@vortex/shared/ipc";

import { log } from "../logging";
import { SENTRY_DSN } from "./gate";
import { maskProfanity } from "./profanity";
import { loadSentry } from "./sentry";

const SEND_TIMEOUT_MS = 120_000;

/** No 0, O, 1, I or L: the code gets read out and retyped. */
const REFERENCE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";

/**
 * Sentry only hands back a 32 character event ID, and its own short issue number is assigned
 * after the upload returns, so the user gets a short code of ours instead.
 */
function createReference(): string {
  const group = (): string =>
    Array.from({ length: 4 }, () => REFERENCE_ALPHABET[randomInt(REFERENCE_ALPHABET.length)]).join(
      "",
    );
  return `VTX-${group()}-${group()}`;
}

/**
 * Uploads one bundle as Sentry user feedback, with the zip attached, and resolves with the
 * report's reference once Sentry has accepted it.
 */
export async function sendSupportBundle(
  input: ISupportBundleSendInput,
): Promise<ISupportBundleSendResult> {
  const Sentry = await loadSentry();
  const client = Sentry.getClient();
  if (client === undefined) {
    throw new VortexError("Sentry is not initialised", {
      kind: "setup-error",
      component: "sentry",
    });
  }

  // Without the DSN's key, which is not needed to say where an upload went.
  const url = new URL(SENTRY_DSN).origin;

  const data = await readFile(input.archivePath);

  const reference = createReference();
  const description = maskProfanity(input.message);

  // The reference goes in the text as well as a tag: feedback search matches message text, so
  // support can paste the bare code into the search box.
  const eventId = Sentry.captureFeedback(
    {
      message: `${description.text}

Reference: ${reference}`,
      name: input.nexusUsername,
    },
    {
      attachments: [
        {
          filename: path.basename(input.archivePath),
          data,
          contentType: "application/zip",
        },
      ],
      captureContext: {
        // Sentry looks up the sender's location from the connecting IP whenever the event carries
        // no IP of its own, even with IP collection and storage off. A reserved address has no
        // location, so nothing is recorded.
        user: {
          id: String(input.nexusUserId),
          username: input.nexusUsername,
          ip_address: "0.0.0.0",
        },
        // Tells support the description is not quite what the user wrote.
        tags: { support_ref: reference, profanity_masked: String(description.masked) },
      },
    },
  );

  // The SDK does not throw a failed upload back to the caller, so wait for Sentry's answer to
  // this one event before telling the user it was sent. The event is processed and sent
  // asynchronously, so a listener registered here cannot miss it.
  const accepted = new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      unsubscribe();
      reject(
        new VortexError("Timed out sending the support bundle", { kind: "http:timeout", url }),
      );
    }, SEND_TIMEOUT_MS);

    const unsubscribe = client.on("afterSendEvent", (event, response) => {
      if (event.event_id !== eventId) return;
      clearTimeout(timer);
      unsubscribe();

      const status = response?.statusCode;
      if (status !== undefined && status >= 200 && status < 300) {
        resolve();
      } else if (status === undefined) {
        reject(
          new VortexError("Sentry did not answer the support bundle upload", {
            kind: "http:generic",
            url,
          }),
        );
      } else if (status === 413) {
        reject(
          new VortexError("The support bundle is too large for Sentry", {
            kind: "http:bad-status",
            url,
            statusCode: status,
          }),
        );
      } else {
        reject(
          new VortexError(`Sentry did not accept the support bundle (${status})`, {
            kind: "http:bad-status",
            url,
            statusCode: status,
          }),
        );
      }
    });
  });

  try {
    await accepted;
  } catch (err) {
    log("warn", "support bundle upload failed", {
      reference,
      eventId,
      bytes: data.byteLength,
      error: err,
    });
    throw err;
  }

  log("info", "support bundle uploaded", { reference, eventId, bytes: data.byteLength });
  return { reference, eventId };
}

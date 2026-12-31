import { VortexError } from "@vortex/shared";
import { HTTPError, RequestError, TimeoutError } from "got";
import { describe, it, expect } from "vitest";

import { toUploadError } from "./errors";

describe("toUploadError", () => {
  it("classifies an unrecognised failure as unknown", () => {
    const err = toUploadError("https://s3.example.com/upload", new Error("something odd"));

    expect(err).toBeInstanceOf(VortexError);
    expect(err.data.kind).toBe("unknown");
  });

  it("keeps the signature out of the error's url", () => {
    const err = toUploadError(
      "https://s3.example.com/bucket/key?X-Amz-Signature=secret&X-Amz-Expires=900",
      new Error("something odd"),
    );

    expect(JSON.stringify(err.data)).not.toContain("secret");
  });

  describe("with a presigned URL", () => {
    const SIGNATURE = "c2lnbmF0dXJlLXZhbHVl";
    const CREDENTIAL = "AKIAEXAMPLE%2F20261222%2Fauto%2Fs3%2Faws4_request";
    const url = `https://s3.example.com/bucket/key?X-Amz-Credential=${CREDENTIAL}&X-Amz-Signature=${SIGNATURE}&X-Amz-Expires=900`;

    /**
     * got's `HTTPError`, whose message names the request's method and URL. got attaches
     * `response` only when handed its own `Request`, so the stub sets it the way got does.
     */
    const httpError = (statusCode: number, statusMessage: string, body = ""): HTTPError => {
      const response = {
        statusCode,
        statusMessage,
        body,
        request: { options: { method: "PUT", url: new URL(url) } },
      };
      const err = new HTTPError(response as never);
      Object.defineProperty(err, "response", { value: response });
      return err;
    };

    const failures: Array<[string, () => Error]> = [
      [
        "a rejected signature",
        () =>
          httpError(
            403,
            "Forbidden",
            "<Error><Code>SignatureDoesNotMatch</Code><Message>The request signature we calculated does not match</Message></Error>",
          ),
      ],
      [
        "a timeout",
        () =>
          new TimeoutError(
            Object.assign(new Error("Timeout awaiting 'request' for 30000ms"), {
              code: "ETIMEDOUT",
              event: "request",
            }) as never,
            {} as never,
            {} as never,
          ),
      ],
      [
        "a reset connection",
        () =>
          new RequestError(
            "read ECONNRESET",
            Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" }),
            {} as never,
          ),
      ],
    ];

    it.each(failures)("keeps the signature and credential out of %s", (_name, makeFailure) => {
      const err = toUploadError(url, makeFailure());

      const cause = err.cause instanceof Error ? err.cause : undefined;
      for (const secret of [SIGNATURE, CREDENTIAL]) {
        expect(JSON.stringify(err.data)).not.toContain(secret);
        expect(err.message).not.toContain(secret);
        expect(cause?.message ?? "").not.toContain(secret);
        expect(cause?.stack ?? "").not.toContain(secret);
      }
    });

    it("keeps got's error as the cause, so a retry can still read its status", () => {
      const failure = httpError(503, "Service Unavailable");
      expect(failure.message).toContain(SIGNATURE);

      const err = toUploadError(url, failure);

      expect(err.cause).toBe(failure);
      expect(failure.response.statusCode).toBe(503);
      expect(failure.message).not.toContain(SIGNATURE);
    });
  });
});

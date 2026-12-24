import { HTTPError, ReadError, RequestError, TimeoutError } from "got";
import { assert, describe, expect, it } from "vitest";

import { toNetworkError } from "./errors";

const url = new URL("https://cdn.nexusmods.com/files/mod.7z");

/** got attaches the request lazily; the classifier only reads the error itself. */
const noRequest = {} as never;

describe("toNetworkError", () => {
  it("keeps the POSIX classification of a reset connection", () => {
    const cause = Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" });
    const result = toNetworkError(url, new RequestError(cause.message, cause, noRequest));

    assert(result.data.kind === "http:generic");
    expect(result.data.originalCode).toBe("ECONNRESET");
    expect(result.message).toBe("Network request failed");
  });

  it("classifies a response stream that ended early as a network failure", () => {
    const cause = Object.assign(new Error("Content-Length mismatch: expected 10, received 5"), {
      code: "ERR_HTTP_CONTENT_LENGTH_MISMATCH",
    });
    const result = toNetworkError(url, new ReadError(cause, noRequest));

    assert(result.data.kind === "http:generic");
    expect(result.data.url).toBe(url.toString());
    expect(result.data.originalCode).toBe("ERR_HTTP_CONTENT_LENGTH_MISMATCH");
    expect(result.isTransient).toBe(false);
    expect(result.cause).toBeInstanceOf(ReadError);
  });

  describe("with a signed CDN link", () => {
    const MD5 = "Zm9vYmFyc2lnbmF0dXJl";
    const USER_ID = "424242";
    const EXPIRES = "1798122172";
    const signed = new URL(
      `https://files.nexus-cdn.com/2400/160380/SMAPI.zip?md5=${MD5}&expires=${EXPIRES}&user_id=${USER_ID}`,
    );
    const redacted = `https://files.nexus-cdn.com/2400/160380/SMAPI.zip?md5=<redacted>&expires=${EXPIRES}&user_id=<redacted>`;

    /**
     * got's `HTTPError`, whose message names the request's method and URL. got attaches
     * `response` only when handed its own `Request`, so the stub sets it the way got does.
     */
    const httpError = (statusCode: number, statusMessage: string): HTTPError => {
      const response = {
        statusCode,
        statusMessage,
        request: { options: { method: "GET", url: signed } },
      };
      const err = new HTTPError(response as never);
      Object.defineProperty(err, "response", { value: response });
      return err;
    };

    /** got's errors, built the way got builds them, with stub requests and responses. */
    const failures: Array<[string, () => Error]> = [
      [
        "a timeout",
        () =>
          new TimeoutError(
            Object.assign(new Error("Timeout awaiting 'socket' for 15000ms"), {
              code: "ETIMEDOUT",
              event: "socket",
            }) as never,
            {} as never,
            noRequest,
          ),
      ],
      ["a bad status", () => httpError(403, "Forbidden")],
      ["a failed precondition", () => httpError(412, "Precondition Failed")],
      [
        "a reset connection",
        () =>
          new RequestError(
            "read ECONNRESET",
            Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" }),
            noRequest,
          ),
      ],
      [
        "a response stream that ended early",
        () =>
          new ReadError(
            Object.assign(new Error("Content-Length mismatch"), {
              code: "ERR_HTTP_CONTENT_LENGTH_MISMATCH",
            }),
            noRequest,
          ),
      ],
      [
        "a refused connection",
        () =>
          Object.assign(new Error("connect ECONNREFUSED"), {
            code: "ECONNREFUSED",
            errno: -4078,
            syscall: "connect",
          }),
      ],
    ];

    it.each(failures)("keeps the signature and user id out of %s", (_name, makeFailure) => {
      const result = toNetworkError(signed, makeFailure());

      assert("url" in result.data);
      expect(result.data.url).toBe(redacted);
      const cause = result.cause instanceof Error ? result.cause : undefined;
      for (const secret of [MD5, USER_ID]) {
        expect(JSON.stringify(result.data)).not.toContain(secret);
        expect(result.message).not.toContain(secret);
        expect(cause?.message ?? "").not.toContain(secret);
        expect(cause?.stack ?? "").not.toContain(secret);
      }
    });

    it("keeps got's error as the cause, so a retry can still read its status", () => {
      const failure = httpError(503, "Service Unavailable");
      expect(failure.message).toContain(MD5);

      const result = toNetworkError(signed, failure);

      expect(result.cause).toBe(failure);
      expect(failure.response.statusCode).toBe(503);
      expect(failure.message).toContain(redacted);
    });
  });
});

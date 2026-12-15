import { VortexError } from "@vortex/shared";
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
});

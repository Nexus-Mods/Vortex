import { describe, expect, it } from "vitest";

import { formatRequestArgs, REDACTED_ARG } from "./requestLogArgs";

const KEY = "aBcD1234-download-key";
const EXPIRES = 1766400000;

describe("formatRequestArgs", () => {
  it("redacts a free user's download key and expiry", () => {
    const line = formatRequestArgs("getDownloadURLs", [1315, 13176, KEY, EXPIRES, "site", "nxm"]);

    expect(line).toBe(`1315, 13176, ${REDACTED_ARG}, ${REDACTED_ARG}, site, nxm`);
    expect(line).not.toContain(KEY);
    expect(line).not.toContain(String(EXPIRES));
  });

  it("logs a Premium download, which has no key, as before", () => {
    expect(
      formatRequestArgs("getDownloadURLs", [1315, 13176, undefined, undefined, "site", undefined]),
    ).toBe("1315, 13176, , , site, ");
    expect(formatRequestArgs("getDownloadURLs", [1315, 13176, "", null, "site"])).toBe(
      "1315, 13176, , , site",
    );
  });

  it("leaves out every argument of setKey", () => {
    expect(formatRequestArgs("setKey", ["my-api-key"])).toBe("");
  });

  it("redacts the key passed to validateKey", () => {
    expect(formatRequestArgs("validateKey", ["my-api-key"])).toBe(REDACTED_ARG);
    expect(formatRequestArgs("validateKey", [])).toBe("");
  });

  it("logs other methods' arguments unchanged", () => {
    expect(formatRequestArgs("getModInfo", [1315, "skyrimspecialedition"])).toBe(
      "1315, skyrimspecialedition",
    );
  });

  it("handles a call without arguments", () => {
    expect(formatRequestArgs("getDownloadURLs", undefined)).toBe("");
  });
});

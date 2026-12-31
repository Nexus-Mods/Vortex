import { describe, expect, it } from "vitest";

import type { IMainPage } from "@/types/IMainPage";

import { resolvePage } from "./resolvePage.util";

/** Pages with only the ids `resolvePage` reads. */
const pagesWith = (ids: string[]) => ids.map((id) => ({ id }) as IMainPage);

describe("resolvePage", () => {
  it.each([
    ["a page the context has", ["Browse", "Mods"], "Mods", "Mods"],
    ["a page the context hasn't got", ["Browse", "Mods"], "Plugins", undefined],
    ["nothing remembered", ["Browse", "Mods"], undefined, undefined],
    [
      "file-based load order where the context has the generic one",
      ["Browse", "generic-loadorder"],
      "file-based-loadorder",
      "generic-loadorder",
    ],
    [
      "generic load order where the context has the file-based one",
      ["Browse", "file-based-loadorder"],
      "generic-loadorder",
      "file-based-loadorder",
    ],
    ["load order where the context has none", ["Browse", "Mods"], "generic-loadorder", undefined],
  ])("%s", (_, pageIds, pageId, expected) => {
    expect(resolvePage({ pages: pagesWith(pageIds), pageId })).toBe(expected);
  });
});

import { describe, expect, it } from "vitest";

import { makeDeclaredFile } from "../../../test-utils/builders";
import { isPluginListOutsideChange } from "./pluginListEntries";

const rendered = makeDeclaredFile();

/** The rendered plugins.txt as the disk holds it after `text` was written there. */
const onDisk = (text: string) => makeDeclaredFile({ content: Buffer.from(text, "latin1") }).content;

describe("isPluginListOutsideChange", () => {
  it("sees other entries", () => {
    expect(
      isPluginListOutsideChange(
        rendered.destinationPath,
        onDisk("# edited by hand\r\n*Edited.esp\r\n"),
        rendered.content,
      ),
    ).toBe(true);
  });

  it("ignores a header the game stamps", () => {
    expect(
      isPluginListOutsideChange(
        rendered.destinationPath,
        onDisk("# This file is used by the game\r\n*SkyUI_SE.esp\r\n"),
        rendered.content,
      ),
    ).toBe(false);
  });
});

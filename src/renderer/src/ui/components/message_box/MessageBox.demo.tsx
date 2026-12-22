/**
 * MessageBox Demo Component
 * Demonstrates the box on its own, wrapping, and behind the show/hide toggle.
 */

import React from "react";

import { MessageBox } from "@/ui/components/message_box/MessageBox";
import { Typography } from "@/ui/components/typography/Typography";

const DETAILS =
  "Error: ENOENT: no such file or directory, open 'D:\\Games\\Vortex Mods\\stardewvalley\\mod.json'\n" +
  "    at readFile (fs.js:327:11)\n" +
  "    at installMod (installer.js:88:5)";

const LOG = Array.from(
  { length: 40 },
  (_, line) => `[12:00:${String(line).padStart(2, "0")} INFO  SMAPI] Loaded mod ${line + 1}`,
).join("\n");

export const MessageBoxDemo = () => (
  <div className="space-y-8">
    <div className="rounded-sm bg-surface-mid p-4">
      <Typography as="h2" typographyType="heading-sm">
        Message box
      </Typography>

      <Typography appearance="subdued">
        A read-only box for details such as an error message or a path. The text can be selected and
        copied, and the box scrolls once it grows past its maximum height.
      </Typography>
    </div>

    <div className="max-w-md">
      <MessageBox
        copyLabel="Copy message"
        hideLabel="Hide Details"
        isCollapsible={false}
        message={DETAILS}
        shouldFill={false}
        shouldWrap={false}
        showLabel="Show Details"
      />
    </div>

    <div className="rounded-sm bg-surface-mid p-4">
      <Typography as="h3" typographyType="heading-sm">
        Wrapping, behind a toggle
      </Typography>

      <Typography appearance="subdued">
        Wrapping stops long lines scrolling sideways. A collapsible box starts closed, so the
        details stay out of the way until someone asks for them.
      </Typography>
    </div>

    <div className="max-w-md">
      <MessageBox
        copyLabel="Copy message"
        hideLabel="Hide Details"
        isCollapsible
        message={DETAILS}
        shouldFill={false}
        shouldWrap
        showLabel="Show Details"
      />
    </div>

    <div className="rounded-sm bg-surface-mid p-4">
      <Typography as="h3" typographyType="heading-sm">
        Filling its parent
      </Typography>

      <Typography appearance="subdued">
        A filling box, such as for a log, has no maximum height of its own. It takes the room its
        flex parent leaves it and scrolls within it.
      </Typography>
    </div>

    <div className="flex h-64 max-w-md flex-col">
      <MessageBox
        copyLabel="Copy message"
        hideLabel="Hide Details"
        isCollapsible={false}
        message={LOG}
        shouldFill
        shouldWrap
        showLabel="Show Details"
      />
    </div>
  </div>
);

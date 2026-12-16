import * as path from "node:path";

import { rolldown } from "rolldown";

import { createConfig, mainOutputDirectory } from "../../rolldown.base.mjs";

export async function buildPortable(write) {
  // Keep startup in a separate bundle so even hoisted imports see the portable paths.
  const entry = createConfig(
    path.resolve(import.meta.dirname, "src", "portable.ts"),
    path.join(mainOutputDirectory, "main.cjs"),
    "cjs",
    [],
    (id) => !id.startsWith(".") && !path.isAbsolute(id),
  );
  entry.output.footer = 'require("./application.cjs");';
  const bootstrap = await rolldown(entry);
  try {
    return await (write ? bootstrap.write(entry.output) : bootstrap.generate(entry.output));
  } finally {
    await bootstrap.close();
  }
}

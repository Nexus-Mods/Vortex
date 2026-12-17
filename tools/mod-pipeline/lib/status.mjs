import { existsSync } from "node:fs";
import * as path from "node:path";

import { MARKER } from "./context.mjs";
import { keptJournals } from "./journal.mjs";
import { vortexAnswers } from "./vortex.mjs";

/** Where the setup goes, whether it and its Vortex are there, and how many journals are kept. */
export const setupStatus = async (context) => ({
  root: context.root,
  port: context.port,
  isSetUp: existsSync(path.join(context.root, MARKER)),
  vortexAnswers: await vortexAnswers(context.port),
  journalCount: (await keptJournals(context)).length,
});

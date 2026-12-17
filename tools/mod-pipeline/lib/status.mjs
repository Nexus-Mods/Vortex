import { isSetUp } from "./context.mjs";
import { keptJournals } from "./journal.mjs";
import { vortexAnswers } from "./vortex.mjs";

/** Where the setup goes, whether it and its Vortex are there, and how many journals are kept. */
export const setupStatus = async (context) => ({
  root: context.root,
  port: context.port,
  isSetUp: isSetUp(context.root),
  vortexAnswers: await vortexAnswers(context.port),
  journalCount: (await keptJournals(context)).length,
});

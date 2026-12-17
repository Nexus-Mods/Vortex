import { checkAudit } from "../lib/audit.mjs";
import { endProof } from "../lib/checks.mjs";
import { isSetUp } from "../lib/context.mjs";

/** Audits the setup's disk; fails with the findings when there are any. */
export async function audit(context) {
  if (!isSetUp(context.root)) {
    throw new Error(`there is no setup at ${context.root}; run setup first`);
  }
  await checkAudit(context, { isVortexRunning: false });
  await endProof("audit passed");
}

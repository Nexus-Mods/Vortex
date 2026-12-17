/** A proof's checks: printed, added to its report, and sent to a front end. */

import { tellFrontEnd } from "./frontEnd.mjs";
import { addToReport, fenced, hasReport } from "./report.mjs";

const CheckState = { Running: "running", Passed: "passed", Failed: "failed" };

/** How many of a check's problems are printed; its report and the front end get them all. */
const PRINTED_PROBLEMS = 40;

const tellCheck = (name, state, problems = []) =>
  tellFrontEnd({ type: "check", name, state, problems });

/** Prints a check's outcome, adds it to the report and tells the front end. */
async function reportCheck(name, problems) {
  const passed = problems.length === 0;
  const mark = passed ? "✓" : "✗";
  console.log(`${mark} ${name}`);
  for (const problem of problems.slice(0, PRINTED_PROBLEMS)) {
    console.log(`    ${problem}`);
  }
  if (problems.length > PRINTED_PROBLEMS) {
    console.log(
      `    and ${problems.length - PRINTED_PROBLEMS} more` + (hasReport() ? " in the report" : ""),
    );
  }
  await addToReport(`## ${mark} ${name}` + (passed ? "" : `\n\n${fenced(problems)}`));
  await tellCheck(name, passed ? CheckState.Passed : CheckState.Failed, problems);
}

let failedChecks = 0;

/** Runs one check of a proof; problems `run` returns fail it, an error it throws ends the proof. */
export async function check(name, run) {
  await tellCheck(name, CheckState.Running);
  let problems;
  try {
    problems = (await run()) ?? [];
  } catch (err) {
    await reportCheck(name, [err instanceof Error ? err.message : String(err)]);
    throw err;
  }
  if (problems.length > 0) {
    failedChecks += 1;
  }
  await reportCheck(name, problems);
}

/** Ends a proof: prints what it proved, or fails when a check did. */
export async function endProof(proven) {
  if (failedChecks > 0) {
    throw new Error(`${failedChecks} ${failedChecks === 1 ? "check" : "checks"} failed`);
  }
  console.log(proven);
  await addToReport(proven);
}

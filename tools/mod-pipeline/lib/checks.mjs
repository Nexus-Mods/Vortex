/** A proof's checks: printed, and sent to a front end that started the tool with a process channel. */

const CheckState = { Running: "running", Passed: "passed", Failed: "failed" };

/** Sends a check's state to a front end that started this script with a process channel. */
const tellFrontEnd = (name, state, problems = []) =>
  new Promise((resolve) => {
    if (process.send === undefined) {
      resolve();
    } else {
      process.send({ type: "check", name, state, problems }, () => resolve());
    }
  });

let failedChecks = 0;

/** Runs one check of a proof; problems `run` returns fail it, an error it throws ends the proof. */
export async function check(name, run) {
  await tellFrontEnd(name, CheckState.Running);
  let problems;
  try {
    problems = (await run()) ?? [];
  } catch (err) {
    console.log(`✗ ${name}`);
    await tellFrontEnd(name, CheckState.Failed, [err instanceof Error ? err.message : String(err)]);
    throw err;
  }
  if (problems.length > 0) {
    failedChecks += 1;
  }
  console.log(`${problems.length === 0 ? "✓" : "✗"} ${name}`);
  for (const problem of problems) {
    console.log(`    ${problem}`);
  }
  await tellFrontEnd(name, problems.length === 0 ? CheckState.Passed : CheckState.Failed, problems);
}

/** Ends a proof: prints what it proved, or fails when a check did. */
export function endProof(proven) {
  if (failedChecks > 0) {
    throw new Error(`${failedChecks} ${failedChecks === 1 ? "check" : "checks"} failed`);
  }
  console.log(proven);
}

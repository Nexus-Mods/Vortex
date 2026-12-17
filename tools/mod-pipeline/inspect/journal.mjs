import { describeJournal, keptJournals } from "../lib/journal.mjs";

/** Prints the latest journal, one line per operation. */
export async function journal(context) {
  const journalFiles = await keptJournals(context);
  const latest = journalFiles.at(-1);
  if (latest === undefined) {
    throw new Error("no Apply run of this setup has a journal yet; run rollback or manifests");
  }
  const { runId, outcome, operations, removedFolders } = await describeJournal(context, latest);
  console.log(`journal ${journalFiles.length} of ${journalFiles.length}: ${latest}`);
  console.log(`run ${runId}, ${operations.length} operations, ${outcome}`);
  for (const { index, kind, destination, state, notes } of operations) {
    console.log(
      `${String(index).padStart(3)}  ${kind.padEnd(7)} ${state.padEnd(8)} ${destination}` +
        (notes.length > 0 ? `  (${notes.join("; ")})` : ""),
    );
  }
  for (const folder of removedFolders) {
    console.log(`     removed the emptied folder ${folder}`);
  }
}

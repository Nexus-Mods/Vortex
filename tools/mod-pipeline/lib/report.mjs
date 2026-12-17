/**
 * A proof run's markdown report, written as the run goes to
 * <root>/work/reports/<start time>_<command>.md: each check with its problems, the snapshots the
 * proof keeps, and how the run ended.
 */

import { appendFile, mkdir, writeFile } from "node:fs/promises";
import * as path from "node:path";

import { fileNameStampOf, isSetUp, repoRoot } from "./context.mjs";
import { tellFrontEnd } from "./frontEnd.mjs";

/** The command line that runs this script with `args` again, from the repository's root. */
const repeatCommandOf = (args) =>
  ["node", path.relative(repoRoot, process.argv[1]).split(path.sep).join("/"), ...args]
    .map((arg) => (/[\s"]/.test(arg) ? JSON.stringify(arg) : arg))
    .join(" ");

/** The report of this run, once started. */
let current;

/**
 * Starts the report of a run of `commandName` with `args`. A root without this tool's setup gets
 * no report, so the tool writes nothing into a folder it didn't make.
 */
export async function startReport({ root }, commandName, args) {
  if (!isSetUp(root)) {
    return;
  }
  const reportsFolder = path.join(root, "work", "reports");
  await mkdir(reportsFolder, { recursive: true });
  const startedAt = new Date();
  const file = path.join(reportsFolder, `${fileNameStampOf(startedAt)}_${commandName}.md`);
  const repeatCommand = repeatCommandOf(args);
  await writeFile(
    file,
    `# ${commandName}\n\nStarted ${startedAt.toISOString()}: \`${repeatCommand}\`\n`,
  );
  current = { file, repeatCommand };
}

/** Adds a section of markdown to the report, if the run has one. */
export async function addToReport(markdown) {
  if (current !== undefined) {
    await appendFile(current.file, `\n${markdown}\n`);
  }
}

/** Lines as a fenced block; diff lines get their colours. */
export const fenced = (lines) => {
  const language = lines.every((line) => /^[-+] /.test(line)) ? "diff" : "text";
  return ["```" + language, ...lines, "```"].join("\n");
};

/** Adds lines to the report folded under `title`, such as a snapshot a proof compares against. */
export const addFoldedToReport = (title, lines) =>
  addToReport(
    `<details><summary>${title}: ${lines.length} lines</summary>\n\n${fenced(lines)}\n\n</details>`,
  );

/**
 * Ends the report with how the run ended, prints where it is and, when the run failed, the command
 * that repeats it; a front end gets both as a result message.
 */
export async function endReport(failure) {
  if (current === undefined) {
    return;
  }
  const { file, repeatCommand } = current;
  await addToReport(failure === undefined ? "## Passed" : `## Failed\n\n${fenced([failure])}`);
  console.log(`report: ${file}`);
  if (failure !== undefined) {
    console.log(`repeat with: ${repeatCommand}`);
  }
  await tellFrontEnd({
    type: "result",
    reportPath: file,
    repeatCommand: failure === undefined ? undefined : repeatCommand,
  });
}

/** Whether this run writes a report. */
export const hasReport = () => current !== undefined;

/** The path of a file kept beside the report, ending in `extension`; undefined without a report. */
export const besideReport = (extension) => current?.file.replace(/\.md$/, extension);

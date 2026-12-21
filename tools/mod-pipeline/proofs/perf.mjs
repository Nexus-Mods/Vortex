import { readFile, writeFile } from "node:fs/promises";

import { applyProfile, connectToApplyHandle, expectApplied } from "../lib/apply.mjs";
import { check, endProof } from "../lib/checks.mjs";
import { tellFrontEnd } from "../lib/frontEnd.mjs";
import {
  rendererMetrics,
  slowerThanBaseline,
  stageFigures,
  startProcessSampler,
} from "../lib/perf.mjs";
import { takePlannerMeasures } from "../lib/renderer.mjs";
import { addToReport, besideReport } from "../lib/report.mjs";
import { PROFILE_EDGE_CASES, PROFILE_OTHER } from "../scenarios/skyrimse-edge-cases.mjs";

const FIGURES_VERSION = 2;

/** A round trip: away from the deployed profile and back. */
const ROUND_TRIP = [PROFILE_OTHER, PROFILE_EDGE_CASES];

/** Milliseconds per label of one run: each planner stage it marked, and the whole run. */
function msByLabelOf(profileId, measures, totalMs) {
  const msByLabel = { [`to ${profileId}: total`]: totalMs };
  // a stage that runs more than once in a run, such as compare, counts in full
  for (const { name, duration } of measures) {
    const label = `to ${profileId}: ${name}`;
    msByLabel[label] = (msByLabel[label] ?? 0) + duration;
  }
  return msByLabel;
}

const megabytes = (bytes) => Math.round(bytes / 1024 / 1024);

/** The figures as markdown tables. */
function tablesOf({ stages, processes, renderer }) {
  return [
    "| stage | runs | median ms | min ms | max ms |",
    "| --- | ---: | ---: | ---: | ---: |",
    ...Object.entries(stages).map(
      ([label, { samples, medianMs, minMs, maxMs }]) =>
        `| ${label} | ${samples} | ${medianMs} | ${minMs} | ${maxMs} |`,
    ),
    "",
    "| process | peak working set MB | CPU s |",
    "| --- | ---: | ---: |",
    ...Object.entries(processes).map(
      ([type, { peakWorkingSetBytes, cpuMs }]) =>
        `| ${type} | ${megabytes(peakWorkingSetBytes)} | ${(cpuMs / 1000).toFixed(1)} |`,
    ),
    "",
    `Renderer: peak JS heap ${megabytes(renderer.peakHeapBytes)} MB, script ` +
      `${renderer.scriptSeconds.toFixed(1)} s, tasks ${renderer.taskSeconds.toFixed(1)} s.`,
  ].join("\n");
}

/**
 * Measures deployments through Apply: after one round trip to warm up, runs `--runs` round trips
 * from "Edge cases" to "Other" and back through Apply, and takes each planner stage's time from the
 * renderer's performance timeline, the renderer's heap and script time, and the CPU time and peak
 * working set of each kind of Vortex process. The figures go beside the report as JSON; with
 * `--baseline`, a stage that got slower than the baseline beyond `--margin` percent and its noise
 * fails.
 */
export async function perf(context) {
  const roundTrips = Number(context.option("runs", "5"));
  const marginPercent = Number(context.option("margin", "20"));
  const baselineFile = context.option("baseline");
  const baseline =
    baselineFile === undefined ? undefined : JSON.parse(await readFile(baselineFile, "utf8"));
  if (!(roundTrips > 0)) {
    throw new Error("--runs is a number of round trips, at least 1");
  }

  const session = await connectToApplyHandle(context);
  // the run's own journal, without the copy a tool keeps, and no operations sent back
  const applyTo = async (profileId) =>
    expectApplied(
      await applyProfile(session, context, {
        profileId,
        storage: { journalFile: context.journalFile, keptFolder: context.keptFolder },
        omitOperations: true,
      }),
      profileId,
    );
  const msByLabelPerRun = [];
  let peakHeapBytes = 0;
  let processes;
  let renderer;
  /* oxlint-disable no-await-in-loop -- each run is measured alone, one after another */
  try {
    await check("a round trip warms up", async () => {
      for (const profileId of ROUND_TRIP) {
        await applyTo(profileId);
      }
    });
    await session.evaluate(takePlannerMeasures);
    await session.send("Performance.enable");
    const metricsBefore = await rendererMetrics(session);
    const processSampler = await startProcessSampler(context.port);
    try {
      await check(
        `${roundTrips} ${roundTrips === 1 ? "round trip applies" : "round trips apply"}, to ` +
          `"${PROFILE_OTHER}" and back to "${PROFILE_EDGE_CASES}"`,
        async () => {
          for (let roundTrip = 0; roundTrip < roundTrips; roundTrip++) {
            for (const profileId of ROUND_TRIP) {
              const startedAt = performance.now();
              await applyTo(profileId);
              const totalMs = performance.now() - startedAt;
              const measures = await session.evaluate(takePlannerMeasures);
              msByLabelPerRun.push(msByLabelOf(profileId, measures, totalMs));
              peakHeapBytes = Math.max(peakHeapBytes, (await rendererMetrics(session)).heapBytes);
              await tellFrontEnd({
                type: "progress",
                done: msByLabelPerRun.length,
                total: roundTrips * ROUND_TRIP.length,
                label: `run to ${profileId}`,
              });
            }
          }
        },
      );
    } finally {
      processes = await processSampler.stop();
    }
    const metricsAfter = await rendererMetrics(session);
    renderer = {
      peakHeapBytes,
      scriptSeconds: metricsAfter.scriptSeconds - metricsBefore.scriptSeconds,
      taskSeconds: metricsAfter.taskSeconds - metricsBefore.taskSeconds,
    };
  } finally {
    session.close();
  }
  /* oxlint-enable no-await-in-loop */

  const figures = {
    version: FIGURES_VERSION,
    roundTrips,
    stages: stageFigures(msByLabelPerRun),
    processes,
    renderer,
  };
  const figuresFile = besideReport(".json");
  if (figuresFile !== undefined) {
    await writeFile(figuresFile, JSON.stringify(figures, undefined, 2));
  }
  const tables = tablesOf(figures);
  console.log(tables);
  await addToReport(tables);
  if (baseline !== undefined) {
    await check(`no stage is more than ${marginPercent}% slower than ${baselineFile}`, () =>
      slowerThanBaseline(baseline, figures, marginPercent),
    );
  }
  await endProof(
    `performance measured over ${roundTrips} round trips` +
      (figuresFile === undefined ? "" : `; the figures are in ${figuresFile}`),
  );
}

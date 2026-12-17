/**
 * Performance figures of the Vortex on the debug port: the planner's stages from the renderer's
 * performance timeline, the renderer's own metrics, and the CPU and memory of Vortex's processes.
 */

import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

import { connectToBrowser } from "./cdp.mjs";

/** How often the memory sampler reads Vortex's processes. */
const SAMPLE_INTERVAL_MS = 1000;

/** The renderer metrics a run reads, from CDP's Performance domain. */
export async function rendererMetrics(session) {
  const { metrics } = await session.send("Performance.getMetrics");
  const valueOf = (name) => metrics.find((metric) => metric.name === name)?.value ?? 0;
  return {
    heapBytes: valueOf("JSHeapUsedSize"),
    scriptSeconds: valueOf("ScriptDuration"),
    taskSeconds: valueOf("TaskDuration"),
  };
}

/** Each Vortex process, by id, with its type (main for the browser process) and CPU time in ms. */
async function processInfo(browser) {
  const { processInfo: processes } = await browser.send("SystemInfo.getProcessInfo");
  return new Map(
    processes.map(({ id, type, cpuTime }) => [
      id,
      { type: type === "browser" ? "main" : type, cpuMs: cpuTime * 1000 },
    ]),
  );
}

/**
 * The command that prints a line per process, its id and memory in use, then an empty line, every
 * sample; and how to read such a line as the id and bytes.
 */
function memorySampler(processIds) {
  const ids = [...processIds].join(",");
  if (process.platform === "win32") {
    return {
      command: "powershell",
      args: [
        "-NoProfile",
        "-Command",
        `while ($true) { Get-Process -Id ${ids} -ErrorAction SilentlyContinue | ForEach-Object { '{0} {1}' -f $_.Id, $_.WorkingSet64 }; ''; Start-Sleep -Milliseconds ${SAMPLE_INTERVAL_MS} }`,
      ],
      readLine: (line) => line.split(/\s+/).map(Number),
    };
  }
  return {
    command: "sh",
    args: [
      "-c",
      `while true; do ps -o pid=,rss= -p ${ids}; echo; sleep ${SAMPLE_INTERVAL_MS / 1000}; done`,
    ],
    // the resident set in KiB
    readLine: (line) => {
      const [id, kibibytes] = line.split(/\s+/).map(Number);
      return [id, kibibytes * 1024];
    },
  };
}

/** A sample to wait for, which nothing may be waiting on when the sampler ends. */
function nextSample() {
  const next = Promise.withResolvers();
  next.promise.catch(() => undefined);
  return next;
}

/**
 * Starts measuring the Vortex on the debug port: `stop` gives, by process type, the CPU time its
 * processes used and their peak memory in use, sampled every second. It resolves once the first
 * sample is in, so what runs after it is sampled from its start.
 */
export async function startProcessSampler(port) {
  const browser = await connectToBrowser(port);
  const before = await processInfo(browser);
  const { command, args, readLine } = memorySampler(before.keys());
  const sampling = spawn(command, args, { stdio: ["ignore", "pipe", "ignore"] });
  const peakBytesByType = new Map();
  let bytesByType = new Map();
  // resolved as each sample is in
  let sampleTaken = nextSample();
  createInterface({ input: sampling.stdout }).on("line", (line) => {
    if (line.trim() === "") {
      for (const [type, bytes] of bytesByType) {
        peakBytesByType.set(type, Math.max(peakBytesByType.get(type) ?? 0, bytes));
      }
      bytesByType = new Map();
      sampleTaken.resolve();
      sampleTaken = nextSample();
      return;
    }
    const [id, bytes] = readLine(line.trim());
    const { type } = before.get(id);
    bytesByType.set(type, (bytesByType.get(type) ?? 0) + bytes);
  });
  sampling.on("exit", () => sampleTaken.reject(new Error("the process sampler ended")));
  await sampleTaken.promise;
  return {
    /** Ends the sampling after one more sample, which takes in the end of the last run. */
    stop: async () => {
      await sampleTaken.promise;
      sampling.kill();
      const after = await processInfo(browser);
      browser.close();
      const byType = {};
      for (const [id, { type, cpuMs }] of after) {
        byType[type] ??= { peakWorkingSetBytes: peakBytesByType.get(type) ?? 0, cpuMs: 0 };
        // a process that started since counts from nothing
        byType[type].cpuMs += cpuMs - (before.get(id)?.cpuMs ?? 0);
      }
      return byType;
    },
  };
}

/** The median of `values`, which are not empty. */
const medianOf = (values) => {
  const sorted = values.toSorted((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

/** Per label, how many runs it was in and the median, fastest and slowest of their times. */
export function stageFigures(msByLabelPerRun) {
  const msPerRunByLabel = new Map();
  for (const msByLabel of msByLabelPerRun) {
    for (const [label, ms] of Object.entries(msByLabel)) {
      msPerRunByLabel.set(label, [...(msPerRunByLabel.get(label) ?? []), ms]);
    }
  }
  return Object.fromEntries(
    [...msPerRunByLabel]
      .toSorted(([a], [b]) => (a < b ? -1 : 1))
      .map(([label, values]) => [
        label,
        {
          samples: values.length,
          medianMs: Math.round(medianOf(values)),
          minMs: Math.round(Math.min(...values)),
          maxMs: Math.round(Math.max(...values)),
        },
      ]),
  );
}

/** A slowdown smaller than this is noise, whatever its share of the baseline. */
const NOISE_MS = 5;

/**
 * Each label slower than the baseline beyond its noise, as a line: its fastest run more than
 * `marginPercent` above the baseline's median, its median above the baseline's slowest run, and by
 * more than a few milliseconds.
 */
export function slowerThanBaseline(baseline, current, marginPercent) {
  return Object.entries(current.stages).flatMap(([label, { medianMs, minMs }]) => {
    const was = baseline.stages[label];
    if (was === undefined) {
      return [];
    }
    const isSlower =
      minMs > was.medianMs * (1 + marginPercent / 100) &&
      medianMs > was.maxMs &&
      medianMs - was.medianMs > NOISE_MS;
    return isSlower
      ? [
          `${label}: median ${medianMs} ms (fastest ${minMs}) against ${was.medianMs} ms ` +
            `(slowest ${was.maxMs}) in the baseline, ` +
            `+${Math.round(((medianMs - was.medianMs) / was.medianMs) * 100)}%`,
        ]
      : [];
  });
}

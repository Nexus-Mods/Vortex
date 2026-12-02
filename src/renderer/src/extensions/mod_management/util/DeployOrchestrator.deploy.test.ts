import { mkdir } from "node:fs/promises";
import * as path from "node:path";

import {
  parseError,
  VortexDeploymentMethodId,
  VortexGameId,
  VortexModId,
  VortexModTypeId,
  VortexProfileId,
} from "@vortex/shared";
import { ChaosFS, QualifiedPath } from "@vortex/shared/filesystem";
import { expect, onTestFinished, vi } from "vitest";

import type * as PlannerPlanEvent from "../../analytics/utils/plannerPlanEvent";
import type * as NexusIntegrationUtil from "../../nexus_integration/util";
import type * as ActivationStore from "./activationStore";

// util/Steam reads paths at import time and there is no ApplicationData here
vi.mock("../../../util/getVortexPath", () => ({ default: vi.fn(() => "/tmp") }));
// the Nexus game list comes from the network
vi.mock("../../nexus_integration/util", async (importOriginal) => ({
  ...(await importOriginal<typeof NexusIntegrationUtil>()),
  nexusGames: () => [{ domain_name: "skyrimspecialedition", id: 1704 }],
}));
vi.mock("../../analytics/utils/plannerPlanEvent", async (importOriginal) => ({
  ...(await importOriginal<typeof PlannerPlanEvent>()),
  emitPlannerPlanEvent: vi.fn(() => Promise.resolve()),
}));
// the real manifest save, able to fail as when another program holds the manifest
vi.mock("./activationStore", async (importOriginal) => {
  const actual = await importOriginal<typeof ActivationStore>();
  return { ...actual, saveActivation: vi.fn(actual.saveActivation) };
});

import { makeDeclaredFile, makeProfileMod, makeStagedMod } from "../../../test-utils/builders";
import { hashFile, makeResolvableGame } from "../../../test-utils/deployedGame";
import { enableModPipelineFlag } from "../../../test-utils/flags";
import { installInMemoryFS } from "../../../test-utils/fsApi";
import { test } from "../../../test-utils/harnessTest";
import { newJournal, unreadableJournal } from "../../../test-utils/journal";
import { writeInto } from "../../../test-utils/tempDir";
import { checksum } from "../../../util/checksum";
import type { IMergeResultByType } from "../modMerging";
import { saveActivation, withActivationLock } from "./activationStore";
import { ApplyStatus, NEW_FILE_SUFFIX, OLD_FILE_SUFFIX, type RunOptions } from "./apply/apply";
import { JournalPhase, type JournalStorage } from "./apply/journal";
import {
  ApplyRunKind,
  DeploymentPlanning,
  deploymentPlanningFor,
  DeployOrchestrator,
  progressBarFor,
  settleLeftoverDeployment,
} from "./DeployOrchestrator";
import { LockfileContributions } from "./lockfileContributions";

const MOD_ID = VortexModId("mod");

/**
 * A game with one enabled staged mod, mod.esp, not yet deployed, a plugins.txt Vortex wrote earlier,
 * and an orchestrator for it; with `declaredPluginsTxt`, a contribution declares that as plugins.txt.
 */
async function makeGameWithUndeployedMod({
  declaredPluginsTxt,
}: { declaredPluginsTxt?: string } = {}) {
  const game = await makeResolvableGame();
  const mod = makeStagedMod(MOD_ID);
  const stagedPath = path.join(game.stagingPath, mod.installationPath, "mod.esp");
  const deployedPath = path.join(game.dataPath, "mod.esp");
  // the resolver hashes staging from the disk
  await writeInto(game.stagingPath, path.join(mod.installationPath, "mod.esp"));
  // manifests are written into the game's folders on the disk
  await mkdir(game.dataPath, { recursive: true });
  const pluginsTxt = QualifiedPath.fromNative(
    path.join(game.dataPath, "..", "appdata", "plugins.txt"),
  );
  const disk = installInMemoryFS((builder) => {
    builder.file(QualifiedPath.fromNative(stagedPath), { type: "text", data: "mod" });
    builder.dir(QualifiedPath.fromNative(game.dataPath));
    builder.file(pluginsTxt, { type: "text", data: "*Earlier.esp" });
  });
  onTestFinished(disk.restore);
  game.setState((draft) => {
    draft.persistent.mods[game.gameId] = { [mod.id]: mod };
    draft.persistent.profiles[game.profileId].modState = {
      [mod.id]: makeProfileMod({ enabled: true }),
    };
  });
  const contributions = new LockfileContributions();
  if (declaredPluginsTxt !== undefined) {
    contributions.register(
      "plugin-lists",
      () => true,
      () =>
        Promise.resolve([
          makeDeclaredFile({
            destinationPath: pluginsTxt.path,
            content: Buffer.from(declaredPluginsTxt),
          }),
        ]),
    );
  }
  const orchestrator = new DeployOrchestrator(game.api, hashFile, contributions);
  const runOptions = {
    journalFile: JOURNAL_FILE,
    keptFolder: path.join(game.stagingPath, "..", "kept"),
  };
  /** Plans and applies the profile's deployment with this journal, merge result and profile. */
  const planAndApplyWith = async (
    journal: JournalStorage,
    {
      mergeResult = {},
      profileId = VortexProfileId(game.profileId),
      onProgress,
    }: {
      mergeResult?: Record<VortexModTypeId, IMergeResultByType>;
      profileId?: VortexProfileId;
      onProgress?: RunOptions["onProgress"];
    } = {},
  ) =>
    orchestrator.planAndApplyDeployment(
      profileId,
      mergeResult,
      journal,
      runOptions.journalFile,
      runOptions.keptFolder,
      onProgress,
    );
  /** Plans and applies a purge of the game's deployment with this journal. */
  const planAndApplyPurgeWith = async (journal: JournalStorage) =>
    orchestrator.planAndApplyPurge(VortexGameId(game.gameId), { ...runOptions, journal });
  /** Writes the game's generated files outside a deployment, with this journal. */
  const writeGeneratedFilesWith = (journal: JournalStorage) =>
    orchestrator.writeGeneratedFiles(VortexGameId(game.gameId), { ...runOptions, journal });
  const deployedFile = QualifiedPath.fromNative(deployedPath);
  const isModFileDeployed = async () => (await disk.fs.stat(deployedFile)).exists;
  /** Writes `text` to mod.esp's destination. */
  const writeDeployed = (text: string) =>
    disk.fs.writeFile(deployedFile, new TextEncoder().encode(text));
  const readDeployed = async () => new TextDecoder().decode(await disk.fs.readFile(deployedFile));
  /** The text of plugins.txt or a file Apply keeps beside it; undefined when nothing is there. */
  const readPluginsTxt = async (which: PluginsTxtFile = PluginsTxtFile.Current) => {
    const file = QualifiedPath.fromNative(`${pluginsTxt.path}${which}`);
    return (await disk.fs.stat(file)).exists
      ? new TextDecoder().decode(await disk.fs.readFile(file))
      : undefined;
  };
  /** Makes every `op` call on the game's disk, or only those on `onlyAt`, fail as busy. */
  const failEvery = (
    op: "createLink" | "delete" | "readFile" | "writeFile",
    onlyAt?: QualifiedPath,
  ) => {
    window.api = {
      ...window.api,
      fs: new ChaosFS(disk.fs, [
        {
          fault: {
            kind: "os:generic",
            originalCode: "EBUSY",
            message: "EBUSY: resource busy or locked",
          },
          op,
          times: Infinity,
          ...(onlyAt === undefined ? {} : { path: (filePath) => filePath.path === onlyAt.path }),
        },
      ]),
    };
  };
  /** A listener for the generated files runs write. */
  const listenForWrittenFiles = () => {
    const listener = vi.fn();
    game.api.events.on("did-write-generated-files", listener);
    return listener;
  };
  return {
    game,
    disk,
    planAndApplyWith,
    planAndApplyPurgeWith,
    writeGeneratedFilesWith,
    isModFileDeployed,
    writeDeployed,
    readDeployed,
    pluginsTxt,
    readPluginsTxt,
    failEvery,
    listenForWrittenFiles,
  };
}

/** plugins.txt and the files Apply keeps beside it, by the suffix each adds to its path. */
const PluginsTxtFile = {
  Current: "",
  Old: OLD_FILE_SUFFIX,
  New: NEW_FILE_SUFFIX,
} as const;
type PluginsTxtFile = (typeof PluginsTxtFile)[keyof typeof PluginsTxtFile];

/** The journal file the failure messages name. */
const JOURNAL_FILE = path.join("userData", "skyrimse", "apply", "journal.ndjson");

test("a deployment through Apply links the mod's files, saves their manifest and gives the entries saved", async () => {
  const { game, planAndApplyWith, isModFileDeployed } = await makeGameWithUndeployedMod();

  const savedManifestFiles = await planAndApplyWith(await newJournal());

  expect(await isModFileDeployed()).toBe(true);
  expect(await game.recordedFiles()).toEqual(["mod.esp"]);
  expect(savedManifestFiles.get(VortexModTypeId(""))).toEqual([
    expect.objectContaining({ relPath: "mod.esp", source: MOD_ID }),
  ]);
});

test("a deployment through Apply leaves the files contributions declare to their own write", async () => {
  const { planAndApplyWith, isModFileDeployed, readPluginsTxt, listenForWrittenFiles } =
    await makeGameWithUndeployedMod({ declaredPluginsTxt: "*mod.esp" });
  const listener = listenForWrittenFiles();

  await planAndApplyWith(await newJournal());

  expect(await isModFileDeployed()).toBe(true);
  expect(await readPluginsTxt()).toBe("*Earlier.esp");
  expect(await readPluginsTxt(PluginsTxtFile.Old)).toBeUndefined();
  expect(listener).not.toHaveBeenCalled();
});

test("writing the generated files outside a deployment writes what contributions declare, keeping the ones it replaces", async () => {
  const { game, writeGeneratedFilesWith, readPluginsTxt, isModFileDeployed } =
    await makeGameWithUndeployedMod({ declaredPluginsTxt: "*mod.esp" });

  await writeGeneratedFilesWith(await newJournal());

  expect(await readPluginsTxt()).toBe("*mod.esp");
  expect(await readPluginsTxt(PluginsTxtFile.Old)).toBe("*Earlier.esp");
  expect(await readPluginsTxt(PluginsTxtFile.New)).toBeUndefined();
  expect(await isModFileDeployed()).toBe(false);
  expect(game.errorNotifications).toEqual([]);
});

test("writing the generated files outside a deployment tells listeners which it wrote", async () => {
  const { game, pluginsTxt, writeGeneratedFilesWith, listenForWrittenFiles } =
    await makeGameWithUndeployedMod({ declaredPluginsTxt: "*mod.esp" });
  const listener = listenForWrittenFiles();

  await writeGeneratedFilesWith(await newJournal());

  expect(listener).toHaveBeenCalledWith(VortexGameId(game.gameId), [
    { destinationPath: pluginsTxt.path, fileHash: checksum(Buffer.from("*mod.esp")) },
  ]);
});

test("writing the generated files writes one it can't read beforehand", async () => {
  const { writeGeneratedFilesWith, pluginsTxt, readPluginsTxt, failEvery } =
    await makeGameWithUndeployedMod({ declaredPluginsTxt: "*mod.esp" });
  failEvery("readFile", pluginsTxt);

  await writeGeneratedFilesWith(await newJournal());

  expect(await readPluginsTxt()).toBe("*mod.esp");
});

test("a write of the generated files that can't write one's new content is reported, naming the file and why", async () => {
  const { game, writeGeneratedFilesWith, pluginsTxt, readPluginsTxt, failEvery } =
    await makeGameWithUndeployedMod({ declaredPluginsTxt: "*mod.esp" });
  failEvery("writeFile", QualifiedPath.fromNative(`${pluginsTxt.path}${NEW_FILE_SUFFIX}`));

  await writeGeneratedFilesWith(await newJournal());

  expect(await readPluginsTxt()).toBe("*Earlier.esp");
  const failure = parseError(game.errorNotifications[0]?.message);
  expect(failure.message).toContain(pluginsTxt.path);
  expect(failure.message).toContain("EBUSY");
});

test("writing the generated files leaves one whose content is already on disk", async () => {
  const { writeGeneratedFilesWith, readPluginsTxt, listenForWrittenFiles } =
    await makeGameWithUndeployedMod({ declaredPluginsTxt: "*Earlier.esp" });
  const listener = listenForWrittenFiles();

  await writeGeneratedFilesWith(await newJournal());

  expect(await readPluginsTxt(PluginsTxtFile.Old)).toBeUndefined();
  expect(listener).not.toHaveBeenCalled();
});

test("settling a run that wrote generated files tells listeners what was written", async () => {
  const { game, pluginsTxt, writeGeneratedFilesWith, listenForWrittenFiles } =
    await makeGameWithUndeployedMod({ declaredPluginsTxt: "*mod.esp" });
  const listener = listenForWrittenFiles();
  const journal = await newJournal();
  // its journal can't be ended, so the run is left for settling
  await writeGeneratedFilesWith({
    ...journal,
    remove: () => Promise.reject(new Error("held by a scanner")),
  });

  await settleLeftoverDeployment(game.api, VortexGameId(game.gameId), {
    journalFile: JOURNAL_FILE,
    journal,
  });

  expect(listener).toHaveBeenCalledWith(VortexGameId(game.gameId), [
    { destinationPath: pluginsTxt.path, fileHash: checksum(Buffer.from("*mod.esp")) },
  ]);
});

test("requests to write the generated files that wait together are written in one run", async () => {
  const { writeGeneratedFilesWith, listenForWrittenFiles } = await makeGameWithUndeployedMod({
    declaredPluginsTxt: "*mod.esp",
  });
  const listener = listenForWrittenFiles();
  const journal = await newJournal();
  let releaseLock = () => {};
  const lockHeld = withActivationLock(
    () => new Promise<void>((resolve) => (releaseLock = resolve)),
  );

  const requests = [writeGeneratedFilesWith(journal), writeGeneratedFilesWith(journal)];
  releaseLock();
  await Promise.all([lockHeld, ...requests]);

  expect(listener).toHaveBeenCalledTimes(1);
});

test("a write of the generated files that can't settle the game's journal is reported and leaves them", async () => {
  const { game, writeGeneratedFilesWith, readPluginsTxt } = await makeGameWithUndeployedMod({
    declaredPluginsTxt: "*mod.esp",
  });

  await writeGeneratedFilesWith(await unreadableJournal());

  expect(await readPluginsTxt()).toBe("*Earlier.esp");
  expect(game.errorNotifications).toEqual([
    expect.objectContaining({ title: "Failed to write generated files", allowReport: false }),
  ]);
});

test("a deployment whose manifest another program holds for a moment still saves it and applies", async () => {
  const { game, planAndApplyWith, isModFileDeployed } = await makeGameWithUndeployedMod();
  vi.mocked(saveActivation).mockRejectedValueOnce(
    Object.assign(new Error("EBUSY: resource busy or locked"), { code: "EBUSY" }),
  );

  await planAndApplyWith(await newJournal());

  expect(await isModFileDeployed()).toBe(true);
  expect(await game.recordedFiles()).toEqual(["mod.esp"]);
});

test("a deployment Apply refuses fails, naming why, and leaves the disk as it was", async () => {
  const { planAndApplyWith, isModFileDeployed } = await makeGameWithUndeployedMod();

  const failure = parseError(
    await planAndApplyWith(await unreadableJournal()).catch((err: unknown) => err),
  );

  expect(failure.data).toEqual({
    kind: "deployment:apply-failed",
    runKind: ApplyRunKind.Deployment,
    applyStatus: ApplyStatus.Refused,
  });
  expect(failure.message).toContain(
    `Vortex didn't deploy, because the journal at ${JOURNAL_FILE} can't be used`,
  );
  expect(await isModFileDeployed()).toBe(false);
});

test("a deployment Apply rolls back fails, naming the step that failed", async () => {
  const { planAndApplyWith, isModFileDeployed, failEvery } = await makeGameWithUndeployedMod();
  failEvery("createLink");

  await expect(planAndApplyWith(await newJournal())).rejects.toThrow(
    /failed at step 1, LINK .*mod\.esp, .*, and was undone/,
  );

  expect(await isModFileDeployed()).toBe(false);
});

test("a deployment whose journal can't be ended fails, naming the cause and the journal", async () => {
  const { planAndApplyWith } = await makeGameWithUndeployedMod();
  const journal = await newJournal();

  await expect(
    planAndApplyWith({ ...journal, remove: () => Promise.reject(new Error("held by a scanner")) }),
  ).rejects.toThrow(
    `couldn't finish: held by a scanner; the journal at ${JOURNAL_FILE} records what changed`,
  );
});

test("a deployment with merged files fails before Apply runs, with no Apply status", async () => {
  const { planAndApplyWith, isModFileDeployed } = await makeGameWithUndeployedMod();

  const failure = parseError(
    await planAndApplyWith(await newJournal(), {
      mergeResult: { [VortexModTypeId("")]: { usedInMerge: ["mod.esp"], mergeInfluences: {} } },
    }).catch((err: unknown) => err),
  );

  expect(failure.message).toContain("merged");
  expect(Object.keys(failure.data)).not.toContain("applyStatus");
  expect(await isModFileDeployed()).toBe(false);
});

test("a deployment that can't be planned fails, with no file work", async () => {
  const { planAndApplyWith, isModFileDeployed } = await makeGameWithUndeployedMod();

  await expect(
    planAndApplyWith(await newJournal(), { profileId: VortexProfileId("no-such-profile") }),
  ).rejects.toThrow("couldn't be planned");

  expect(await isModFileDeployed()).toBe(false);
});

test("a run stopped before its journal recorded a step is finished by settling, which saves its manifest", async () => {
  const { game, planAndApplyWith, isModFileDeployed } = await makeGameWithUndeployedMod();
  const journal = await newJournal();
  // as a kill leaves it: the journal holds the run's steps and nothing after them
  await planAndApplyWith({ ...journal, append: () => Promise.reject(new Error("killed")) }).catch(
    () => undefined,
  );
  expect(await isModFileDeployed()).toBe(false);

  await settleLeftoverDeployment(game.api, VortexGameId(game.gameId), {
    journalFile: JOURNAL_FILE,
    journal,
  });

  expect(await isModFileDeployed()).toBe(true);
  expect(await game.recordedFiles()).toEqual(["mod.esp"]);
  expect(await journal.read()).toBeUndefined();
  expect(game.notifications).toContainEqual(
    expect.objectContaining({ message: "Interrupted deployment finished" }),
  );
});

test("a purge through Apply removes the deployed files and their manifest", async () => {
  const { game, planAndApplyWith, planAndApplyPurgeWith, isModFileDeployed } =
    await makeGameWithUndeployedMod();
  await planAndApplyWith(await newJournal());

  await planAndApplyPurgeWith(await newJournal());

  expect(await isModFileDeployed()).toBe(false);
  expect(await game.recordedFiles()).toEqual([]);
});

test("a purge through Apply puts back the game file the deployment backed up", async () => {
  const { planAndApplyWith, planAndApplyPurgeWith, writeDeployed, readDeployed } =
    await makeGameWithUndeployedMod();
  await writeDeployed("original");
  await planAndApplyWith(await newJournal());

  await planAndApplyPurgeWith(await newJournal());

  expect(await readDeployed()).toBe("original");
});

test("a purge Apply rolls back fails, naming the step, and leaves the deployment in place", async () => {
  const { planAndApplyWith, planAndApplyPurgeWith, isModFileDeployed, failEvery } =
    await makeGameWithUndeployedMod();
  await planAndApplyWith(await newJournal());
  failEvery("delete");

  await expect(planAndApplyPurgeWith(await newJournal())).rejects.toThrow(
    /failed at step 1, UNLINK .*mod\.esp, .*, and was undone/,
  );

  expect(await isModFileDeployed()).toBe(true);
});

test("settling reports the progress of the run it finishes", async () => {
  const { game, planAndApplyWith } = await makeGameWithUndeployedMod();
  const journal = await newJournal();
  await planAndApplyWith({ ...journal, append: () => Promise.reject(new Error("killed")) }).catch(
    () => undefined,
  );
  const onProgress = vi.fn<NonNullable<RunOptions["onProgress"]>>();

  await settleLeftoverDeployment(game.api, VortexGameId(game.gameId), {
    journalFile: JOURNAL_FILE,
    journal,
    onProgress,
  });

  expect(onProgress).toHaveBeenLastCalledWith(1, 1, JournalPhase.Applying);
});

test("a deployment through Apply reports its progress as it links the mod's files", async () => {
  const { planAndApplyWith } = await makeGameWithUndeployedMod();
  const onProgress = vi.fn<NonNullable<RunOptions["onProgress"]>>();

  await planAndApplyWith(await newJournal(), { onProgress });

  expect(onProgress).toHaveBeenLastCalledWith(1, 1, JournalPhase.Applying);
});

test("Apply's progress moves the progress bar a whole percent at a time, labelled by its phase", () => {
  const report = vi.fn<(label: string, percent: number) => void>();
  const onProgress = progressBarFor(
    report,
    { [JournalPhase.Applying]: "Deploying mods", [JournalPhase.RollingBack]: "Undoing" },
    50,
    99,
  );

  for (let done = 1; done <= 1000; done++) {
    onProgress(done, 1000, JournalPhase.Applying);
  }
  onProgress(1, 2, JournalPhase.RollingBack);
  onProgress(2, 2, JournalPhase.RollingBack);

  const deployingPercents = report.mock.calls
    .filter(([label]) => label === "Deploying mods")
    .map(([, percent]) => percent);
  expect(deployingPercents).toEqual(Array.from({ length: 50 }, (_, offset) => 50 + offset));
  expect(report.mock.calls.slice(-2)).toEqual([
    ["Undoing", 74],
    ["Undoing", 99],
  ]);
});

test("settling a game with no journal changes nothing", async () => {
  const { game, isModFileDeployed } = await makeGameWithUndeployedMod();

  await settleLeftoverDeployment(game.api, VortexGameId(game.gameId), {
    journalFile: JOURNAL_FILE,
    journal: await newJournal(),
  });

  expect(await isModFileDeployed()).toBe(false);
  expect(game.notifications).toEqual([]);
});

test("a journal settling can't use stops the game's deployments and purges", async () => {
  const { game } = await makeGameWithUndeployedMod();
  const journal = await unreadableJournal();

  const settling = settleLeftoverDeployment(game.api, VortexGameId(game.gameId), {
    journalFile: JOURNAL_FILE,
    journal,
  });

  expect(parseError(await settling.catch((err: unknown) => err)).data.kind).toBe(
    "deployment:interrupted-run-unsettled",
  );
  await expect(settling).rejects.toThrow(
    `Vortex can't settle an interrupted deployment, because the journal at ${JOURNAL_FILE} can't ` +
      "be used, so it won't deploy or purge this game",
  );
  expect(await journal.read()).toBeDefined();
});

const SKYRIM_SE = VortexGameId("skyrimse");
const HARDLINK = VortexDeploymentMethodId("hardlink_activator");
const SYMLINK = VortexDeploymentMethodId("symlink_activator");

test("a Skyrim SE deployment by hardlink goes through Apply with the mod pipeline flag on", () => {
  enableModPipelineFlag();

  expect(deploymentPlanningFor(SKYRIM_SE, HARDLINK)).toBe(DeploymentPlanning.ThroughApply);
  expect(deploymentPlanningFor(SKYRIM_SE, SYMLINK)).toBe(DeploymentPlanning.BesideTodaysDeployment);
  expect(deploymentPlanningFor(VortexGameId("fallout4"), HARDLINK)).toBe(
    DeploymentPlanning.Unplanned,
  );
});

test("with the mod pipeline flag off, a Skyrim SE deployment is planned only in a dev build", () => {
  expect(deploymentPlanningFor(SKYRIM_SE, HARDLINK)).toBe(DeploymentPlanning.Unplanned);

  vi.stubEnv("NODE_ENV", "development");
  onTestFinished(() => {
    vi.unstubAllEnvs();
  });

  expect(deploymentPlanningFor(SKYRIM_SE, HARDLINK)).toBe(
    DeploymentPlanning.BesideTodaysDeployment,
  );
});

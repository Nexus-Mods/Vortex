import { mkdir } from "node:fs/promises";
import * as path from "node:path";

import { OperationKind } from "@nexusmods/mod-pipeline";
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

import {
  makeDeclaredFile,
  makeNodeFileError,
  makeProfileMod,
  makeStagedMod,
} from "../../../test-utils/builders";
import { hashFile, makeResolvableGame } from "../../../test-utils/deployedGame";
import { enableModPipelineFlag } from "../../../test-utils/flags";
import { installInMemoryFS } from "../../../test-utils/fsApi";
import { test } from "../../../test-utils/harnessTest";
import { newJournal, unreadableJournal } from "../../../test-utils/journal";
import { writeInto } from "../../../test-utils/tempDir";
import { checksum } from "../../../util/checksum";
import type { IMergeResultByType } from "../modMerging";
import { saveActivation, withActivationLock } from "./activationStore";
import { ApplyStatus, type RunOptions } from "./apply/apply";
import { JournalPhase, type JournalStorage } from "./apply/journal";
import {
  DEPLOYED_GENERATED_FILES_RECORD_NAME,
  readDeployedGeneratedFiles,
} from "./deployedGeneratedFilesRecord";
import {
  ApplyRunKind,
  DeploymentPlanning,
  deploymentPlanningFor,
  DeployOrchestrator,
  KEPT_BESIDE_SUFFIX,
  progressBarFor,
  settleLeftoverDeployment,
  THROUGH_APPLY,
} from "./DeployOrchestrator";
import { GeneratedFilesWriteStatus } from "./generatedFilesWrite";
import { lastPlanOf, PlanRun } from "./lastPlans";
import { LockfileContributions, type IGeneratedFile } from "./lockfileContributions";
import { toPortablePath } from "./resolverInput";
import { stagedPathOfGenerated } from "./stagedGeneratedFiles";

const MOD_ID = VortexModId("mod");

/** The content a contribution declares for each generated file; one left out isn't declared. */
interface DeclaredGeneratedFiles {
  pluginsTxt?: string;
  loadOrderTxt?: string;
  /** a generated file where mod.esp deploys */
  atModFileDestination?: string;
  /** declared by a second contribution */
  skyrimIni?: string;
}

/**
 * A game with one enabled staged mod, mod.esp, not yet deployed, a plugins.txt and loadorder.txt
 * Vortex wrote earlier, and an orchestrator for it; a contribution declares the generated files in
 * `declared`, until `declareGeneratedFiles` changes what it declares.
 */
async function makeGameWithUndeployedMod({
  declared: declaredAtFirst = {},
}: { declared?: DeclaredGeneratedFiles } = {}) {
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
  const loadOrderTxt = QualifiedPath.fromNative(
    path.join(game.dataPath, "..", "appdata", "loadorder.txt"),
  );
  const skyrimIni = QualifiedPath.fromNative(
    path.join(game.dataPath, "..", "mygames", "Skyrim.ini"),
  );
  const disk = installInMemoryFS((builder) => {
    builder.file(QualifiedPath.fromNative(stagedPath), { type: "text", data: "mod" });
    builder.dir(QualifiedPath.fromNative(game.dataPath));
    builder.dir(QualifiedPath.fromNative(game.stagingPath));
    builder.dir(skyrimIni.parent());
    builder.file(pluginsTxt, { type: "text", data: "*Earlier.esp" });
    builder.file(loadOrderTxt, { type: "text", data: "Earlier.esp" });
  });
  onTestFinished(disk.restore);
  game.setState((draft) => {
    draft.persistent.mods[game.gameId] = { [mod.id]: mod };
    draft.persistent.profiles[game.profileId].modState = {
      [mod.id]: makeProfileMod({ enabled: true }),
    };
  });
  let declared = declaredAtFirst;
  /** Makes the contribution declare these generated files from now on. */
  const declareGeneratedFiles = (files: DeclaredGeneratedFiles) => {
    declared = files;
  };
  const contributions = new LockfileContributions();
  contributions.register(
    "plugin-lists",
    () => true,
    () => {
      const files: IGeneratedFile[] = [];
      if (declared.pluginsTxt !== undefined) {
        files.push(
          makeDeclaredFile({
            destinationPath: pluginsTxt.path,
            content: Buffer.from(declared.pluginsTxt),
          }),
        );
      }
      if (declared.loadOrderTxt !== undefined) {
        files.push(
          makeDeclaredFile({
            destinationPath: loadOrderTxt.path,
            content: Buffer.from(declared.loadOrderTxt),
          }),
        );
      }
      if (declared.atModFileDestination !== undefined) {
        files.push(
          makeDeclaredFile({
            destinationPath: toPortablePath(deployedPath),
            content: Buffer.from(declared.atModFileDestination),
          }),
        );
      }
      return Promise.resolve(files);
    },
  );
  contributions.register(
    "game-settings-files",
    () => true,
    () =>
      Promise.resolve(
        declared.skyrimIni === undefined
          ? []
          : [
              makeDeclaredFile({
                destinationPath: skyrimIni.path,
                content: Buffer.from(declared.skyrimIni),
              }),
            ],
      ),
  );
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
  /** The text of the file; undefined when nothing is there. */
  const readText = async (file: QualifiedPath) =>
    (await disk.fs.stat(file)).exists
      ? new TextDecoder().decode(await disk.fs.readFile(file))
      : undefined;
  const readPluginsTxt = () => readText(pluginsTxt);
  const readLoadOrderTxt = () => readText(loadOrderTxt);
  /** The text of each file a run set aside beside plugins.txt. */
  const readKeptBesidePluginsTxt = async () => {
    const files = await Array.fromAsync(
      await disk.fs.enumerateDirectory(pluginsTxt.parent(), { types: "files" }),
    );
    return Promise.all(
      files.filter((file) => file.basename.endsWith(KEPT_BESIDE_SUFFIX)).map(readText),
    );
  };
  /** Where the generated file holding `content` is staged. */
  const stagedCopyOf = (content: string) =>
    QualifiedPath.fromNative(
      stagedPathOfGenerated(game.stagingPath, checksum(Buffer.from(content))),
    );
  /** Whether `file` is a hardlink of the staged copy of `content`. */
  const isLinkedToStaged = async (file: QualifiedPath, content: string) => {
    const [destination, stagedCopy] = await Promise.all([
      disk.fs.stat(file),
      disk.fs.stat(stagedCopyOf(content)),
    ]);
    return destination.exists && stagedCopy.exists && destination.id === stagedCopy.id;
  };
  const isPluginsTxtLinkedToStaged = (content: string) => isLinkedToStaged(pluginsTxt, content);
  /**
   * Makes the next `times` `op` calls on the game's disk, or only those on `onlyAt`, fail with
   * `code`: busy, unless it says otherwise.
   */
  const failNext = (
    times: number,
    op: "createLink" | "delete" | "move" | "readFile" | "writeFile",
    onlyAt?: QualifiedPath,
    code: string = "EBUSY",
  ) => {
    window.api = {
      ...window.api,
      fs: new ChaosFS(disk.fs, [
        {
          fault: {
            kind: "os:generic",
            originalCode: code,
            message: `${code}: the operation failed`,
          },
          op,
          times,
          ...(onlyAt === undefined ? {} : { path: (filePath) => filePath.path === onlyAt.path }),
        },
      ]),
    };
  };
  /** Makes every `op` call on the game's disk, or only those on `onlyAt`, fail with `code`. */
  const failEvery = (
    op: "createLink" | "delete" | "move" | "readFile" | "writeFile",
    onlyAt?: QualifiedPath,
    code?: string,
  ) => failNext(Infinity, op, onlyAt, code);
  /** A listener for the generated files runs write. */
  const listenForWrittenFiles = () => {
    const listener = vi.fn();
    game.api.events.on("did-write-generated-files", listener);
    return listener;
  };
  /** Plans the profile's deployment without applying it. */
  const planDeployment = async () => {
    const planned = await orchestrator.plan(VortexProfileId(game.profileId), THROUGH_APPLY);
    if (planned === undefined) {
      throw new Error("the deployment couldn't be planned");
    }
    return planned;
  };
  /** The destinations of the lockfile the profile's next deployment is planned from. */
  const destinationsOfNextPlansPreviousLockfile = async () =>
    (await planDeployment()).plan.previous.lockfile.files.map(
      ({ destinationPath }) => destinationPath,
    );
  const deployedGeneratedFilesRecord = QualifiedPath.fromNative(
    path.join(game.stagingPath, DEPLOYED_GENERATED_FILES_RECORD_NAME),
  );
  /** Removes the deployed generated files record, so only the game's cached lockfile holds them. */
  const removeDeployedGeneratedFilesRecord = () => disk.fs.delete(deployedGeneratedFilesRecord);
  /** The destinations of the deployed generated files saved for the game. */
  const destinationsOfDeployedGeneratedFiles = async () =>
    (await readDeployedGeneratedFiles(disk.fs, game.stagingPath)).map(
      ({ destinationPath }) => destinationPath,
    );
  return {
    game,
    disk,
    planAndApplyWith,
    planAndApplyPurgeWith,
    writeGeneratedFilesWith,
    declareGeneratedFiles,
    planDeployment,
    destinationsOfNextPlansPreviousLockfile,
    destinationsOfDeployedGeneratedFiles,
    removeDeployedGeneratedFilesRecord,
    deployedGeneratedFilesRecord,
    isModFileDeployed,
    writeDeployed,
    readDeployed,
    deployedPath,
    pluginsTxt,
    readPluginsTxt,
    readKeptBesidePluginsTxt,
    stagedCopyOf,
    isLinkedToStaged,
    isPluginsTxtLinkedToStaged,
    skyrimIni,
    loadOrderTxt,
    readLoadOrderTxt,
    failEvery,
    failNext,
    listenForWrittenFiles,
  };
}

/** The journal file the failure messages name. */
const JOURNAL_FILE = path.join("userData", "skyrimse", "apply", "journal.ndjson");

test("a deployment through Apply adds the mod's files, saves their manifest and gives the entries saved", async () => {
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
    await makeGameWithUndeployedMod({ declared: { pluginsTxt: "*mod.esp" } });
  const listener = listenForWrittenFiles();

  await planAndApplyWith(await newJournal());

  expect(await isModFileDeployed()).toBe(true);
  expect(await readPluginsTxt()).toBe("*Earlier.esp");
  expect(listener).not.toHaveBeenCalled();
});

test("deploys files from two contributions", async () => {
  const { pluginsTxt, skyrimIni, writeGeneratedFilesWith, isLinkedToStaged } =
    await makeGameWithUndeployedMod({
      declared: { pluginsTxt: "*mod.esp", skyrimIni: "[General]\r\nsLanguage=ENGLISH\r\n" },
    });

  await writeGeneratedFilesWith(await newJournal());

  expect(await isLinkedToStaged(pluginsTxt, "*mod.esp")).toBe(true);
  expect(await isLinkedToStaged(skyrimIni, "[General]\r\nsLanguage=ENGLISH\r\n")).toBe(true);
});

test("links plugins.txt from staging", async () => {
  const {
    game,
    writeGeneratedFilesWith,
    readPluginsTxt,
    readKeptBesidePluginsTxt,
    isPluginsTxtLinkedToStaged,
    isModFileDeployed,
  } = await makeGameWithUndeployedMod({ declared: { pluginsTxt: "*mod.esp" } });

  await writeGeneratedFilesWith(await newJournal());

  expect(await readPluginsTxt()).toBe("*mod.esp");
  expect(await isPluginsTxtLinkedToStaged("*mod.esp")).toBe(true);
  expect(await readKeptBesidePluginsTxt()).toEqual(["*Earlier.esp"]);
  expect(await isModFileDeployed()).toBe(false);
  expect(game.errorNotifications).toEqual([]);
});

test("writing the generated files outside a deployment tells listeners which it wrote", async () => {
  const { game, pluginsTxt, writeGeneratedFilesWith, listenForWrittenFiles } =
    await makeGameWithUndeployedMod({ declared: { pluginsTxt: "*mod.esp" } });
  const listener = listenForWrittenFiles();

  await writeGeneratedFilesWith(await newJournal());

  expect(listener).toHaveBeenCalledWith(VortexGameId(game.gameId), [
    { destinationPath: pluginsTxt.path, fileHash: checksum(Buffer.from("*mod.esp")) },
  ]);
});

test("plan page keeps the generated files' plan beside the deployment's", async () => {
  vi.stubEnv("NODE_ENV", "development");
  onTestFinished(() => {
    vi.unstubAllEnvs();
  });
  const { game, pluginsTxt, planAndApplyWith, writeGeneratedFilesWith } =
    await makeGameWithUndeployedMod({ declared: { pluginsTxt: "*mod.esp" } });
  await planAndApplyWith(await newJournal());

  await writeGeneratedFilesWith(await newJournal());

  const gameMode = VortexGameId(game.gameId);
  expect(lastPlanOf(gameMode, PlanRun.GeneratedFiles)?.destinations).toMatchObject([
    {
      destinationPath: pluginsTxt.path,
      operations: [{ kind: OperationKind.Remove }, { kind: OperationKind.Add }],
    },
  ]);
  expect(lastPlanOf(gameMode, PlanRun.Deployment)).toBeDefined();
});

test("writing the generated files writes one it can't read beforehand", async () => {
  const { writeGeneratedFilesWith, pluginsTxt, readPluginsTxt, failEvery } =
    await makeGameWithUndeployedMod({ declared: { pluginsTxt: "*mod.esp" } });
  failEvery("readFile", pluginsTxt);

  await writeGeneratedFilesWith(await newJournal());

  expect(await readPluginsTxt()).toBe("*mod.esp");
});

test("fails when staging can't be written", async () => {
  const { game, writeGeneratedFilesWith, readPluginsTxt, failEvery } =
    await makeGameWithUndeployedMod({ declared: { pluginsTxt: "*mod.esp" } });
  failEvery("writeFile", undefined, "ENOSPC");

  const outcome = await writeGeneratedFilesWith(await newJournal());

  expect(outcome).toMatchObject({ status: GeneratedFilesWriteStatus.Failed, allowReport: false });
  const failure = parseError(
    outcome.status === GeneratedFilesWriteStatus.Failed ? outcome.error : undefined,
  );
  expect(failure.message).toContain("ENOSPC");
  expect(await readPluginsTxt()).toBe("*Earlier.esp");
  expect(game.errorNotifications).toEqual([]);
});

test.for(["EBUSY", "EPERM"])(
  "a write of the generated files that fails as %s on a file another program holds says so",
  async (code) => {
    const { game, writeGeneratedFilesWith, pluginsTxt, readPluginsTxt, failEvery } =
      await makeGameWithUndeployedMod({ declared: { pluginsTxt: "*mod.esp" } });
    failEvery("move", pluginsTxt, code);

    const outcome = await writeGeneratedFilesWith(await newJournal());

    expect(outcome.status).toBe(GeneratedFilesWriteStatus.HeldFile);
    expect(await readPluginsTxt()).toBe("*Earlier.esp");
    expect(game.errorNotifications).toEqual([]);
  },
);

test("writing the generated files resolves that they are on disk as declared, written now or already there", async () => {
  const { writeGeneratedFilesWith } = await makeGameWithUndeployedMod({
    declared: { pluginsTxt: "*mod.esp" },
  });
  const written = { status: GeneratedFilesWriteStatus.Written };

  expect(await writeGeneratedFilesWith(await newJournal())).toEqual(written);
  expect(await writeGeneratedFilesWith(await newJournal())).toEqual(written);
});

test("writing the generated files leaves one whose content is already on disk, and records it as deployed", async () => {
  const {
    game,
    pluginsTxt,
    writeGeneratedFilesWith,
    readKeptBesidePluginsTxt,
    listenForWrittenFiles,
    destinationsOfDeployedGeneratedFiles,
  } = await makeGameWithUndeployedMod({ declared: { pluginsTxt: "*Earlier.esp" } });
  const listener = listenForWrittenFiles();

  await writeGeneratedFilesWith(await newJournal());

  expect(await readKeptBesidePluginsTxt()).toEqual([]);
  expect(await destinationsOfDeployedGeneratedFiles()).toEqual([pluginsTxt.path]);
  expect(listener).toHaveBeenCalledWith(VortexGameId(game.gameId), [
    { destinationPath: pluginsTxt.path, fileHash: checksum(Buffer.from("*Earlier.esp")) },
  ]);
});

test("the generated files written are in the lockfile the next deployment is planned from", async () => {
  const { pluginsTxt, writeGeneratedFilesWith, destinationsOfNextPlansPreviousLockfile } =
    await makeGameWithUndeployedMod({ declared: { pluginsTxt: "*mod.esp" } });

  await writeGeneratedFilesWith(await newJournal());

  expect(await destinationsOfNextPlansPreviousLockfile()).toEqual([pluginsTxt.path]);
});

test("a deployment through Apply carries the generated files written before it into the lockfile it leaves", async () => {
  const {
    deployedPath,
    pluginsTxt,
    planAndApplyWith,
    writeGeneratedFilesWith,
    removeDeployedGeneratedFilesRecord,
    destinationsOfNextPlansPreviousLockfile,
  } = await makeGameWithUndeployedMod({ declared: { pluginsTxt: "*mod.esp" } });
  await writeGeneratedFilesWith(await newJournal());

  await planAndApplyWith(await newJournal());
  await removeDeployedGeneratedFilesRecord();

  expect(await destinationsOfNextPlansPreviousLockfile()).toEqual(
    expect.arrayContaining([toPortablePath(deployedPath), pluginsTxt.path]),
  );
});

test("writing the generated files after a deployment composes the lockfile the next deployment is planned from", async () => {
  const {
    deployedPath,
    pluginsTxt,
    planAndApplyWith,
    writeGeneratedFilesWith,
    removeDeployedGeneratedFilesRecord,
    destinationsOfNextPlansPreviousLockfile,
  } = await makeGameWithUndeployedMod({ declared: { pluginsTxt: "*mod.esp" } });
  await planAndApplyWith(await newJournal());

  await writeGeneratedFilesWith(await newJournal());
  await removeDeployedGeneratedFilesRecord();

  expect(await destinationsOfNextPlansPreviousLockfile()).toEqual(
    expect.arrayContaining([toPortablePath(deployedPath), pluginsTxt.path]),
  );
});

test("a deployment's plan counts the generated files its lockfile carries, and scans none of their folders", async () => {
  const { writeGeneratedFilesWith, planDeployment } = await makeGameWithUndeployedMod({
    declared: { pluginsTxt: "*mod.esp" },
  });
  const scanRootsBeforeTheWrite = (await planDeployment()).report?.figures.scan_roots;

  await writeGeneratedFilesWith(await newJournal());

  expect((await planDeployment()).report?.figures).toMatchObject({
    lockfile_files: 2,
    generated_files: 1,
    scan_roots: scanRootsBeforeTheWrite,
  });
});

test("a purge through Apply keeps the generated files written before it", async () => {
  const {
    pluginsTxt,
    planAndApplyWith,
    planAndApplyPurgeWith,
    writeGeneratedFilesWith,
    removeDeployedGeneratedFilesRecord,
    destinationsOfNextPlansPreviousLockfile,
    destinationsOfDeployedGeneratedFiles,
  } = await makeGameWithUndeployedMod({ declared: { pluginsTxt: "*mod.esp" } });
  await planAndApplyWith(await newJournal());
  await writeGeneratedFilesWith(await newJournal());

  await planAndApplyPurgeWith(await newJournal());

  expect(await destinationsOfDeployedGeneratedFiles()).toEqual([pluginsTxt.path]);
  await removeDeployedGeneratedFilesRecord();
  expect(await destinationsOfNextPlansPreviousLockfile()).toEqual([pluginsTxt.path]);
});

test("a generated file no contribution declares any more stays on disk and leaves the deployed generated files", async () => {
  const {
    pluginsTxt,
    writeGeneratedFilesWith,
    declareGeneratedFiles,
    readLoadOrderTxt,
    destinationsOfDeployedGeneratedFiles,
  } = await makeGameWithUndeployedMod({
    declared: { pluginsTxt: "*mod.esp", loadOrderTxt: "mod.esp" },
  });
  await writeGeneratedFilesWith(await newJournal());

  declareGeneratedFiles({ pluginsTxt: "*mod.esp" });
  await writeGeneratedFilesWith(await newJournal());

  expect(await readLoadOrderTxt()).toBe("mod.esp");
  expect(await destinationsOfDeployedGeneratedFiles()).toEqual([pluginsTxt.path]);
});

test("removes unused staged copies", async () => {
  const { disk, writeGeneratedFilesWith, declareGeneratedFiles, stagedCopyOf } =
    await makeGameWithUndeployedMod({ declared: { pluginsTxt: "*mod.esp" } });
  await writeGeneratedFilesWith(await newJournal());

  declareGeneratedFiles({ pluginsTxt: "*mod.esp\n*other.esp" });
  await writeGeneratedFilesWith(await newJournal());

  const current = stagedCopyOf("*mod.esp\n*other.esp");
  const staged = await Array.fromAsync(await disk.fs.enumerateDirectory(current.parent()));
  expect(staged.map(({ path: stagedPath }) => stagedPath)).toEqual([current.path]);
});

test("a write of the generated files whose record another program holds for a moment still records them", async () => {
  const {
    game,
    pluginsTxt,
    writeGeneratedFilesWith,
    failNext,
    deployedGeneratedFilesRecord,
    destinationsOfDeployedGeneratedFiles,
  } = await makeGameWithUndeployedMod({ declared: { pluginsTxt: "*mod.esp" } });
  failNext(1, "writeFile", QualifiedPath.fromNative(`${deployedGeneratedFilesRecord.path}.tmp`));

  await writeGeneratedFilesWith(await newJournal());

  expect(game.errorNotifications).toEqual([]);
  expect(await destinationsOfDeployedGeneratedFiles()).toEqual([pluginsTxt.path]);
});

test("a deployment through Apply leaves out a mod file where a generated file is written", async () => {
  const {
    deployedPath,
    planAndApplyWith,
    writeGeneratedFilesWith,
    readDeployed,
    destinationsOfNextPlansPreviousLockfile,
  } = await makeGameWithUndeployedMod({ declared: { atModFileDestination: "generated" } });
  await writeGeneratedFilesWith(await newJournal());

  await planAndApplyWith(await newJournal());

  expect(await readDeployed()).toBe("generated");
  expect(await destinationsOfNextPlansPreviousLockfile()).toEqual([toPortablePath(deployedPath)]);
});

test("settling a write of the generated files records every one its run declared, written or already on disk", async () => {
  const {
    game,
    pluginsTxt,
    loadOrderTxt,
    writeGeneratedFilesWith,
    readPluginsTxt,
    destinationsOfDeployedGeneratedFiles,
  } = await makeGameWithUndeployedMod({
    declared: { pluginsTxt: "*mod.esp", loadOrderTxt: "Earlier.esp" },
  });
  const journal = await newJournal();
  // as a kill leaves it: the journal holds the run's steps and nothing after them
  await writeGeneratedFilesWith({
    ...journal,
    append: () => Promise.reject(new Error("killed")),
  });
  expect(await destinationsOfDeployedGeneratedFiles()).toEqual([]);

  await settleLeftoverDeployment(game.api, VortexGameId(game.gameId), {
    journalFile: JOURNAL_FILE,
    journal,
  });

  expect(await readPluginsTxt()).toBe("*mod.esp");
  expect(await destinationsOfDeployedGeneratedFiles()).toEqual([
    pluginsTxt.path,
    loadOrderTxt.path,
  ]);
});

test("settling a run that wrote generated files tells listeners what was written", async () => {
  const { game, pluginsTxt, writeGeneratedFilesWith, listenForWrittenFiles } =
    await makeGameWithUndeployedMod({ declared: { pluginsTxt: "*mod.esp" } });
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
    declared: { pluginsTxt: "*mod.esp" },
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

test("a write of the generated files that can't settle the game's journal fails and leaves them", async () => {
  const { writeGeneratedFilesWith, readPluginsTxt } = await makeGameWithUndeployedMod({
    declared: { pluginsTxt: "*mod.esp" },
  });

  const outcome = await writeGeneratedFilesWith(await unreadableJournal());

  expect(await readPluginsTxt()).toBe("*Earlier.esp");
  expect(outcome).toMatchObject({ status: GeneratedFilesWriteStatus.Failed, allowReport: false });
});

test("a deployment whose manifest another program holds for a moment still saves it and applies", async () => {
  const { game, planAndApplyWith, isModFileDeployed } = await makeGameWithUndeployedMod();
  vi.mocked(saveActivation).mockRejectedValueOnce(makeNodeFileError());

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
    /failed at step 1, ADD .*mod\.esp, .*, and was undone/,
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
    /failed at step 1, REMOVE .*mod\.esp, .*, and was undone/,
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

test("a deployment through Apply reports its progress as it adds the mod's files", async () => {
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

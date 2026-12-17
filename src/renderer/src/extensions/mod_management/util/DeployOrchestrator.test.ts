import { mkdir, rm } from "node:fs/promises";
import * as path from "node:path";

import {
  DestinationState,
  GameStore,
  OperationKind,
  type PlannedDestination,
} from "@nexusmods/mod-pipeline";
import { PlannerComparison, PlannerPlanning, PlannerStage } from "@vortex/nexus-api-v3";
import {
  GameId,
  VortexDeploymentMethodId,
  VortexGameId,
  VortexModId,
  VortexProfileId,
} from "@vortex/shared";
import { QualifiedPath } from "@vortex/shared/filesystem";
import { expect, onTestFinished, vi } from "vitest";

import type * as PlannerPlanEvent from "../../analytics/utils/plannerPlanEvent";
import type * as NexusIntegrationUtil from "../../nexus_integration/util";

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

import {
  makeDeclaredFile,
  makeDeployedFile,
  makeDeploymentFailure,
  makeProfile,
  makeProfileMod,
  makeStagedMod,
} from "../../../test-utils/builders";
import { hashFile, makeResolvableGame } from "../../../test-utils/deployedGame";
import { installInMemoryFS } from "../../../test-utils/fsApi";
import { test } from "../../../test-utils/harnessTest";
import type { IDeployedGameHarness } from "../../../test-utils/harnessTypes";
import { newJournal, unreadableJournal } from "../../../test-utils/journal";
import { makeNexusFileSource } from "../../../test-utils/lockfileBuilders";
import { writeInto } from "../../../test-utils/tempDir";
import { emitPlannerPlanEvent, plannerPlanPayload } from "../../analytics/utils/plannerPlanEvent";
import { addDeploymentFailures } from "../actions/session";
import type { IMod } from "../types/IMod";
import { ApplyStatus } from "./apply/apply";
import type { JournalStorage } from "./apply/journal";
import { clearedDestinationsOf, type DeploymentPlan } from "./deploymentPlan";
import {
  DeployOrchestrator,
  keptPathOfFolder,
  registerDeployOrchestrator,
  type PlannedDeployment,
} from "./DeployOrchestrator";
import { lastPlanOf, PlanRun } from "./lastPlans";
import {
  LockfileContributions,
  contributorOf,
  type IGeneratedFile,
  type LockfileContribution,
  type LockfileContributionCondition,
} from "./lockfileContributions";
import { toPortablePath } from "./resolverInput";
import { ReasonCode } from "./shadowComparison";

/** A game with no mods, and an orchestrator with the contribution `register` adds. */
async function orchestratorWithContribution(
  register: (contributions: LockfileContributions, dataPath: string) => void,
) {
  const game = await makeResolvableGame();
  // a plan reads the manifests from the game's folders on the disk
  await mkdir(game.dataPath, { recursive: true });
  const disk = installInMemoryFS((builder) => {
    builder.dir(QualifiedPath.fromNative(game.dataPath));
    builder.dir(QualifiedPath.fromNative(game.stagingPath));
  });
  onTestFinished(disk.restore);
  const contributions = new LockfileContributions();
  register(contributions, game.dataPath);
  return { game, orchestrator: new DeployOrchestrator(game.api, hashFile, contributions) };
}

test("a deployment's plan leaves out the files contributions declare", async () => {
  const { game, orchestrator } = await orchestratorWithContribution((contributions, dataPath) =>
    contributions.register(
      "plugin-lists",
      () => true,
      () =>
        Promise.resolve([
          makeDeclaredFile({ destinationPath: path.join(dataPath, "plugins.txt") }),
        ]),
    ),
  );

  const planned = await orchestrator.plan(
    VortexProfileId(game.profileId),
    BESIDE_TODAYS_DEPLOYMENT,
  );

  expect(planned?.current.lockfile.files).toEqual([]);
});

test("writing the generated files asks a contribution for the game and its active profile", async () => {
  const generate = vi.fn<LockfileContribution>(() => Promise.resolve<IGeneratedFile[]>([]));
  const condition = vi.fn<LockfileContributionCondition>(() => true);
  const { game, orchestrator } = await orchestratorWithContribution((contributions) =>
    contributions.register("plugin-lists", condition, generate),
  );

  await orchestrator.writeGeneratedFiles(VortexGameId(game.gameId), {
    journal: await newJournal(),
  });

  expect(condition).toHaveBeenCalledWith(expect.anything(), game.gameId);
  expect(generate).toHaveBeenCalledWith(expect.anything(), game.gameId, game.profileId);
  expect(game.errorNotifications).toEqual([]);
});

test("a contribution is named after the extension that registered it", () => {
  expect(contributorOf("C:/extensions/plugin-lists", { name: "Plugin Lists" })).toBe(
    "Plugin Lists",
  );
});

test("a contribution from an extension without a name is named after its path", () => {
  expect(contributorOf("C:/extensions/plugin-lists", {})).toBe("C:/extensions/plugin-lists");
});

const MOD_ID = VortexModId("mod");
const OTHER_MOD_ID = VortexModId("other-mod");

/** How the tests' deployments are planned: beside today's deployment, by hardlink. */
const BESIDE_TODAYS_DEPLOYMENT = {
  planning: PlannerPlanning.BesideDeployment,
  deploymentMethod: VortexDeploymentMethodId("hardlink_activator"),
};

/**
 * A game with one staged mod, mod.esp, enabled and on disk when `enabled`, and `otherMods` staged
 * disabled with their own mod.esp, with an orchestrator following its deployment events.
 */
async function makeGameWithStagedMod(enabled: boolean, otherMods: IMod[] = []) {
  const game = await makeResolvableGame();
  const mod = makeStagedMod(MOD_ID);
  const stagedMods = [mod, ...otherMods];
  const stagedPathOf = (stagedMod: IMod) =>
    path.join(game.stagingPath, stagedMod.installationPath, "mod.esp");
  const deployedPath = path.join(game.dataPath, "mod.esp");
  // the resolver lists staging through window.api.fs and hashes it from the disk, where each mod's
  // copy holds its own path
  for (const stagedMod of stagedMods) {
    await writeInto(game.stagingPath, path.join(stagedMod.installationPath, "mod.esp"));
  }
  // a deployment writes its manifests into the game's folders on the disk
  await mkdir(game.dataPath, { recursive: true });
  const disk = installInMemoryFS((builder) => {
    for (const stagedMod of stagedMods) {
      builder.file(QualifiedPath.fromNative(stagedPathOf(stagedMod)), {
        type: "text",
        data: "mod",
      });
    }
    builder.dir(QualifiedPath.fromNative(game.dataPath));
    if (enabled) {
      builder.file(QualifiedPath.fromNative(deployedPath), { type: "text", data: "mod" });
    }
  });
  onTestFinished(disk.restore);
  game.setState((draft) => {
    draft.persistent.mods[game.gameId] = Object.fromEntries(
      stagedMods.map((stagedMod) => [stagedMod.id, stagedMod]),
    );
    draft.persistent.profiles[game.profileId].modState = Object.fromEntries(
      stagedMods.map((stagedMod) => [
        stagedMod.id,
        makeProfileMod({ enabled: enabled && stagedMod === mod }),
      ]),
    );
  });
  const registeredContributions = new LockfileContributions();
  const hashStagedFile = vi.fn(hashFile);
  const orchestrator = registerDeployOrchestrator(
    game.api,
    registeredContributions,
    hashStagedFile,
  );
  const activeProfileId = VortexProfileId(game.profileId);
  /** Writes `text` to mod.esp's destination, as a deployment or purge outside the plan does. */
  const writeDeployed = (text: string) =>
    disk.fs.writeFile(QualifiedPath.fromNative(deployedPath), new TextEncoder().encode(text));
  /** Plans a profile's deployment, the game's active one by default. */
  const plan = (profileId = activeProfileId) =>
    orchestrator.plan(profileId, BESIDE_TODAYS_DEPLOYMENT);
  /** Finishes a planned deployment as today's deploy does. */
  const finish = async (planned: PlannedDeployment | undefined) => {
    if (planned !== undefined) {
      await orchestrator.deployed(planned);
    }
  };
  /** Deploys a profile as a deployment does: plans, then finishes, giving the plan. */
  const deploy = async (profileId = activeProfileId) => {
    const planned = await plan(profileId);
    await finish(planned);
    return planned?.plan;
  };
  /** Runs a plan through Apply on the game's disk with this journal. */
  const applyPlanned = async (planned: PlannedDeployment | undefined, journal: JournalStorage) => {
    if (planned === undefined) {
      throw new Error("there is no plan to apply");
    }
    const { result } = await orchestrator.apply(
      planned,
      {
        fs: disk.fs,
        journal,
        keptPathOf: keptPathOfFolder(path.join(game.stagingPath, "kept")),
      },
      VortexDeploymentMethodId("hardlink_activator"),
    );
    return result;
  };
  /** Deploys the active profile through Apply on the game's disk: plans, then applies. */
  const applyDeploy = async (journal: JournalStorage) => applyPlanned(await plan(), journal);
  /** Plans a purge of the game's deployment. */
  const planPurge = () => orchestrator.planPurge(VortexGameId(game.gameId));
  /** Purges the game through Apply on its disk: plans the purge, applies it, then finishes. */
  const applyPurge = async (journal: JournalStorage) => {
    const result = await applyPlanned(await planPurge(), journal);
    await game.emitAndAwait("did-purge", activeProfileId);
    return result;
  };
  return {
    game,
    disk,
    deployedPath,
    mod,
    stagedPathOf,
    writeDeployed,
    hashStagedFile,
    plan,
    finish,
    deploy,
    applyDeploy,
    planPurge,
    applyPurge,
  };
}

/** Where a plan says the file of each of its operations of `kind` is staged. */
function stagedPathsOf(
  plan: DeploymentPlan | undefined,
  kind: typeof OperationKind.Add | typeof OperationKind.Remove,
) {
  if (plan === undefined) {
    return [];
  }
  return plan.destinations.flatMap(({ operations }) =>
    operations.flatMap((operation) =>
      "file" in operation && operation.kind === kind
        ? [plan.stagedFiles.pathOf(operation.file)]
        : [],
    ),
  );
}

/** Enables or disables a mod in the game's profile. */
const setModEnabled = (game: IDeployedGameHarness, modId: VortexModId, enabled: boolean) =>
  game.setState((draft) => {
    draft.persistent.profiles[game.profileId].modState[modId].enabled = enabled;
  });

/** Writes the manifest a deployment of `mod`'s mod.esp leaves. */
const saveModManifest = (game: IDeployedGameHarness, mod: IMod) =>
  game.saveManifest(
    [makeDeployedFile({ relPath: "mod.esp", source: mod.installationPath })],
    "hardlink_activator",
  );

/** The log calls with `message`. */
const loggedCalls = (message: string) =>
  vi.mocked(window.api).log.mock.calls.filter((call) => call[1] === message);

/** Each operation of a plan, as its kind and destination. */
const operationsOf = (plan: DeploymentPlan | undefined) =>
  (plan?.destinations ?? []).flatMap(({ destinationPath, operations }) =>
    operations.map(({ kind }) => ({ kind, path: destinationPath })),
  );

test("a deployment's plan says where each file it adds is staged", async () => {
  const { mod, stagedPathOf, deploy } = await makeGameWithStagedMod(true);

  const plan = await deploy();

  expect(stagedPathsOf(plan, OperationKind.Add)).toEqual([toPortablePath(stagedPathOf(mod))]);
});

test("a deployment's plan says where each file it removes is staged", async () => {
  const { game, mod, stagedPathOf, deploy } = await makeGameWithStagedMod(true);
  await saveModManifest(game, mod);
  setModEnabled(game, MOD_ID, false);

  const plan = await deploy();

  expect(stagedPathsOf(plan, OperationKind.Remove)).toEqual([toPortablePath(stagedPathOf(mod))]);
});

test("a destination another mod takes over removes its old mod's copy and adds the new one's", async () => {
  const otherMod = makeStagedMod(OTHER_MOD_ID, {
    rules: [{ type: "after", reference: { id: MOD_ID } }],
  });
  const { game, mod, stagedPathOf, deploy } = await makeGameWithStagedMod(true, [otherMod]);
  await deploy();
  setModEnabled(game, OTHER_MOD_ID, true);

  const plan = await deploy();

  expect(stagedPathsOf(plan, OperationKind.Remove)).toEqual([toPortablePath(stagedPathOf(mod))]);
  expect(stagedPathsOf(plan, OperationKind.Add)).toEqual([toPortablePath(stagedPathOf(otherMod))]);
});

test("a deployment after a mod was deployed on its own plans nothing for that mod", async () => {
  const { game, mod, writeDeployed, deploy } = await makeGameWithStagedMod(false);
  await deploy();

  setModEnabled(game, MOD_ID, true);
  await game.emitAndAwait("will-deploy-single-mod", game.gameId, MOD_ID, true);
  await writeDeployed("mod");
  await saveModManifest(game, mod);

  expect(operationsOf(await deploy())).toEqual([]);
});

test("a deployment after mods were removed plans from the manifests the removal left", async () => {
  const { game, disk, deployedPath, deploy } = await makeGameWithStagedMod(true);
  await deploy();

  await game.emitAndAwait("will-remove-mods", game.gameId, [MOD_ID]);
  await disk.fs.delete(QualifiedPath.fromNative(deployedPath));
  game.setState((draft) => {
    delete draft.persistent.mods[game.gameId][MOD_ID];
  });
  vi.mocked(window.api).log.mockClear();
  await deploy();

  expect(loggedCalls("seeded previous lockfile from manifest")).toHaveLength(1);
});

test("a deployment after one that stopped partway plans from the manifests it left", async () => {
  const { game, mod, writeDeployed, plan, deploy } = await makeGameWithStagedMod(false);
  await deploy();

  setModEnabled(game, MOD_ID, true);
  await plan();
  // the deployment adds the file and saves its manifest, then fails before it finishes
  await writeDeployed("mod");
  await saveModManifest(game, mod);

  expect(operationsOf(await deploy())).toEqual([]);
});

test("a deployment after one that couldn't place a file plans that file again", async () => {
  const { game, deployedPath, mod, plan, finish, deploy } = await makeGameWithStagedMod(true);

  const planned = await plan();
  game.api.store.dispatch(
    addDeploymentFailures(game.gameId, [
      makeDeploymentFailure({
        source: mod.installationPath,
        relPath: "mod.esp",
        outputPath: deployedPath,
      }),
    ]),
  );
  await finish(planned);

  expect(operationsOf(await deploy())).toEqual([
    { kind: OperationKind.Backup, path: toPortablePath(deployedPath) },
    { kind: OperationKind.Add, path: toPortablePath(deployedPath) },
  ]);
});

test("a deployment plans the mods of the profile it deploys, active or not", async () => {
  const { game, deployedPath, deploy } = await makeGameWithStagedMod(true);
  await deploy();
  const otherProfileId = VortexProfileId("profile-2");
  game.setState((draft) => {
    draft.persistent.profiles[otherProfileId] = makeProfile({
      id: otherProfileId,
      gameId: game.gameId,
      modState: { [MOD_ID]: makeProfileMod({ enabled: false }) },
    });
  });

  expect(operationsOf(await deploy(otherProfileId))).toEqual([
    { kind: OperationKind.Remove, path: toPortablePath(deployedPath) },
  ]);
});

test("a deployment after a purge plans from the manifests the purge left", async () => {
  const { game, deployedPath, mod, writeDeployed, deploy } = await makeGameWithStagedMod(true);
  await deploy();
  await saveModManifest(game, mod);

  // the purge puts back the file the deployment backed up
  await writeDeployed("original");
  await game.saveManifest([], "hardlink_activator");
  await game.emitAndAwait("did-purge", game.profileId);

  expect(operationsOf(await deploy())).toEqual([
    { kind: OperationKind.Backup, path: toPortablePath(deployedPath) },
    { kind: OperationKind.Add, path: toPortablePath(deployedPath) },
  ]);
});

test("a deployment after a plan that failed plans from the manifests that deployment left", async () => {
  const { game, mod, writeDeployed, hashStagedFile, plan, finish, deploy } =
    await makeGameWithStagedMod(false);
  await deploy();

  setModEnabled(game, MOD_ID, true);
  hashStagedFile.mockRejectedValueOnce(new Error("the staged file is locked"));
  const planned = await plan();
  // the deployment goes ahead without its plan
  await writeDeployed("mod");
  await saveModManifest(game, mod);
  await finish(planned);

  expect(operationsOf(await deploy())).toEqual([]);
});

test("a staged file is hashed once across deployments", async () => {
  const { hashStagedFile, deploy } = await makeGameWithStagedMod(true);
  await deploy();

  await deploy();

  expect(hashStagedFile).toHaveBeenCalledOnce();
});

test("a staged file is hashed again once it changes", async () => {
  const { disk, mod, stagedPathOf, hashStagedFile, deploy } = await makeGameWithStagedMod(true);
  await deploy();

  await disk.fs.writeFile(
    QualifiedPath.fromNative(stagedPathOf(mod)),
    new TextEncoder().encode("changed mod"),
  );
  await deploy();

  expect(hashStagedFile).toHaveBeenCalledTimes(2);
});

/** The game, figures and report of the first plan run reported. */
const sentReport = () => {
  const [, gameId, figuresOf, report] = vi.mocked(emitPlannerPlanEvent).mock.calls[0];
  return { gameId, figures: figuresOf(), report };
};

test("a plan run reports its figures for its game, without paths", async () => {
  const { game, deployedPath, deploy } = await makeGameWithStagedMod(true);
  vi.mocked(emitPlannerPlanEvent).mockClear();

  await deploy();

  const { gameId, figures, report } = sentReport();
  expect(gameId).toBe(game.gameId);
  expect(report).toMatchObject({
    stage: PlannerStage.Compare,
    failed: false,
    run: { planning: PlannerPlanning.BesideDeployment, deployment_method: "hardlink_activator" },
  });
  expect(figures).toMatchObject({
    // makeResolvableGame's store, whose install carries no ids
    store: "epic",
    first_run: true,
    mods: 1,
    lockfile_files: 1,
    generated_files: 0,
    disk_entries: 1,
    scan_roots: 1,
    operations: { backup: 1, link: 1, unlink: 0 },
    comparison: PlannerComparison.Compared,
  });
  expect(figures.resolve_ms).toBeDefined();
  const sent = JSON.stringify(figures);
  expect(sent).not.toMatch(/[\\/]/);
  expect(sent).not.toContain(QualifiedPath.fromNative(deployedPath).basename);
});

/** The logged results of a comparison with a deployment's manifests, as text. */
const comparisonsLogged = (message: string) => loggedCalls(message).map((call) => String(call[2]));

test("a plan run finds no mismatch with a deployment that wrote the lockfile's files", async () => {
  const { game, mod, deploy } = await makeGameWithStagedMod(true);
  await saveModManifest(game, mod);
  vi.mocked(emitPlannerPlanEvent).mockClear();

  await deploy();

  expect(sentReport().figures.manifest_diff).toMatchObject({ verdict: "pass" });
});

test("a plan run logs its mismatches with a deployment as counts, without paths", async () => {
  const { deploy } = await makeGameWithStagedMod(true);
  vi.mocked(emitPlannerPlanEvent).mockClear();
  vi.mocked(window.api).log.mockClear();

  // the deployment saved no manifest, so its manifests lack the lockfile's one file
  await deploy();

  const lackingOne = { verdict: "fail", counts: { [ReasonCode.MissingFromDeploy]: 1 } };
  expect(sentReport().figures).toMatchObject({
    manifest_diff: lackingOne,
    manifest_entry_diff: lackingOne,
  });
  for (const message of ["shadow comparison", "manifest comparison"]) {
    expect(comparisonsLogged(message)).toHaveLength(1);
    expect(comparisonsLogged(message)[0]).not.toMatch(/[\\/]/);
  }
});

test("a dev build's plan run is kept as its game's last plan, with the destinations that need nothing", async () => {
  vi.stubEnv("NODE_ENV", "development");
  onTestFinished(() => {
    vi.unstubAllEnvs();
  });
  const { game, deployedPath, deploy } = await makeGameWithStagedMod(true);
  await deploy();

  // the second run plans against the first run's lockfile, with nothing changed since
  await deploy();

  expect(lastPlanOf(VortexGameId(game.gameId), PlanRun.Deployment)?.destinations).toMatchObject([
    {
      destinationPath: toPortablePath(deployedPath),
      state: DestinationState.DeployedUnhashed,
      operations: [],
    },
  ]);
});

test("a game discovered from no store plans with an unidentified install", async () => {
  const { game, plan } = await makeGameWithStagedMod(true);
  vi.mocked(emitPlannerPlanEvent).mockClear();
  game.setState((draft) => {
    delete draft.settings.gameMode.discovered[game.gameId].store;
  });

  const planned = await plan();

  expect(planned?.current.lockfile.install).toEqual({ store: GameStore.Unknown });
  expect(planned?.report?.figures).toMatchObject({ store: null, store_scan_failure: null });
});

test("a failed plan run reports the stage that failed with its error", async () => {
  const { game, plan } = await makeGameWithStagedMod(true);
  vi.mocked(emitPlannerPlanEvent).mockClear();
  game.setState((draft) => {
    delete draft.settings.gameMode.discovered[game.gameId].path;
  });

  const planned = await plan();

  expect(planned).toBeUndefined();
  const { figures, report } = sentReport();
  expect(report).toMatchObject({
    stage: PlannerStage.Seed,
    failed: true,
    error: { data: { kind: "planner:game-not-discovered" } },
  });
  expect(figures.operations).toBeUndefined();
});

test("a comparison that can't be made is reported as failed, after the deployment", async () => {
  const { game, plan, finish } = await makeGameWithStagedMod(true);
  const planned = await plan();
  vi.mocked(emitPlannerPlanEvent).mockClear();
  game.setState((draft) => {
    delete draft.settings.gameMode.discovered[game.gameId].path;
  });

  await finish(planned);

  const { figures, report } = sentReport();
  expect(report).toMatchObject({ stage: PlannerStage.Compare, failed: true });
  expect(figures).toMatchObject({
    comparison: PlannerComparison.Failed,
    operations: { backup: 1, link: 1, unlink: 0 },
  });
});

test("a purge plan removes the files a deployment through Apply added", async () => {
  const { game, deployedPath, applyDeploy, planPurge } = await makeGameWithStagedMod(false);
  setModEnabled(game, MOD_ID, true);
  await applyDeploy(await newJournal());

  expect(operationsOf((await planPurge())?.plan)).toEqual([
    { kind: OperationKind.Remove, path: toPortablePath(deployedPath) },
  ]);
});

test("an applied purge plan puts back the game file the deployment backed up", async () => {
  const { disk, deployedPath, writeDeployed, applyDeploy, applyPurge } =
    await makeGameWithStagedMod(true);
  await writeDeployed("original");
  await applyDeploy(await newJournal());

  const result = await applyPurge(await newJournal());

  expect(result.status).toBe(ApplyStatus.Applied);
  const contents = await disk.fs.readFile(QualifiedPath.fromNative(deployedPath));
  expect(new TextDecoder().decode(contents)).toBe("original");
});

test("a deployment after a purge through Apply adds the mod again", async () => {
  const { game, deployedPath, applyDeploy, applyPurge, deploy } =
    await makeGameWithStagedMod(false);
  setModEnabled(game, MOD_ID, true);
  await applyDeploy(await newJournal());
  await applyPurge(await newJournal());

  expect(operationsOf(await deploy())).toEqual([
    { kind: OperationKind.Add, path: toPortablePath(deployedPath) },
  ]);
});

test("a deployment after one Apply ran plans nothing", async () => {
  const { applyDeploy, deploy } = await makeGameWithStagedMod(true);

  const result = await applyDeploy(await newJournal());

  expect(result.status).toBe(ApplyStatus.Applied);
  expect(operationsOf(await deploy())).toEqual([]);
});

test("a deployment Apply ran saves the manifest of the files it deployed", async () => {
  const { game, applyDeploy } = await makeGameWithStagedMod(true);

  await applyDeploy(await newJournal());

  expect(await game.recordedFiles()).toEqual(["mod.esp"]);
});

test("a later session plans nothing after a deployment Apply ran", async () => {
  const { game, applyDeploy } = await makeGameWithStagedMod(true);
  await applyDeploy(await newJournal());

  // a new orchestrator knows no deployed lockfile, as after a restart
  const laterSession = new DeployOrchestrator(game.api, hashFile, new LockfileContributions());
  const planned = await laterSession.plan(
    VortexProfileId(game.profileId),
    BESIDE_TODAYS_DEPLOYMENT,
  );

  expect(operationsOf(planned?.plan)).toEqual([]);
});

test("a deployment after one Apply refused plans from the lockfile deployed before it", async () => {
  const { applyDeploy, deploy } = await makeGameWithStagedMod(true);
  await deploy();

  const result = await applyDeploy(await unreadableJournal());
  vi.mocked(window.api).log.mockClear();
  await deploy();

  expect(result.status).toBe(ApplyStatus.Refused);
  expect(loggedCalls("seeded previous lockfile from manifest")).toHaveLength(0);
});

test("a deployment after one Apply left unfinished seeds its plan from the manifests", async () => {
  const { game, applyDeploy, deploy } = await makeGameWithStagedMod(true);
  // with no game folder on the disk, the run's manifests can't be saved
  await rm(game.dataPath, { recursive: true });

  const result = await applyDeploy(await newJournal());
  vi.mocked(window.api).log.mockClear();
  await deploy();

  expect(result.status).toBe(ApplyStatus.Unfinished);
  expect(loggedCalls("seeded previous lockfile from manifest")).toHaveLength(1);
});

test("only a removed destination already gone from the disk counts as cleared", () => {
  const removed = (state: DestinationState, destinationPath: string): PlannedDestination => ({
    current: undefined,
    previous: makeNexusFileSource({ destinationPath }),
    destinationPath,
    state,
    disk: undefined,
    operations: [],
  });

  expect(
    clearedDestinationsOf([
      removed(DestinationState.RemovedMissing, "/game/Data/gone.esp"),
      removed(DestinationState.Removed, "/game/Data/still-there.esp"),
    ]),
  ).toEqual(["/game/Data/gone.esp"]);
});

test("a deployment Apply ran reports its plan run once, with no comparison with the manifests", async () => {
  const { applyDeploy } = await makeGameWithStagedMod(true);
  vi.mocked(emitPlannerPlanEvent).mockClear();

  await applyDeploy(await newJournal());

  expect(emitPlannerPlanEvent).toHaveBeenCalledTimes(1);
  const { figures, report } = sentReport();
  expect(plannerPlanPayload(GameId(1704), report, figures)).toMatchObject({
    stage: PlannerStage.Apply,
    failure_stage: null,
    apply_status: ApplyStatus.Applied,
    comparison: PlannerComparison.Skipped,
    manifest_diff: null,
  });
});

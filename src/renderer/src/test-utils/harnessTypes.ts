/**
 * Shared types for the test harnesses and revision fixtures. Kept separate from builders.ts (the
 * factory functions) and the *Test.ts fixture modules so both can import the shapes without pulling
 * in each other's runtime code.
 */
import type NexusT from "@nexusmods/nexus-api";
import type { VortexProfileId } from "@vortex/shared";
import type { IParameters } from "@vortex/shared/cli";
import type { WireDownloadCheckpoint } from "@vortex/shared/ipc";
import type { LootAsync } from "loot";
import type { Mock } from "vitest";

import type { MixpanelEvent } from "../extensions/analytics/mixpanel/MixpanelEvents";
import type { ICollectionMod } from "../extensions/collections/types/ICollection";
import type InstallDriver from "../extensions/collections/util/InstallDriver";
import type { IDownload } from "../extensions/download_management/types/IDownload";
import type {
  ILoadOrderGameInfo,
  IRegisteredLoadOrder,
  LoadOrder,
} from "../extensions/file_based_loadorder/types/types";
import type LootInterface from "../extensions/gamebryo_plugin_management/autosort";
import type {
  IPlugin,
  IPlugins,
  IPluginsLoot,
} from "../extensions/gamebryo_plugin_management/types/IPlugins";
import type { IStateWithGamebryo } from "../extensions/gamebryo_plugin_management/types/IStateWithGamebryo";
import type PluginPersistor from "../extensions/gamebryo_plugin_management/util/PluginPersistor";
import type { IGameStored } from "../extensions/gamemode_management/types/IGameStored";
import type { HealthCheckRegistry } from "../extensions/health_check/core/HealthCheckRegistry";
import type { IHistoryEvent } from "../extensions/history_management/types";
import type InstallContext from "../extensions/mod_management/InstallContext";
import type InstallManager from "../extensions/mod_management/InstallManager";
import type { IActiveInstallation } from "../extensions/mod_management/InstallManager";
import type {
  IDeployedFile,
  IDeploymentMethod,
} from "../extensions/mod_management/types/IDeploymentMethod";
import type { IMod, IModRule } from "../extensions/mod_management/types/IMod";
import type { InstallPhaseTracker } from "../extensions/mod_management/util/InstallPhaseTracker";
import type { IValidateKeyDataV2 } from "../extensions/nexus_integration/types/IValidateKeyData";
import type { IProfile } from "../extensions/profile_management/types/IProfile";
import type { IPCDownloadAdapter } from "../IPCDownloadAdapter";
import type {
  CollectionModStatus,
  ICollectionInstallState,
} from "../types/collections/ICollectionInstallSession";
import type { DialogType, IDialogResult } from "../types/IDialog";
import type { IExtensionApi, IRunOptions } from "../types/IExtensionContext";
import type { IHealthCheckResult } from "../types/IHealthCheck";
import type { INotification } from "../types/INotification";
import type { IState } from "../types/IState";

/** A dispatched redux-act action as the harness sees it. */
export interface ITrackedAction {
  type: string;
  payload?: unknown;
}

/** The redux slices a harness test arranges, each a builder-style override. */
export interface IDriverHarnessState {
  // installed mods, keyed by gameId then modId (state.persistent.mods)
  mods: Record<string, Record<string, IMod>>;
  // downloads, keyed by download id (state.persistent.downloads.files)
  downloads: Record<string, IDownload>;
  // profiles, keyed by profile id (state.persistent.profiles)
  profiles: Record<string, IProfile>;
  // the install-tracking slice (state.session.collections)
  session: ICollectionInstallState;
  // games Vortex knows about (state.session.gameMode.known); nxm domains are mapped through these
  knownGames: IGameStored[];
  // extensions offered on the site domain (state.session.extensions.available)
  availableExtensions: Array<{ modId: number }>;
  // the cached membership (state.persistent.nexus.userInfo); undefined models "not fetched yet"
  userInfo: Partial<IValidateKeyDataV2> | undefined;
  // the active profile id (state.settings.profiles.activeProfileId)
  activeProfileId: string | undefined;
  // last active profile per game, keyed by gameId (state.settings.profiles.lastActiveProfile)
  lastActiveProfile: Record<string, string>;
  // staging folder per game, keyed by gameId (state.settings.mods.installPath)
  installPath: Record<string, string>;
  // discovered game folders, keyed by gameId (state.settings.gameMode.discovered)
  discovered: Record<string, { path: string }>;
}

export interface IApiHarness {
  api: IExtensionApi;
  // every dispatched action, batched actions flattened, in order
  dispatched: ITrackedAction[];
  // emit a global event (runs any registered on/onAsync listeners synchronously)
  emit: (event: string, ...args: unknown[]) => void;
  // emit a global event and await what its listeners return, as production emitAndAwait does
  emitAndAwait: (event: string, ...args: unknown[]) => Promise<void>;
  // read the live fake state
  getState: () => IState;
  // mutate the state mid-test (to model churn between events)
  setState: (mutate: (draft: IState) => void) => void;
  // configure what the next showDialog call resolves to
  setNextDialog: (result: IDialogResult) => void;
  // put a modal dialog in the state's dialog queue (state.session.notifications.dialogs), as an
  // open prompt would be. showDialog itself resolves at once and never touches the state.
  openModalDialog: (id?: string) => void;
  // set the FOMOD installer dialog's active instance (state.session.fomod); null closes it
  setFomodDialog: (activeInstanceId: string | null) => void;
  // showDialog calls, recorded in order
  dialogCalls: Array<{ type: DialogType; title: string }>;
  // showErrorNotification calls, recorded in order. allowReport matters: a false here is what
  // keeps the Report button off a failure the user caused or can act on themselves
  errorNotifications: Array<{ title: string; message: unknown; allowReport: boolean | undefined }>;
  // sendNotification calls, recorded in order (full notification, so ids/actions are assertable)
  notifications: INotification[];
  // dismissNotification calls, the notification ids in order
  dismissedNotifications: string[];
  // ext.addToHistory calls, recorded in order
  historyEntries: Array<{ stack: string; entry: IHistoryEvent }>;
  // ext.showHistory calls, recorded in order
  showHistoryCalls: string[];
  // api.runExecutable calls, recorded in order (the call is captured, nothing is spawned)
  runExecutableCalls: Array<{ executable: string; args: string[]; options: IRunOptions }>;
  // configure how a process started through api.runExecutable runs (default: ends at once)
  setRunProcess: (run: (options: IRunOptions) => Promise<void>) => void;
}

export interface IDriverHarness extends IApiHarness {
  // the driver under test, constructed against the fake api
  driver: InstallDriver;
}

/** What a game-scoped harness arranges: an active profile on a game plus its installed mods. */
export interface IGameHarnessOpts {
  // the managed game (defaults to skyrimse); set active + last-active in state
  gameId?: string;
  // the active profile id (defaults to profile-1)
  profileId?: string;
  // the game's installed mods, keyed by modId (state.persistent.mods[gameId])
  mods?: Record<string, IMod>;
  // staging folder per game, keyed by gameId (state.settings.mods.installPath)
  installPath?: Record<string, string>;
  // the game's discovered install folder (state.settings.gameMode.discovered[gameId].path);
  // undiscovered unless set
  gamePath?: string;
  // this Vortex instance's id (state.app.instanceId), which deployment manifests record
  instanceId?: string;
  // the game's configured deployment method (state.settings.mods.activator); none unless set
  activatorId?: string;
  // the game is only a stub: getGame finds it, but no game extension registered it
  stub?: boolean;
}

export interface IDeployedGameHarness extends IGameHarness {
  // writes a file into the default mod type's deploy target and returns its manifest entry
  deployFile: (relPath: string, target?: string) => Promise<IDeployedFile>;
  // saves the default mod type's manifest as written by the given deployment method
  saveManifest: (files: IDeployedFile[], methodId: string) => PromiseLike<unknown>;
  // installs and deploys one plugin per mod over the saved manifest
  deployMods: (method: IDeploymentMethod, modIds: string[]) => Promise<void>;
  // the relPaths the default mod type's manifest lists
  recordedFiles: () => Promise<string[]>;
  isDeployed: (file: IDeployedFile) => boolean;
}

export interface IGameHarness extends IApiHarness {
  gameId: string;
  profileId: string;
  stagingPath: string;
  dataPath?: string;
}

/** What a file-based load order test arranges. */
export type IFbloHarnessOpts = IGameHarnessOpts;

export interface IFbloHarness extends IGameHarness {
  // register a load order for the harness game, as a game extension's registerLoadOrder does
  registerLoadOrder: (overrides?: Partial<ILoadOrderGameInfo>) => IRegisteredLoadOrder;
  // the active profile's load order with that id (its primary when omitted), read back from state
  loadOrder: (loadOrderId?: string) => LoadOrder;
}

/** What a gamebryo plugin-management test arranges. */
export type IGamebryoHarnessOpts = IGameHarnessOpts;

export interface IGamebryoHarness extends IGameHarness {
  // read the live fake state including the gamebryo hives
  getGamebryoState: () => IStateWithGamebryo;
  // read the live session.plugins.pluginList hive
  pluginList: () => IPlugins;
}

/** The LootAsync members autosort drives. */
type DrivenLoot = Pick<
  LootAsync,
  | "clearConditionCache"
  | "close"
  | "getGroupsPath"
  | "getPlugin"
  | "getPluginMetadata"
  | "isClosed"
  | "loadCurrentLoadOrderState"
  | "loadLists"
  | "loadPlugins"
  | "sortPlugins"
>;

/** A controllable stand-in for a LootAsync instance: every member autosort drives as a mock. */
export type IFakeLoot = { [K in keyof DrivenLoot]: Mock<DrivenLoot[K]> } & Pick<
  LootAsync,
  "strayConnections"
>;

/** The plugin persistor's file lifecycle as a controllable fake: every call a mock. */
export type IFakePersistor = {
  [K in "loadFiles" | "disable" | "setKnownPlugins"]: Mock<PluginPersistor[K]>;
};

/** What a LootInterface test arranges on top of the gamebryo harness. */
export interface ILootHarnessOpts extends IGamebryoHarnessOpts {
  // reject the loot construction, leaving the interface with loot undefined
  initError?: Error;
  // the plugin names findInvalidPlugins reports as invalid
  invalidPlugins?: string[];
  // the game's native plugins as lowercase ids, the first being its main master (default: none)
  nativePlugins?: string[];
  // the profile's plugin-management toggle as the mocked gameSupported answers it (default: on);
  // the store's own setting is not consulted in loot suites
  pluginManagement?: boolean;
}

export interface ILootHarness extends IGamebryoHarness {
  // the loot instance the interface holds, arranged per test
  loot: IFakeLoot;
  // the LootInterface under test, constructed against the fake api and awaited through init
  lootInterface: LootInterface;
  // create a real plugin file in dataDir (the sort path stats plugin files) and return its path
  addPluginFile: (name: string) => Promise<string>;
  // seed session.plugins.pluginList, keyed by toPluginId, with a real file per plugin (unless
  // filePath is overridden); a spec is a file name or a name plus IPlugin overrides
  seedPlugins: (specs: Array<string | ({ name: string } & Partial<IPlugin>)>) => Promise<void>;
  // where readLists looks for the game's userlist.yaml (absent unless a test creates it)
  userlistPath: string;
  // the game's Data folder as gameDataPath resolves it; seeded plugin files live here
  dataDir: string;
  // emit autosort-plugins and resolve with the value the sort passed to its callback
  sort: (manual: boolean) => Promise<Error | null>;
  // emit plugin-details for the harness game and resolve with the answered details
  requestDetails: (plugins: string[]) => Promise<IPluginsLoot>;
  // emit restart-helpers, which replaces the loot instance (fire-and-forget in production)
  restartHelpers: () => void;
}

// What a download-adapter test arranges: the single seeded download's fields, an optional stored
// checkpoint, and whether the automation-install setting is on.
export interface IDownloadAdapterOpts {
  download?: Partial<IDownload>;
  checkpoint?: WireDownloadCheckpoint;
  automationInstall?: boolean;
}

export interface IDownloadAdapterHarness extends IApiHarness {
  // the real adapter under test, constructed against the fake api
  adapter: IPCDownloadAdapter;
  // the single seeded download's id
  downloadId: string;
  // the on-disk destination the adapter computes for it (downloadPathForGame + localPath)
  dest: string;
  // the api's global event bus - the adapter registers its start/resume/pause/remove handlers here,
  // so a test drives it with events.emit and observes emitted events with events.on
  events: IExtensionApi["events"];
  // resolves once the mocked downloader.start has run (a restart / fresh transfer began)
  started: { promise: Promise<void>; resolve: () => void };
  // the mocked window.api.downloader IPC seam (main-process boundary; a real fake is impractical)
  start: Mock;
  resume: Mock;
  getStates: Mock;
}

export interface INxmHarness extends IApiHarness {
  // the fake Nexus connection the handler talks to
  nexus: NexusT;
  // the queued free-user download urls, as the FreeUserDLDialog would see them
  freeUserQueue: () => string[];
  // swap the cached membership mid-test, to model a website-side change Vortex hasn't seen
  setUserInfo: (userInfo: Partial<IValidateKeyDataV2> | undefined) => void;
  getDownloadURLs: Mock;
  getCollectionRevisionGraph: Mock;
  getCollectionDownloadLink: Mock;
  getModFiles: Mock;
  getUserInfo: Mock;
}

export interface IInstallContextHarness extends IApiHarness {
  // the real InstallContext under test, constructed against the fake api. A test drives it with
  // startInstallCB/finishInstallCB and observes the per-mod analytics via mixpanelEvents.
  ctx: InstallContext;
  // mixpanel events emitted on the api bus, collected in order
  mixpanelEvents: MixpanelEvent[];
}

export interface IModChangeHarness extends IApiHarness {
  // mods_state_changed / mods_removed events emitted on the api bus, collected in order
  mixpanelEvents: MixpanelEvent[];
}

export interface IInstallManagerHarness extends IApiHarness {
  // the InstallManager under test, constructed against the fake api (its event handlers are wired
  // onto the same bus, so harness.emit drives them)
  manager: InstallManager;
  // the manager's per-collection phase-gating map. The manager keeps it private (the codebase is
  // moving toward #private enforcement), so the harness is the single typed seam that exposes it -
  // suites prime/inspect phase state through this rather than casting the manager per test.
  phaseTracker: InstallPhaseTracker;
}

/**
 * The private InstallManager members phase-engine suites drive directly. Reached through
 * `managerInternals` (builders.ts), the single typed seam for them, so no suite casts the manager
 * itself. `api` is `unknown` here because the harness api is structurally narrower than the real
 * IExtensionApi.
 */
export interface IManagerInternals {
  reQueueDownloadedMods: (
    api: unknown,
    sourceModId: string,
    allMods: unknown[],
    currentPhase: number,
  ) => void;
  checkCollectionPhaseStatus: (
    api: unknown,
    sourceModId: string,
    phase: number,
  ) => { phaseComplete: boolean; needsRequeue: boolean; allMods: unknown[] };
  driveSelectedOptionals: (api: unknown, sourceModId: string) => void;
  enableInstalledSelectedOptionals: (
    api: unknown,
    profile: unknown,
    gameId: string,
    collection: unknown,
  ) => void;
  installDependenciesImpl: (...args: unknown[]) => Promise<void>;
  admitSettledOptionalPhase: (sourceModId: string, api: unknown) => void;
  pollAllPhasesComplete: (api: unknown, sourceModId: string) => Promise<void>;
  doInstallDependencies: (
    api: unknown,
    gameId: string,
    sourceModId: string,
    dependencies: unknown[],
    recommended: boolean,
    silent: boolean,
  ) => Promise<unknown[]>;
  updateRules: (
    api: unknown,
    gameId: string,
    sourceModId: string,
    dependencies: unknown[],
    recommended: boolean,
  ) => Promise<void>;
  withInstructions: (
    api: unknown,
    sourceName: string,
    title: string,
    id: string,
    instructions: string,
    recommendations: boolean,
    cb: () => PromiseLike<unknown>,
  ) => Promise<unknown>;
  startQueuedInstallation: (
    api: unknown,
    dep: unknown,
    downloadId: string,
    gameId: string,
    sourceModId: string,
    recommended: boolean,
    phase: number,
  ) => void;
  maybeAdvancePhase: (sourceModId: string, api: unknown) => void;
  getTerminalModCount: (api: unknown, sourceModId: string) => number;
  // queued dependency installs, keyed by `${sourceModId}:${downloadId}`
  mPendingInstalls: Map<string, unknown>;
  // the per-collection cancel callback the completion poll checks, keyed by collection mod id
  mDependencyInstalls: Record<string, () => void>;
  // running installs, keyed by `${sourceModId}:${downloadId}` (`undefined:<id>` outside a collection)
  mActiveInstalls: Map<string, IActiveInstallation>;
  // the install a queued dependency runs; stubbed to model its outcome
  installModAsync: (...args: unknown[]) => Promise<string>;
}

/** What a profile switch test arranges. */
export interface IProfileSwitchOpts {
  // every profile, across all games
  profiles: IProfile[];
  // the profile active when the test starts
  activeProfileId: string;
  // each game's last active profile, keyed by gameId
  lastActive: Record<string, string>;
  // whether a game has undeployed changes, keyed by gameId
  needToDeploy?: Record<string, boolean>;
  // the game's live settings file, keyed by gameId
  gameSettings?: Record<string, string>;
  // the settings file saved in each profile, keyed by profileId
  savedSettings?: Record<string, string>;
  // the error a profile's deployment fails with, keyed by profileId
  failingDeploys?: Record<VortexProfileId, Error>;
  // what Vortex was launched with; a --game or --profile request announces no startup profile,
  // so the harness doesn't wait for one
  commandLine?: IParameters;
  // where each game was found, over the harness's default install, keyed by gameId
  discovered?: Record<string, { path: string; store?: string }>;
}

export interface IProfileSwitchHarness extends IApiHarness {
  // switch the way the UI does (SET_NEXT_PROFILE) and resolve once the profile is active
  switchTo: (profileId: string) => Promise<void>;
  // resolves on the next profile-did-change, for switches a test triggers some other way
  profileChanged: () => Promise<void>;
  // the profiles deployed since the harness was built, in order
  deployed: string[];
  // the game's live settings file, which a deploy of profile X rewrites to "deployed:X"
  gameSettings: (gameId: string) => Promise<string | undefined>;
  // the settings file saved in a profile
  savedSettings: (profileId: string) => Promise<string | undefined>;
  // messages logged since the harness was built, in order
  loggedMessages: () => string[];
  // remove every file the harness wrote; the profileSwitchTest fixture calls this on teardown
  cleanup: () => Promise<void>;
}

/** What a health-check registry test arranges. */
export interface IHealthCheckHarnessOpts {
  // the game the active profile is on (defaults to skyrimse)
  gameId?: string;
  profileId?: string;
}

/** A check registered by the harness whose body parks until the harness releases it. */
export interface IParkCheckOpts {
  id: string;
  // the registry aborts the run after this many ms
  timeout: number;
  // how long the parked body sleeps between work iterations
  tickMs?: number;
  // whether the body stops on the registry's abort (default true). False models a check that
  // cannot bail out promptly, such as one parked mid-readdir: it keeps working after the run
  // is abandoned.
  respectAbort?: boolean;
}

export interface IParkedCheck {
  id: string;
  // how many times the registry has entered the body
  starts: () => number;
  // how many work iterations the body has completed, which keeps rising for as long as it runs
  ticks: () => number;
  // whether every body started so far has returned. Poll with vi.waitFor, never a fixed sleep:
  // a body leaves its loop on its next tick, at a time no test can pin down under load.
  hasSettled: () => boolean;
}

/** A per-mod check registered by the harness, optionally scoped to one game. */
export interface IModCheckOpts {
  id: string;
  gameId?: string;
}

export interface IHealthCheckHarness extends IApiHarness {
  // the real registry under test, constructed against the fake api
  registry: HealthCheckRegistry;
  // the game the active profile is on, which is what the per-mod runner enumerates mods for
  gameId: string;
  // register a check whose body parks until releaseParked, so a run can hit its timeout with the
  // body still in flight
  parkCheck: (opts: IParkCheckOpts) => IParkedCheck;
  // register an IModHealthCheck, which the registry routes through runPerModCheck
  registerModCheck: (opts: IModCheckOpts) => string;
  // run one registered check, bypassing the result cache
  run: (id: string) => Promise<IHealthCheckResult | undefined>;
  // the result the registry currently holds for a check, as the health-check UI would read it
  resultFor: (id: string) => IHealthCheckResult | undefined;
  // unpark every body and resolve once all have returned; the healthCheckTest fixture awaits
  // this on teardown so no body ticks on into the next test
  releaseParked: () => Promise<void>;
}

/** High-water mark of concurrent operations; `enter`/`leave` bracket each holder's window. */
export interface IConcurrencyProbe {
  enter: () => void;
  leave: () => void;
  peak: () => number;
}

// One member of a collection revision. `tag` is the member's stable identity: keep the same tag
// across two revisions for a kept member, give it a new tag for an update (deterministic tags
// change when the pinned file changes), drop it for a removal, add a new tag for an addition.
export interface IRevisionMemberSpec {
  tag: string;
  version?: string;
  optional?: boolean;
}

// A collection modelled at one revision: the collection mod carrying its member rules (stamped with
// `revisionNumber`), the installed member mods that satisfy those rules (marked
// installedAsDependency, as the install path stamps them), and the manifest entries the update flow
// turns into rules via collectionModToRule.
export interface IRevisionFixture {
  revisionNumber: number;
  collection: IMod;
  rules: IModRule[];
  installed: IMod[];
  manifestMods: ICollectionMod[];
}

export interface ICollectionHarness extends IDriverHarness {
  // start the real driver.start on `rev` with `present` members on disk (defaults to the revision's
  // own installed set; pass the previous revision's set to model an update/downgrade over an
  // existing install). The driver re-attributes the session against what is present.
  installRevision: (rev: IRevisionFixture, present?: IMod[]) => Promise<void>;
  // mimic the active install finishing: mark every tracked member installed, advance the driver to
  // its review step, then proceed past review to close the session - so the next revision can start,
  // the way a real update/downgrade follows a completed install.
  completeActiveInstall: () => Promise<void>;
  // the active session's status for the member carrying this referenceTag
  memberStatus: (tag: string) => CollectionModStatus | undefined;
}

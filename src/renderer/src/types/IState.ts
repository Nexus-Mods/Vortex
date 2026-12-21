import type { EndorsedStatus, ICollection, IRevision } from "@nexusmods/nexus-api";
import type { GameUid, NexusGameDomain, NexusGameId, VortexGameId } from "@vortex/shared";
import type { IParameters } from "@vortex/shared/cli";
import type { DownloadCheckpoint } from "@vortex/shared/download";

import type { ICategoryDictionary } from "@/extensions/category_management/types/ICategoryDictionary";
import type { IDownload } from "@/extensions/download_management/types/IDownload";
import type { IDiscoveryResult } from "@/extensions/gamemode_management/types/IDiscoveryResult";
import type { IGameStored } from "@/extensions/gamemode_management/types/IGameStored";
import type { IHealthCheckPersistentState } from "@/extensions/health_check/reducers/persistent";
import type { IHealthCheckSessionState } from "@/extensions/health_check/reducers/session";
import type { IHistoryPersistent, IHistoryState } from "@/extensions/history_management/reducers";
import type { IMod } from "@/extensions/mod_management/types/IMod";
import type { IProfile } from "@/extensions/profile_management/types/IProfile";
import type { IUpdaterSessionState } from "@/extensions/updater/reducers";

import type { ICollectionInstallState } from "./collections/ICollectionInstallSession";
import type { ExtensionType, IAvailableExtension, IExtension } from "./extensions";
import type { IAttributeState } from "./IAttributeState";
import type { IDialog } from "./IDialog";
import type { INotification } from "./INotification";
import type { VortexInstallType } from "./VortexInstallType";

// re-export these to keep the imports from extensions local
export type { IDownload, IDiscoveryResult, IGameStored, IMod, IProfile };
import type { IDimensions, IPosition, IWindow } from "@vortex/shared/state";
export type { IDimensions, IPosition, IWindow };

/**
 * state regarding all manner of user interaction
 *
 * @export
 * @interface INotificationState
 */
export interface INotificationState {
  notifications: INotification[];
  global_notifications: INotification[];
  dialogs: IDialog[];
}

export type ExtensionLoadFailureException = {
  id: "exception";
  args: {
    message: string;
  };
};

export type ExtensionLoadFailureDependency = {
  id: "dependency";
  args: {
    dependencyId: string;
    version?: string;
  };
};

export type IExtensionLoadFailure =
  | {
      id: "unsupported-api" | "unsupported-version";
    }
  | ExtensionLoadFailureException
  | ExtensionLoadFailureDependency;

export interface IExtensionOptional {
  id: string;
  extensionPath: string;
  args: { [key: string]: any };
}

export interface IProgress {
  text: string;
  percent: number;
}

export interface IRunningTool {
  started: number;
  exclusive: boolean;
  pid: number;
}

export interface IUIBlocker {
  icon: string;
  description: string;
  mayCancel: boolean;
}

/** A purge under way, and how far along it is. */
export interface IPurgeProgress {
  /** The game whose mods are being purged, which need not be the active one. */
  gameId: VortexGameId;
  /** 0-100. */
  percent: number;
  /** What the purge is doing, e.g. "Removing links". */
  text: string;
}

export interface IProgressWithProfile {
  profile?: IProgressProfile;
}

export interface IProgressProfile {
  deploying?: IProgressProfileDeploying;
}

export interface IProgressProfileDeploying {
  percent: number;
  text: string;
}

/**
 * "ephemeral" session state.
 * This state is generated at startup and forgotten at application exit
 *
 * @export
 * @interface ISession
 */
export interface ISession {
  displayGroups: { [id: string]: string };
  overlayOpen: boolean;
  visibleDialog: string;
  mainPage: string;
  secondaryPage: string;
  activity: { [id: string]: string[] };
  progress: {
    [group: string]: { [id: string]: IProgress };
  } & IProgressWithProfile;
  /** Purges under way, by an id each purge makes for itself. */
  purges: { [purgeId: string]: IPurgeProgress };
  settingsPage: string;
  extLoadFailures: { [extId: string]: IExtensionLoadFailure[] };
  toolsRunning: { [exeId: string]: IRunningTool };
  uiBlockers: { [id: string]: IUIBlocker };
  networkConnected: boolean;
  commandLine: IParameters;
  downloadGameFilter: string | null;
}

export interface IRowState {
  selected: boolean;
  highlighted: boolean;
}

export interface ITableState {
  attributes: { [id: string]: IAttributeState };
  rows: { [id: string]: IRowState };
  groupBy?: string;
  filter?: { [id: string]: any };
}

export interface IExtensionState {
  enabled: boolean | "failed";

  /** Set true for extensions pending removal. */
  remove: boolean;

  /** Display name of the extension. */
  name: string;
  /** Human-readable description of the extension. */
  description: string;
  /** Extension author display name. */
  author: string;
  /** File version */
  version: string;

  /** Path to the extension folder on disk. */
  path: string;

  /** True for extensions shipped with Vortex. */
  bundled?: boolean;
  /** Extension type. */
  type?: ExtensionType;
  /** Author provided extension ID from the info.json file. Only relevant for extension dependency check, should never
   * be used directly otherwise.*/
  infoJsonId?: string;

  /** Nexus Mods mod ID for this extension. */
  modId?: number;
  /** Nexus Mods file ID for this specific version of the extension. */
  fileId?: number;
  /** The Nexus Mods game the extension is for, as the extension catalog names it. Game extensions only. */
  nexus?: { gameId: NexusGameId; gameDomain: NexusGameDomain };
  /** Nexus Mods endorsed status of the extension mod page. */
  endorsed: EndorsedStatus;
  /** Set when the user declined linking this unlinked extension to its Nexus Mods page. */
  nexusLinkDeclined?: boolean;
}

/**
 * settings relating to the vortex application itself
 */
export interface IApp {
  instanceId: string;
  version: string;
  appVersion: string;
  extensions: { [id: string]: IExtensionState };
  warnedAdmin: number;
  installType: VortexInstallType;
  /** Whether the updater runs at all. Decided in main, see isUpdaterActive. */
  updaterActive: boolean;
  migrations: string[];
}

/**
 * settings relating to the user (os account) personally
 * even in a multi-user environment
 *
 * @export
 * @interface IUser
 */
export interface IUser {
  multiUser: boolean;
}

export interface ITableStates {
  [id: string]: ITableState;
}

/** What the user pinned to, or took off, one toolbar — keyed by action id. */
export interface IToolbarState {
  pinned: { [actionId: string]: boolean };
}

export interface IToolbarStates {
  [toolbarId: string]: IToolbarState;
}

/** Where the user left each resizable split, keyed by split id: the first pane's share, 0 to 1. */
export interface ISplitStates {
  [splitId: string]: number;
}

export interface IStateDownloads {
  speed: number;
  speedHistory: number[];
  files: { [id: string]: IDownload };
  checkpoints: { [id: string]: DownloadCheckpoint<string> };
}

export interface IDashletSettings {
  enabled: boolean;
  width: number;
  height: number;
}

export interface ISettingsInterface {
  language: string;
  advanced: boolean;
  profilesVisible: boolean;
  desktopNotifications: boolean;
  hideTopLevelCategory: boolean;
  relativeTimes: boolean;
  alwaysCompactHeaders: boolean;
  showGameArt: boolean;
  reduceMotion?: boolean;
  dashboardLayout: string[];
  foregroundDL: boolean;
  dashletSettings: { [dashletId: string]: IDashletSettings };
  usage: { [usageId: string]: boolean };
  tools?: {
    addToolsToTitleBar: boolean;
    order?: { [gameId: string]: string[] };
    pinned?: { [gameId: string]: { [toolId: string]: boolean } };
    // keyed by game id, then tool id: whether the tool's executable was found
    valid?: Record<VortexGameId, { [toolId: string]: boolean }>;
  };
  primaryTool?: { [gameId: string]: string };
  /** The last page chosen on Home and in a game. The spine reopens it, also after a restart. */
  lastPages?: {
    /** The page last chosen on Home. */
    home?: string;
    /** One page across games: switching games keeps it. */
    game?: string;
    /** Each game's own page, from before `game`: read until it's set, kept for older builds. */
    games?: Record<VortexGameId, string>;
  };
  /** The order the user put the spine's games in. Unset until the spine first shows a game. */
  spineGameOrder?: VortexGameId[];
}

export interface ISettingsAutomation {
  deploy: boolean;
  install: boolean;
  enable: boolean;
  start: boolean;
  minimized: boolean;
}

export interface ISettingsProfiles {
  activeProfileId: string;
  nextProfileId: string;
  lastActiveProfile: { [gameId: string]: string };
}

export interface ISettingsGameMode {
  discovered: { [id: string]: IDiscoveryResult };
  searchPaths: string[];
  pickerLayout: "list" | "small" | "large";
  sortManaged: string;
  sortUnmanaged: string;
  sortDetected: string;
  /** Show the experimental-support dialog before managing a Tier 0 game. Treated as on unless false. */
  confirmTierZero?: boolean;
}

export interface ISettingsDownloads {
  minChunkSize: number;
  maxChunks: number;
  maxParallelDownloads: number;
  maxBandwidth: number;
  path: string;
  showDropzone: boolean;
  showGraph: boolean;
  copyOnIFF: boolean;
  collectionsInstallWhileDownloading: boolean;
}

export interface IStatePaths {
  base: string;
  download: string;
  install: string;
}

export type InstallPathMode = "userData" | "suggested";

export interface ISettingsMods {
  installPath: { [gameId: string]: string };
  modlistState: { [id: string]: IAttributeState };
  activator: { [gameId: string]: string };
  installPathMode: InstallPathMode;
  suggestInstallPathDirectory: string;
  showDropzone: boolean;
  confirmPurge: boolean;
  cleanupOnDeploy: boolean;
  installerSandbox: boolean;
  /** Whether the Mods page shows the new table, in beta, rather than the classic one. */
  betaTable: boolean;
}

export interface ISettingsNotification {
  suppress: { [notificationId: string]: boolean };
}

export const UPDATE_CHANNELS = ["stable", "beta", "none"] as const;

type ValuesOf<T extends readonly any[]> = T[number];

export type UpdateChannel = ValuesOf<typeof UPDATE_CHANNELS>;

/**
 * Persisted state may still hold a retired channel: "next" existed for years and was only ever
 * a second name for beta. Anything unrecognised reads as stable rather than being passed on.
 */
export function toUpdateChannel(value: unknown): UpdateChannel {
  return UPDATE_CHANNELS.includes(value as UpdateChannel) ? (value as UpdateChannel) : "stable";
}

export interface ISettingsUpdate {
  channel: UpdateChannel;
}

export interface ISettingsWorkarounds {
  userSymlinks: boolean;
}

export interface ISettings {
  interface: ISettingsInterface;
  automation: ISettingsAutomation;
  gameMode: ISettingsGameMode;
  profiles: ISettingsProfiles;
  window: IWindow;
  downloads: ISettingsDownloads;
  mods: ISettingsMods;
  notifications: ISettingsNotification;
  tables: ITableStates;
  toolbars: IToolbarStates;
  splits: ISplitStates;
  update: ISettingsUpdate;
  workarounds: ISettingsWorkarounds;
}

export interface IStateTransactions {
  transfer: {};
  // keyed by profile id, then by collection mod id: a durable "this profile still needs its
  // plugins sorted/enabled" marker. Set when a collection install begins, cleared only when a
  // plugin sort actually succeeds, so an interrupted install is recovered on the next activation
  // of the profile (deploy then sort). Written by the collections install flow but read/cleared by
  // gamebryo plugin management, so it lives in this cross-extension slice rather than on either
  // extension's own state. The value is the epoch-ms time the marker was queued.
  pendingPluginSort: Record<string, Record<string, number>>;
}

export interface IGameInfoEntry {
  key: string;
  provider: string;
  priority: number;
  expires: number;
  title: string;
  value: any;
  type?: string;
}

export interface ITierZeroGame {
  /** numeric Nexus Mods game id (e.g. 1303) */
  gameId: NexusGameId;
  /** the nexus domain the game is managed under; the synthesized game's id */
  domain: NexusGameDomain;
  name: string;
  storeIDs: {
    steam: string[];
    gog: string[];
    epic: string[];
  };
  manualInstallerPreferences?: IManualInstallerPreferences;
}

/** the user's Manual Installer preferences for one game */
export interface IManualInstallerPreferences {
  /** folder, relative to the game root, mods are installed to by default */
  defaultFolder?: string;
  /** skip the destination dialog when a default folder is set */
  dontAskAgain?: boolean;
}

/**
 * One retirement the catalogue made: `retired` was merged into `current`. Entries are only ever
 * appended, a wrong mapping is fixed by appending a correction.
 */
export interface IGameUidRetirement {
  retired: GameUid;
  current: GameUid;
  /** when Vortex learned of the retirement, ms since epoch */
  recordedAt: number;
}

export interface IStateGameMode {
  gameInfo: {
    [gameId: string]: {
      [key: string]: IGameInfoEntry;
    };
  };

  /**
   * Every uid retirement Vortex has learned of, oldest first. Append-only: stored uids are never
   * rewritten, `currentGameUid` resolves them through this list.
   */
  gameUidHistory: IGameUidRetirement[];

  /** games managed without a game extension, keyed by numeric nexus game id
   * (immutable across domain renames; the entry also carries the domain) */
  tier0: Record<NexusGameId, ITierZeroGame>;
}

export interface IBrowserState {
  url: string;
  instructions: string;
  subscriber: string;
  skippable: boolean;
}

export interface IModTable {
  [gameId: string]: {
    [modId: string]: IMod;
  };
}

export interface IOverlay {
  title: string;
  content?: string; // Text/markdown content
  componentId?: string; // Registry ID for React components
  position: IPosition;
  options?: IOverlayOptions;
}

export interface IOverlayOptions {
  containerTitle?: string;
  showIcon?: boolean;
  className?: string;
  disableCollapse?: boolean;
  id?: string;
  props?: any;
}

export interface IOverlaysState {
  overlays: { [key: string]: IOverlay };
}

/**
 * interface for the top-level state object
 * this should precisely mirror the reducer structure
 *
 * @export
 * @interface IState
 */
/**
 * confidential.account: per-service credentials. Each service's extension declares its own
 * entry by augmenting this interface.
 */
// oxlint-disable-next-line typescript/no-empty-object-type -- filled in by augmentation
export interface IConfidentialAccount {}

/**
 * A cached revision. The cache holds what the API returned for the query that fetched it, so
 * any field may be missing, and the rating may lack `positive`.
 */
export type ICachedRevisionInfo = Partial<Omit<IRevision, "collection" | "rating">> & {
  collection?: Partial<ICollection>;
  rating?: Partial<IRevision["rating"]>;
};

// persistent state owned by the collections extension: the cached collection and
// revision info fetched from the API
export interface ICollectionsPersistentState {
  // keyed by collection id; the cache holds what the API returned, so any field may be missing
  collections: Record<string, { timestamp: number; info: Partial<ICollection> }>;
  // keyed by revision id
  revisions: Record<string, { timestamp: number; info: ICachedRevisionInfo }>;
  // keyed by revision id; queued success votes awaiting submission
  pendingVotes: Record<string, { collectionSlug: string; revisionNumber: number; time: number }>;
}

export interface ISessionState {
  base: ISession;
  collections: ICollectionInstallState;
  discovery: IDiscoveryState;
  notifications: INotificationState;
  browser: IBrowserState;
  history: IHistoryState;
  overlays: IOverlaysState;
  healthCheck: IHealthCheckSessionState;
  updater: IUpdaterSessionState;
}

export interface IPersistentState {
  profiles: { [profileId: string]: IProfile };
  mods: IModTable;
  downloads: IStateDownloads;
  collections: ICollectionsPersistentState;
  categories: { [gameId: string]: ICategoryDictionary };
  gameMode: IStateGameMode;
  deployment: {
    needToDeploy: { [gameId: string]: boolean };
    /** Games whose mods were purged and haven't been deployed since. */
    purged: { [gameId: string]: boolean };
    deploymentCounter: { [gameId: string]: number };
  };
  transactions: IStateTransactions;
  history: IHistoryPersistent;
  healthCheck: IHealthCheckPersistentState;
}

export interface IState {
  app: IApp;
  user: IUser;
  confidential: {
    account: IConfidentialAccount;
  };
  session: ISessionState;
  settings: ISettings;
  persistent: IPersistentState;
}

export interface IDiscoveryPhase {
  progress: number;
  directory: string;
}

/**
 * state of the (lengthy) gamemode discovery
 *
 * @export
 * @interface IDiscoveryState
 */
export interface IDiscoveryState {
  running: boolean;
  phases: { [id: number]: IDiscoveryPhase };
}

/**
 * gamemode-related application settings
 *
 * @export
 * @interface ISettings
 */
export interface IGameModeSettings {}

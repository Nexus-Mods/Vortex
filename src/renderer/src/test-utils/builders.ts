/**
 * Shared test-data builders for collection install/session tests.
 *
 * These consolidate the per-file factories that had been copy-pasted across the
 * install-session suites (collectionInstallTracking, collectionInstallSession,
 * itemRows, ...). Each builder returns a fully-valid object with sensible defaults
 * and accepts a partial override - the Test Data Builder pattern - so a test only
 * states the fields it cares about.
 *
 * The data builders (makeMod, makeRule, makeReference, makeSession, ...) are deliberately PLAIN
 * FUNCTIONS, not vitest fixtures (test.extend). They are stateless, deterministic, and allocate
 * nothing that needs teardown, and their whole value is the partial-override args - wrapping them
 * as fixtures would only add indirection and lose that ergonomics. Fixtures earn their keep for
 * per-test setup/teardown + laziness, which here applies only to the STATEFUL harness below
 * (makeApiHarness / makeDriverHarness register a fake game in a worker-global registry that must
 * be cleared between tests); that lifecycle is wrapped by the harnessTest / driverTest fixtures,
 * not by these builders.
 *
 * Test-only: nothing in the production tree imports this module.
 */
import { EventEmitter } from "events";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import * as os from "os";
import * as path from "path";

import type { IFileInfo, IPreference, IUserInfo } from "@nexusmods/nexus-api";
import type NexusT from "@nexusmods/nexus-api";
import type { components as V3Components } from "@vortex/nexus-api-v3";
import {
  VortexGameId,
  type VortexModId,
  VortexModStagingFolder,
  VortexProfileId,
} from "@vortex/shared";
import type { WireDownloadCheckpoint, WireResolvedResource } from "@vortex/shared/ipc";
import type { Api, DownloaderApi } from "@vortex/shared/preload";
import type { LootAsync, PluginInterface, PluginMetadata, Vertex } from "loot";
import { applyMiddleware, createStore, type Middleware } from "redux";
import { batch } from "redux-act";
import thunkMiddleware from "redux-thunk";
import { onTestFinished, vi } from "vitest";

import type { MixpanelEvent } from "../extensions/analytics/mixpanel/MixpanelEvents";
import type { ICategory } from "../extensions/category_management/types/ICategoryDictionary";
import { MOD_TYPE } from "../extensions/collections/constants";
import type { ICollectionItemRow } from "../extensions/collections/installSession/itemRows";
import type {
  ICollectionMod,
  ICollectionModRule,
} from "../extensions/collections/types/ICollection";
import type InstallDriver from "../extensions/collections/util/InstallDriver";
import { stateReducer as downloadStateReducer } from "../extensions/download_management/reducers/state";
import { downloadPathForGame } from "../extensions/download_management/selectors";
import type { IDownload, IModInfo } from "../extensions/download_management/types/IDownload";
import { resolveEntry } from "../extensions/file_based_loadorder/registry";
import type {
  ILoadOrderEntry,
  ILoadOrderGameInfo,
  IRegisteredLoadOrder,
  IValidationResult,
  LoadOrder,
} from "../extensions/file_based_loadorder/types/types";
import type { IESPFile } from "../extensions/gamebryo_plugin_management/types/IESPFile";
import type {
  IPlugin,
  IPluginCombined,
  IPluginLoot,
} from "../extensions/gamebryo_plugin_management/types/IPlugins";
import type PluginPersistor from "../extensions/gamebryo_plugin_management/util/PluginPersistor";
import toPluginId from "../extensions/gamebryo_plugin_management/util/toPluginId";
import type { IGameStub } from "../extensions/gamemode_management/GameModeManager";
import type { IDiscoveryResult } from "../extensions/gamemode_management/types/IDiscoveryResult";
import type { IGameStored } from "../extensions/gamemode_management/types/IGameStored";
import { getGame } from "../extensions/gamemode_management/util/getGame";
import {
  getModTypeExtensions,
  registerModType,
} from "../extensions/gamemode_management/util/modTypeExtensions";
import type { InstallRecord } from "../extensions/gamemode_management/util/store_install/storeInstall";
import type { IExtensionContextEx } from "../extensions/hardlink_activator";
import type { HealthCheckRegistry } from "../extensions/health_check/core/HealthCheckRegistry";
import type {
  HealthCheckId,
  IModFileInfo,
  IModRequirementExt,
} from "../extensions/health_check/types";
import { ModFileCategory } from "../extensions/health_check/types";
import type { IHistoryEvent } from "../extensions/history_management/types";
import { setDeploymentNecessary } from "../extensions/mod_management/actions/deployment";
import type InstallContext from "../extensions/mod_management/InstallContext";
import type InstallManager from "../extensions/mod_management/InstallManager";
import { deploymentReducer } from "../extensions/mod_management/reducers/deployment";
import { modsReducer } from "../extensions/mod_management/reducers/mods";
import type {
  IDeployedFile,
  IDeploymentMethod,
  IFileChange,
} from "../extensions/mod_management/types/IDeploymentMethod";
import type { IDeployOptions } from "../extensions/mod_management/types/IDeployOptions";
import type {
  IChoiceType,
  IFileListItem,
  IMod,
  IModPatches,
  IModReference,
  IModRule,
} from "../extensions/mod_management/types/IMod";
import {
  getAllActivators,
  registerDeploymentMethod,
} from "../extensions/mod_management/util/deploymentMethods";
import type { InstallPhaseTracker } from "../extensions/mod_management/util/InstallPhaseTracker";
import type { IGeneratedFile } from "../extensions/mod_management/util/lockfileContributions";
import type { IModRow } from "../extensions/mod_management/util/mods_table_views/modsTableViews";
import type { IModLookupInfo } from "../extensions/mod_management/util/testModReference";
import { accountReducer as nexusAccountReducer } from "../extensions/nexus_integration/reducers/account";
import { persistentReducer as nexusPersistentReducer } from "../extensions/nexus_integration/reducers/persistent";
import { sessionReducer as nexusSessionReducer } from "../extensions/nexus_integration/reducers/session";
import type { IValidateKeyDataV2 } from "../extensions/nexus_integration/types/IValidateKeyData";
import { MEMBERSHIP_ROLE, transformUserInfoFromApi } from "../extensions/nexus_integration/util";
import type { ArchiveManifestFile } from "../extensions/nexus_integration/util_v3/archiveManifests";
import { setNextProfile } from "../extensions/profile_management/actions/settings";
import { settingsReducer as profileSettingsReducer } from "../extensions/profile_management/reducers/settings";
import type { IProfile, IProfileMod } from "../extensions/profile_management/types/IProfile";
import { profilePath } from "../extensions/profile_management/util/manage";
import type { IPCDownloadAdapter } from "../IPCDownloadAdapter";
import trackingReducer from "../reducers/collectionInstallTracking";
import { addToTree, Decision, deriveReducer } from "../reducers/index";
import { sessionReducer } from "../reducers/session";
import ReduxWatcher from "../store/ReduxWatcher";
import type {
  CollectionModStatus,
  ICollectionInstallSession,
  ICollectionInstallState,
  ICollectionModInstallInfo,
} from "../types/collections/ICollectionInstallSession";
import type { IAvailableExtension, IExtensionReducer } from "../types/extensions";
import type { DialogActions, DialogType, IDialogContent, IDialogResult } from "../types/IDialog";
import type { IDiscoveredTool } from "../types/IDiscoveredTool";
import type {
  IExtensionApi,
  IExtensionContext,
  IRunOptions,
  IStateVerifier,
} from "../types/IExtensionContext";
import type { IGame } from "../types/IGame";
import type { IHealthCheckResult, IModCheckContext, IModHealthCheck } from "../types/IHealthCheck";
import {
  HealthCheckCategory,
  HealthCheckSeverity,
  HealthCheckTrigger,
} from "../types/IHealthCheck";
import type { INotification } from "../types/INotification";
import type { IExtensionState, IState } from "../types/IState";
import local from "../util/local";
import type { IStarterInfo } from "../util/StarterInfo";
import type {
  IApiHarness,
  IConcurrencyProbe,
  IDownloadAdapterHarness,
  IDownloadAdapterOpts,
  IDriverHarness,
  IDriverHarnessState,
  IFakeLoot,
  IFakePersistor,
  IGameHarness,
  IGameHarnessOpts,
  IHealthCheckHarness,
  IHealthCheckHarnessOpts,
  IInstallContextHarness,
  IInstallManagerHarness,
  IManagerInternals,
  IModCheckOpts,
  IModChangeHarness,
  INxmHarness,
  IParkCheckOpts,
  IParkedCheck,
  IProfileSwitchHarness,
  IProfileSwitchOpts,
  IRevisionFixture,
  IRevisionMemberSpec,
  ITrackedAction,
} from "./harnessTypes";

export function makeReference(overrides: Partial<IModReference> = {}): IModReference {
  return { tag: "ref-tag", ...overrides };
}

// a repo-pinned EXACT reference (no fuzzy versionMatch): its stable identity is the pinned file's
// fileMD5
export function makeExactRef(overrides: Partial<IModReference> = {}): IModReference {
  return makeReference({
    repo: { repository: "nexus", gameId: "skyrimse", modId: "100", fileId: "5" },
    fileMD5: "abc123",
    ...overrides,
  });
}

// a fuzzy-version (prefers/latest) reference: it resolves to a varying file across versions, so
// its stable identity is the mod page (repo.modId) rather than the version-specific fileMD5
export function makeFuzzyRef(overrides: Partial<IModReference> = {}): IModReference {
  return makeExactRef({ versionMatch: "*", ...overrides });
}

export function makeRule(overrides: Partial<IModRule> = {}): IModRule {
  return {
    type: "requires",
    reference: { tag: "ref-tag" },
    ...overrides,
  };
}

// A collection rule whose source and reference are both references (before/after/conflicts/...).
// Distinct from makeRule, which builds an IModRule.
export function makeCollectionModRule(
  overrides: Partial<ICollectionModRule> = {},
): ICollectionModRule {
  return {
    source: makeReference(),
    type: "after",
    reference: makeReference(),
    ...overrides,
  };
}

export function makeCategory(overrides: Partial<ICategory> = {}): ICategory {
  return { name: "Category", parentCategory: undefined, order: 0, ...overrides };
}

export function makeMod(overrides: Partial<IMod> = {}): IMod {
  return {
    id: "mod-1",
    state: "installed",
    type: "",
    installationPath: "mods/mod-1",
    attributes: {},
    ...overrides,
  };
}

/** A Mods table row for a mod: on as the mod says, idle, with no other versions or actions. */
export function makeModRow(mod: IModRow["mod"], overrides: Partial<IModRow> = {}): IModRow {
  return {
    mod,
    name: mod.id,
    enabled: !!mod.enabled,
    changing: false,
    alternatives: undefined,
    ...overrides,
  };
}

/** Skyrim SE's Steam install as the store scan reads it. */
export function makeSteamInstallRecord(overrides: Partial<InstallRecord> = {}): InstallRecord {
  return {
    storeId: "steam",
    install: {
      app_id: 489830,
      build_id: 15218373,
      branch: null,
      language: "english",
      mounted_language: "english",
      state_flags: 4,
      target_build_id: 15218373,
      depots: [{ depot_id: 489833, manifest_id: "1914580699073641964", dlc_app_id: null }],
      shared_depots: [],
    },
    failureReason: null,
    ...overrides,
  };
}

/** A file version as the v3 mod-file-versions batch endpoint returns it. */
export function makeModFileVersionDetail(
  overrides: Partial<V3Components["schemas"]["ModFileVersionDetail"]> = {},
): V3Components["schemas"]["ModFileVersionDetail"] {
  return {
    id: "7318624307791",
    mod_id: "7318624284988",
    mod_file_id: "4212580",
    name: "SkyUI_5_2_SE",
    version: "5.2SE",
    position: "1.0",
    manifest_url: "https://mod-file-manifests.test/10/91/b1/skyui",
    ...overrides,
  };
}

/** A file entry of a Nexus archive's manifest. */
export function makeArchiveManifestFile(
  overrides: Partial<ArchiveManifestFile> = {},
): ArchiveManifestFile {
  return {
    file_path: "SkyUI_SE.esp",
    file_size: 2388,
    file_hashes: { MD5: "b65a92135fb46c4bf17b8faa2f80089c" },
    ...overrides,
  };
}

/** A plugins.txt as a lockfile contribution declares it. */
export function makeDeclaredFile(overrides: Partial<IGeneratedFile> = {}): IGeneratedFile {
  return {
    destinationPath: "/fixture-root/appdata/Skyrim Special Edition/plugins.txt",
    content: Buffer.from("# Automatically generated by Vortex\r\n*SkyUI_SE.esp\r\n", "latin1"),
    ...overrides,
  };
}

/** A mod staged in the folder Vortex names after its id. */
export function makeStagedMod(modId: VortexModId, overrides: Partial<IMod> = {}): IMod {
  return makeMod({ id: modId, installationPath: VortexModStagingFolder(modId), ...overrides });
}

/** A file change as a deployment method's externalChanges reports it. */
export function makeFileChange(overrides: Partial<IFileChange> = {}): IFileChange {
  return {
    filePath: "plugin.esp",
    source: "mod-1",
    sourceTime: new Date(0),
    destTime: new Date(0),
    changeType: "refchange",
    ...overrides,
  };
}

/** A file of a deployment manifest: a mod's file deployed straight into the mod type's folder. */
export function makeDeployedFile(overrides: Partial<IDeployedFile> = {}): IDeployedFile {
  return {
    relPath: "plugin.esp",
    source: "mod-1",
    time: 1,
    ...overrides,
  };
}

/** A deployment method that supports every game and whose purge steps do nothing. */
export function makeDeploymentMethod(
  overrides: Partial<IDeploymentMethod> = {},
): IDeploymentMethod {
  return {
    id: "test-method",
    name: "Test Deployment",
    priority: 1,
    isFallbackPurgeSafe: true,
    isSupported: () => undefined,
    prePurge: () => Promise.resolve(),
    purge: () => Promise.resolve(),
    postPurge: () => Promise.resolve(),
    ...overrides,
  } as IDeploymentMethod;
}

/** A game with no deploy skip patterns. */
export function makeBlacklistGame(): IGame {
  return { details: {} } as unknown as IGame;
}

/** The deployment method an extension's init registers, bound to the api. */
export function makeRealDeploymentMethod(
  api: IExtensionApi,
  init: (context: IExtensionContextEx) => boolean,
): IDeploymentMethod {
  let method: IDeploymentMethod;
  const context: Partial<IExtensionContextEx> = {
    api,
    registerDeploymentMethod: (registered: IDeploymentMethod) => {
      method = registered;
    },
  };
  init(context as IExtensionContextEx);
  return method;
}

/** Removes `entry` from `registry` if present. */
function unregister<T>(registry: T[], entry: T): void {
  const index = registry.indexOf(entry);
  if (index >= 0) {
    registry.splice(index, 1);
  }
}

/** Registers a deployment method for the current test. */
export function registerTestDeploymentMethod(method: IDeploymentMethod): void {
  registerDeploymentMethod(method);
  onTestFinished(() => unregister(getAllActivators(), method));
}

/** Registers a mod type deploying to `deployPath` for the current test. */
export function registerTestModType(typeId: string, deployPath: string): void {
  registerModType(
    typeId,
    50,
    () => true,
    () => deployPath,
    vi.fn(),
  );
  const registered = getModTypeExtensions();
  const modType = registered[registered.length - 1];
  onTestFinished(() => unregister(getModTypeExtensions(), modType));
}

/**
 * A collection as it appears in persistent.mods: the container mod carrying the published
 * collection's slug and revision, with one rule per member. Pass `rules` to give it members.
 */
export function makeInstalledCollection(overrides: Partial<IMod> = {}): IMod {
  return makeMod({
    id: "collection-1",
    type: MOD_TYPE,
    attributes: { collectionSlug: "slug-1", revisionNumber: 1 },
    ...overrides,
  });
}

export function makePlugin(overrides: Partial<IPlugin> = {}): IPlugin {
  return {
    filePath: path.join(os.tmpdir(), "vortex-test-plugins", "One.esp"),
    isNative: false,
    deployed: true,
    ...overrides,
  };
}

/** A plugin row as the plugins table sees it: file, load order, header and LOOT data combined. */
export function makePluginCombined(overrides: Partial<IPluginCombined> = {}): IPluginCombined {
  const name = overrides.name ?? "One.esp";
  return {
    ...makePlugin(),
    ...makePluginLoot(),
    id: toPluginId(name),
    name,
    modIndex: 0,
    enabled: true,
    loadOrder: 0,
    isMaster: false,
    isLight: false,
    isMedium: false,
    isBlueprint: false,
    parseFailed: false,
    masterList: [],
    author: "",
    description: "",
    revision: 0,
    ...overrides,
  };
}

/** LOOT's masterlist/userlist metadata answer for a plugin (getPluginMetadata). */
export function makePluginMetadata(overrides: Partial<PluginMetadata> = {}): PluginMetadata {
  return {
    name: "One.esp",
    group: "",
    messages: [],
    tags: [],
    cleanInfo: [],
    dirtyInfo: [],
    incompatibilities: [],
    loadAfterFiles: [],
    locations: [],
    requirements: [],
    ...overrides,
  };
}

/** LOOT's loaded-plugin answer (getPlugin), as read after a loadPlugins pass. */
export function makeLootPluginInterface(overrides: Partial<PluginInterface> = {}): PluginInterface {
  return {
    name: "One.esp",
    version: "",
    headerVersion: null,
    masters: [],
    bashTags: [],
    crc: 0,
    isMaster: false,
    isLightPlugin: false,
    isValidAsLightPlugin: false,
    IsMediumPlugin: false,
    IsValidAsMediumPlugin: false,
    IsUpdatePlugin: false,
    IsValidAsUpdatePlugin: false,
    IsBlueprintPlugin: false,
    isEmpty: false,
    loadsArchive: false,
    ...overrides,
  };
}

/**
 * The loot answers denormalised onto one plugin (IPluginLoot). Defaults to the empty shape
 * autosort answers for a plugin loot knows nothing about.
 */
export function makePluginLoot(overrides: Partial<IPluginLoot> = {}): IPluginLoot {
  return {
    messages: [],
    currentTags: [],
    suggestedTags: [],
    cleanliness: [],
    dirtyness: [],
    group: undefined,
    isValidAsLightPlugin: false,
    loadsArchive: false,
    isEmpty: false,
    incompatibilities: [],
    requirements: [],
    version: "",
    ...overrides,
  };
}

/** A plugin's parsed TES4 header as parseESPFile hands it out: a plain .esp with no masters. */
export function makeESPFile(overrides: Partial<IESPFile> = {}): IESPFile {
  return {
    isMaster: false,
    isLight: false,
    isMedium: false,
    isDummy: false,
    isBlueprint: false,
    author: "",
    description: "",
    masterList: [],
    revision: 0,
    ...overrides,
  };
}

/** A fake loot instance: open, every call succeeding, sort echoing its input. */
export function makeFakeLoot(overrides: Partial<IFakeLoot> = {}): IFakeLoot {
  return {
    clearConditionCache: vi.fn<LootAsync["clearConditionCache"]>(() => Promise.resolve()),
    close: vi.fn<LootAsync["close"]>(),
    getGroupsPath: vi.fn<LootAsync["getGroupsPath"]>(() => Promise.resolve<Vertex[]>([])),
    getPlugin: vi.fn<LootAsync["getPlugin"]>(() => Promise.resolve(undefined)),
    getPluginMetadata: vi.fn<LootAsync["getPluginMetadata"]>(() => Promise.resolve(undefined)),
    isClosed: vi.fn<LootAsync["isClosed"]>(() => false),
    loadCurrentLoadOrderState: vi.fn<LootAsync["loadCurrentLoadOrderState"]>(() =>
      Promise.resolve(),
    ),
    loadLists: vi.fn<LootAsync["loadLists"]>(() => Promise.resolve()),
    loadPlugins: vi.fn<LootAsync["loadPlugins"]>(() => Promise.resolve()),
    sortPlugins: vi.fn<LootAsync["sortPlugins"]>((pluginNames) =>
      Promise.resolve([...pluginNames]),
    ),
    strayConnections: 0,
    ...overrides,
  };
}

/** A fake plugin persistor: loads and disables at once, remembers nothing. */
export function makeFakePersistor(overrides: Partial<IFakePersistor> = {}): IFakePersistor {
  return {
    loadFiles: vi.fn<PluginPersistor["loadFiles"]>(() => Promise.resolve()),
    disable: vi.fn<PluginPersistor["disable"]>(() => Promise.resolve()),
    setKnownPlugins: vi.fn<PluginPersistor["setKnownPlugins"]>(),
    ...overrides,
  };
}

export function makeDownload(overrides: Partial<IDownload> = {}): IDownload {
  return {
    id: "dl-1",
    state: "started",
    urls: [],
    game: ["skyrimse"],
    modInfo: {},
    startTime: 0,
    fileTime: 0,
    size: 0,
    received: 0,
    verified: 0,
    ...overrides,
  };
}

export function makeFileInfo(overrides: Partial<IFileInfo> = {}): IFileInfo {
  return {
    file_id: 1,
    category_id: 1,
    category_name: "MAIN",
    changelog_html: "",
    content_preview_link: "",
    name: "file",
    description: "",
    version: "1.0.0",
    size: 0,
    size_kb: 0,
    file_name: "file.7z",
    uploaded_timestamp: 0,
    uploaded_time: "",
    mod_version: "1.0.0",
    external_virus_scan_url: "",
    is_primary: true,
    ...overrides,
  };
}

/**
 * A user as the Nexus api returns it, before transformUserInfoFromApi folds the membership roles
 * into the flags Vortex stores.
 */
export function makeApiUserInfo(
  overrides: { premium?: boolean; supporter?: boolean; lifetime?: boolean } = {},
): IUserInfo & { preferences: IPreference } {
  const roles: string[] = [];
  if (overrides.premium ?? true) {
    roles.push(MEMBERSHIP_ROLE.premium);
  }
  if (overrides.supporter) {
    roles.push(MEMBERSHIP_ROLE.supporter);
  }
  if (overrides.lifetime) {
    roles.push(MEMBERSHIP_ROLE.lifetime);
  }
  return {
    sub: "7",
    name: "test-user",
    email: "test@example.com",
    avatar: "https://example.com/avatar.png",
    membership_roles: roles,
    preferences: {},
  } as IUserInfo & { preferences: IPreference };
}

/**
 * The same user as the state holds it, run through the real transform so the stored shape can
 * never drift from what the api answer actually folds down to.
 */
export function makeUserInfo(overrides: Partial<IValidateKeyDataV2> = {}): IValidateKeyDataV2 {
  return { ...transformUserInfoFromApi(makeApiUserInfo()), ...overrides };
}

/** One file of a mod on Nexus, as the health check denormalises it onto a requirement. */
export function makeModFileInfo(overrides: Partial<IModFileInfo> = {}): IModFileInfo {
  return {
    fileId: 500,
    modId: 100,
    gameId: "skyrimspecialedition",
    name: "Required Mod",
    version: "1.0.0",
    category: ModFileCategory.Main,
    ...overrides,
  } as IModFileInfo;
}

/** A mod the health check found another mod depends on. */
export function makeModRequirement(
  overrides: Partial<IModRequirementExt> = {},
): IModRequirementExt {
  return {
    uid: "requirement-1",
    modId: 100,
    gameId: "skyrimspecialedition",
    modName: "Required Mod",
    requiredBy: { modId: "requiring-mod", modName: "Requiring Mod" },
    mainFile: makeModFileInfo(),
    ...overrides,
  } as IModRequirementExt;
}

export function makeProfileMod(overrides: Partial<IProfileMod> = {}): IProfileMod {
  return { enabled: true, enabledTime: 0, ...overrides };
}

export function makeProfile(overrides: Partial<IProfile> = {}): IProfile {
  return {
    id: "profile-1",
    gameId: "skyrimse",
    name: "Profile",
    modState: {},
    lastActivated: 0,
    ...overrides,
  };
}

// A silent state verifier for a required object, filling it in as an empty one when missing.
export function makeSilentVerifier(overrides: Partial<IStateVerifier> = {}): IStateVerifier {
  return {
    description: () => "value missing",
    type: "object",
    required: true,
    silent: true,
    repair: () => ({}),
    ...overrides,
  };
}

// A launch target as StarterInfo.run receives it. Defaults to the skyrimse game exe (isGame),
// launched directly (no store); override isGame/store/defaultPrimary to model store/tool/SE launches.
export function makeStarterInfo(overrides: Partial<IStarterInfo> = {}): IStarterInfo {
  return {
    id: "skyrimse",
    gameId: "skyrimse",
    isGame: true,
    iconOutPath: "",
    name: "Skyrim Special Edition",
    exePath: "C:/games/skyrimse/SkyrimSE.exe",
    commandLine: [],
    workingDirectory: "",
    exclusive: false,
    detach: true,
    shell: false,
    store: "",
    environment: {},
    extensionPath: "",
    logoName: "",
    ...overrides,
  };
}

// A cached game entry. Defaults to skyrimse with its nexus page id under `details`, so
// convertGameIdReverse resolves "skyrimspecialedition" to "skyrimse" through this entry rather
// than its hardcoded fallback.
export function makeGameStored(overrides: Partial<IGameStored> = {}): IGameStored {
  return {
    id: "skyrimse",
    name: "Skyrim Special Edition",
    requiredFiles: [],
    executable: "SkyrimSE.exe",
    details: { nexusPageId: "skyrimspecialedition" },
    ...overrides,
  };
}

// A game extension as GameModeManager and the getGame() registry hold it.
export function makeGame(overrides: Partial<IGame> = {}): IGame {
  const id = overrides.id ?? VortexGameId("skyrimse");
  return {
    id,
    name: id,
    requiredFiles: [],
    queryModPath: () => "mods",
    executable: () => `${id}.exe`,
    supportedTools: [],
    ...overrides,
  };
}

// A tool as discovery reports it and settings.gameMode.discovered stores it.
export function makeDiscoveredTool(overrides: Partial<IDiscoveredTool> = {}): IDiscoveredTool {
  return {
    id: "toolId1",
    name: "Tool",
    executable: () => "tool.exe",
    requiredFiles: [],
    path: "",
    hidden: false,
    custom: false,
    ...overrides,
  };
}

export function makeLookup(overrides: Partial<IModLookupInfo> = {}): IModLookupInfo {
  return { fileMD5: "", fileSizeBytes: 0, fileName: "", version: "", ...overrides };
}

export function makeModInstallInfo(
  overrides: Partial<ICollectionModInstallInfo> = {},
): ICollectionModInstallInfo {
  return {
    rule: makeRule(),
    status: "pending",
    type: "requires",
    ...overrides,
  };
}

/**
 * A collection page table row: an installed mod (or a stub for one that isn't installed yet)
 * plus the rule that pulled it in and its collection status. `state` is dropped because a row
 * reports its lifecycle through `status`, not through the IMod contract.
 */
export function makeCollectionItemRow(
  overrides: Partial<ICollectionItemRow> = {},
): ICollectionItemRow {
  const { state, ...mod } = makeMod();
  return {
    ...mod,
    ...makeProfileMod(),
    collectionRule: makeRule(),
    status: "pending",
    ...overrides,
  };
}

export function makeSession(
  overrides: Partial<ICollectionInstallSession> = {},
): ICollectionInstallSession {
  return {
    sessionId: "col1_prof1",
    collectionId: "col1",
    profileId: "prof1",
    gameId: "skyrimse",
    // keyed by ruleId
    mods: {},
    totalRequired: 0,
    totalOptional: 0,
    downloadedCount: 0,
    installedCount: 0,
    failedCount: 0,
    ignoredCount: 0,
    ...overrides,
  };
}

export function makeInstallState(
  overrides: Partial<ICollectionInstallState> = {},
): ICollectionInstallState {
  return {
    activeSession: undefined,
    lastActiveSessionId: undefined,
    // keyed by sessionId
    sessionHistory: {},
    ...overrides,
  };
}

/** Set or clear the active collection-install session on a harness store. */
export function setCollectionSession(harness: IApiHarness, active: boolean): void {
  harness.setState((draft) => {
    draft.session.collections.activeSession = active ? makeSession() : undefined;
  });
}

/**
 * Assemble a session's `mods` map from a compact list, keyed by an explicit ruleId.
 * Saves tests from spelling out a full ICollectionModInstallInfo per member mod.
 */
export function modsByRule(
  entries: Array<{ ruleId: string } & Partial<ICollectionModInstallInfo>>,
): Record<string, ICollectionModInstallInfo> {
  // keyed by ruleId
  const result: Record<string, ICollectionModInstallInfo> = {};
  for (const { ruleId, ...info } of entries) {
    result[ruleId] = makeModInstallInfo(info);
  }
  return result;
}

export function makeInstallerChoices(overrides: Partial<IChoiceType> = {}): IChoiceType {
  return { type: "fomod", options: [], ...overrides };
}

export function makePatches(overrides: IModPatches = {}): IModPatches {
  return { "meshes/example.nif": "deadbeefdeadbeef", ...overrides };
}

export function makeFileListItem(overrides: Partial<IFileListItem> = {}): IFileListItem {
  return { path: "textures/example.dds", md5: "abc123", ...overrides };
}

export function makeModInfo(overrides: Partial<IModInfo> = {}): IModInfo {
  return { ...overrides };
}

export function makeHealthCheckResult(
  overrides: Partial<IHealthCheckResult> = {},
): IHealthCheckResult {
  return {
    checkId: "test-check",
    status: "passed",
    severity: HealthCheckSeverity.Info,
    message: "ok",
    executionTime: 0,
    timestamp: new Date(0),
    ...overrides,
  };
}

// a per-mod health check; `gameId` scopes it to one game, and omitting it runs for every game
export function makeModHealthCheck(
  overrides: Partial<IModHealthCheck & { gameId: string }> = {},
): IModHealthCheck & { gameId?: string } {
  return {
    id: "test-check",
    name: "Test",
    description: "",
    category: HealthCheckCategory.Mods,
    severity: HealthCheckSeverity.Warning,
    triggers: [HealthCheckTrigger.Manual],
    checkMod: () => Promise.resolve(makeHealthCheckResult()),
    ...overrides,
  };
}

export function makeModCheckContext(overrides: Partial<IModCheckContext> = {}): IModCheckContext {
  return {
    modId: "mod-1",
    files: [],
    readFile: () => Promise.resolve(Buffer.alloc(0)),
    attributes: {},
    ...overrides,
  };
}

/**
 * The modInfo of a collection-archive download: the nexus `ids` the driver reads
 * (nexusIdsFromDownloadId, the collectionId getter). No collectionSlug, so the driver's
 * initCollectionInfo gets an undefined slug and getCollectionInfo short-circuits instead of
 * hitting the network.
 */
export function makeCollectionModInfo(
  overrides: { collectionId?: number; revisionId?: number; gameId?: string } = {},
): IModInfo {
  const { collectionId = 1, revisionId = 1, gameId = "skyrimse" } = overrides;
  return makeModInfo({ nexus: { ids: { collectionId, revisionId, gameId } } });
}

// A collection-manifest mod entry (ICollectionMod), as produced by authoring / read on install.
// Defaults to a nexus-sourced member; override `source` wholesale (matching how the rule
// transform reads mod.source) to model bundles, manual sources, missing ids, etc.
export function makeCollectionMod(overrides: Partial<ICollectionMod> = {}): ICollectionMod {
  return {
    name: "Test Mod",
    version: "1.2.3",
    optional: false,
    domainName: "skyrimspecialedition",
    source: {
      type: "nexus",
      modId: 100,
      fileId: 200,
      md5: "abc",
      fileSize: 1024,
      logicalFilename: "TestMod",
      updatePolicy: "exact",
    },
    ...overrides,
  };
}

export function makeRevision(
  revisionNumber: number,
  members: IRevisionMemberSpec[],
  overrides: { collectionId?: string } = {},
): IRevisionFixture {
  const collectionId = overrides.collectionId ?? "col-1";
  const rules: IModRule[] = [];
  const installed: IMod[] = [];
  const manifestMods: ICollectionMod[] = [];

  for (const { tag, version, optional = false } of members) {
    rules.push(
      makeRule({
        type: optional ? "recommends" : "requires",
        reference: makeReference({
          tag,
          ...(version !== undefined ? { versionMatch: version } : {}),
        }),
      }),
    );
    installed.push(
      makeMod({
        id: `inst-${tag}`,
        attributes: {
          referenceTag: tag,
          installedAsDependency: true,
          ...(version !== undefined ? { version } : {}),
        },
      }),
    );
    manifestMods.push(makeCollectionMod({ name: tag, version: version ?? "1.0.0", optional }));
  }

  const collection = makeMod({
    id: collectionId,
    type: MOD_TYPE,
    archiveId: `dl-${collectionId}`,
    installationPath: `mods/${collectionId}`,
    rules,
    attributes: { revisionNumber },
  });

  return { revisionNumber, collection, rules, installed, manifestMods };
}

export type { CollectionModStatus };

const BATCH_TYPE: string = (batch as unknown as { getType: () => string }).getType();

function makeDriverState(overrides: Partial<IDriverHarnessState> = {}): IState {
  const slices: IDriverHarnessState = {
    mods: {},
    downloads: {},
    profiles: {},
    session: trackingReducer.defaults,
    knownGames: [],
    availableExtensions: [],
    userInfo: undefined,
    activeProfileId: undefined,
    lastActiveProfile: {},
    installPath: {},
    discovered: {},
    ...overrides,
  };
  // a structurally-partial IState holding only the slices the driver reads; the single cast
  // mirrors test-utils/sessionStore.asIState (a full IState is impractical to construct)
  return {
    // storing a game reads the installed extensions, and gameData the Tier 0 games
    app: { extensions: {} },
    persistent: {
      gameMode: { tier0: {} },
      mods: slices.mods,
      downloads: { files: slices.downloads },
      profiles: slices.profiles,
      collections: { collections: {}, revisions: {} },
      deployment: { needToDeploy: {} },
      nexus: { ...nexusPersistentReducer.defaults, userInfo: slices.userInfo },
    },
    // a download path is inherently a signed-in one, and isLoggedIn dereferences account
    confidential: { account: { nexus: { OAuthCredentials: { token: "test-token" } } } },
    session: {
      collections: slices.session,
      nexus: { ...nexusSessionReducer.defaults },
      // knownGames() dereferences this, so it has to exist even for suites that register none
      gameMode: { known: slices.knownGames },
      extensions: { available: slices.availableExtensions },
    },
    settings: {
      // download path pattern so downloadPathForGame resolves a concrete per-game folder
      downloads: { collectionsInstallWhileDownloading: false, path: "{USERDATA}\\downloads" },
      interface: { language: "en", foregroundDL: false },
      gameMode: { discovered: slices.discovered },
      mods: { installPath: slices.installPath, activator: {} },
      profiles: {
        activeProfileId: slices.activeProfileId,
        // a started profile has no switch in flight
        nextProfileId: slices.activeProfileId,
        lastActiveProfile: slices.lastActiveProfile,
      },
    },
  } as unknown as IState;
}

// the process-`local` game registry getGame() and isGameRegistered() read
const harnessGameRegistry = () =>
  local<{
    gameModeManager: unknown;
    extensionGames: IGame[];
    extensionStubs: IGameStub[];
  }>("gamemode-management", {
    gameModeManager: undefined,
    extensionGames: [],
    extensionStubs: [],
  });

/**
 * Register a fake game in the process-`local` registries getGame() reads, so the driver's
 * startImpl can resolve the installed game version (a global singleton, not redux, and not
 * covered by the game-extension vortex-api mocks). vitest isolates these per test file, and
 * registration is idempotent.
 */
const harnessGames = new Set<string>();

export function registerHarnessGame(gameId: string, opts: { stub?: boolean } = {}): void {
  const gameReg = harnessGameRegistry();
  // a stub is only the extension Vortex offers to download, so discovery never records it
  if (opts.stub === true) {
    if (!gameReg.extensionStubs.some((stub) => stub.game.id === gameId)) {
      gameReg.extensionStubs.push({
        game: makeGame({ id: VortexGameId(gameId) }),
        ext: { name: `Game: ${gameId}`, modId: 1 },
      });
    }
    return;
  }
  harnessGames.add(gameId);
  if (!gameReg.extensionGames.some((game) => game.id === gameId)) {
    gameReg.extensionGames.push(
      makeGame({
        id: VortexGameId(gameId),
        // resolveGameVersion validates the game (executable) and tries game.getGameVersion
        // first; answer it so tests don't fall through to exe-version probing of a nonexistent
        // binary
        getGameVersion: () => Promise.resolve("1.0.0"),
      }),
    );
  }
}

/**
 * Clear the process-`local` registries registerHarnessGame populates. The registries live on
 * the worker global, so without this a fake game registered by one test
 * would persist and could mask a different test's expectation. Call from afterEach.
 */
export function resetHarnessRegistries(): void {
  const gameReg = harnessGameRegistry();
  gameReg.extensionGames.length = 0;
  gameReg.extensionStubs.length = 0;
}

/**
 * A reducer spec bound to the state path it owns: the production IExtensionReducer shape, so a
 * domain harness binds its extension's reducers the way the extension registers them.
 */
export type IHarnessReducerBinding = IExtensionReducer;

// the real reducers every harness applies, bound to the slices they own
const DEFAULT_BINDINGS: IHarnessReducerBinding[] = [
  { path: ["session", "collections"], reducer: trackingReducer },
  { path: ["persistent", "mods"], reducer: modsReducer },
  { path: ["session", "nexus"], reducer: nexusSessionReducer },
  { path: ["persistent", "nexus"], reducer: nexusPersistentReducer },
  { path: ["confidential", "account", "nexus"], reducer: nexusAccountReducer },
  { path: ["persistent", "downloads"], reducer: downloadStateReducer },
];

// carries the setState escape hatch through the store as a whole-state replacement dispatch
const REPLACE_TYPE = "__harness_replace_state";
// a watched value no state can hold, so the first change always reaches the callback
const UNSEEN_STATE_VALUE = Symbol("unseen state value");
// the production hydration action: each bound slice becomes the payload's value at its path,
// merged over the spec's defaults
const HYDRATE_REPLACE_TYPE = "__hydrate_replace";

/**
 * A controllable fake IExtensionApi over a seeded, structurally-partial IState. This is the
 * seam for code that reads state + dispatches actions + reacts to the global event bus.
 *
 * - `events` is a real EventEmitter, so `emit(...)` actually runs any `on`/`onAsync` listeners
 *   (a vi.fn() stub could not).
 * - `dispatch` drives a real redux store whose reducer folds the specs bound in DEFAULT_BINDINGS
 *   (install tracking, mods, downloads, nexus) over the slices they own, and records every
 *   action (so writes with no harness reducer are still assertable). Batches are unwrapped.
 * - the persistent / session slices are seeded from `overrides` (builder-style); `setState`
 *   applies a draft mutation as a whole-state replacement dispatch.
 * - `extraReducers` lets a domain harness (e.g. gamebryo) bind its extension's reducer specs
 *   to the slices they own, so its writes are observable by read-back too.
 */
export function makeApiHarness(
  overrides: Partial<IDriverHarnessState> = {},
  extraReducers: IHarnessReducerBinding[] = [],
): IApiHarness {
  const bindings = [...DEFAULT_BINDINGS, ...extraReducers];
  // the production reducer composition: addToTree places each spec at its path, deriveReducer
  // turns the tree into one reducer, and its safeCombineReducers layers preserve the reducerless
  // seeded slices. Verifier findings are ignored - test seeds are deliberately partial.
  const tree = {};
  for (const binding of bindings) {
    addToTree(tree, binding.path, binding.reducer);
  }
  const derived: (state: IState, action: ITrackedAction) => IState = deriveReducer(
    "",
    tree,
    () => Decision.IGNORE,
    (err: Error) => {
      throw err;
    },
  );
  const rootReducer = (state: IState, action: ITrackedAction): IState =>
    action.type === REPLACE_TYPE ? (action.payload as IState) : derived(state, action);

  const initialState = makeDriverState(overrides);
  // seed a discovery entry for every registered harness game the seed left undiscovered, so
  // the real resolveGameVersion (getInstalledVersion proxy) passes its validity check; a game
  // seeded with its own path keeps it
  for (const gameId of harnessGames) {
    initialState.settings.gameMode.discovered[gameId] ??= {
      path: `C:/games/${gameId}`,
      name: gameId,
    };
  }

  const dispatched: ITrackedAction[] = [];
  // redux-act batches several actions into one; unwrap so each is recorded individually (the
  // derived reducers unwrap batches themselves)
  const record = (action: ITrackedAction): void => {
    if (action.type === BATCH_TYPE && Array.isArray(action.payload)) {
      (action.payload as ITrackedAction[]).forEach(record);
      return;
    }
    dispatched.push(action);
  };
  // sits behind the same thunk middleware the production store applies, so only plain actions
  // arrive here; the two harness bookkeeping actions stay out of the record
  const recorder: Middleware = () => (next) => (action) => {
    const tracked = action as ITrackedAction;
    if (tracked.type !== REPLACE_TYPE && tracked.type !== HYDRATE_REPLACE_TYPE) {
      record(tracked);
    }
    return next(tracked);
  };
  const store = createStore(rootReducer, initialState, applyMiddleware(thunkMiddleware, recorder));
  // the production state-watching mechanism over the harness store, backing api.onStateChange.
  // setState is a real dispatch, so watchers registered before a setState fire on it. Unlike
  // production's stateChangeHandler wrapper, watcher errors fail loud instead of being logged.
  const watcher = new ReduxWatcher<IState>(store, (err) => {
    throw err;
  });
  // seed every bound slice: its spec's defaults under whatever makeDriverState placed there
  // from the overrides. Slices with no seed get plain defaults from the store's INIT dispatch.
  store.dispatch({ type: HYDRATE_REPLACE_TYPE, payload: store.getState() });

  const dispatch = (action: ITrackedAction) => store.dispatch(action);

  const events = new EventEmitter();
  events.setMaxListeners(0);

  let nextDialog: IDialogResult = { action: "Continue", input: {} };
  const dialogCalls: Array<{ type: DialogType; title: string }> = [];
  const errorNotifications: IApiHarness["errorNotifications"] = [];
  const notifications: IApiHarness["notifications"] = [];
  const dismissedNotifications: IApiHarness["dismissedNotifications"] = [];
  const historyEntries: IApiHarness["historyEntries"] = [];
  const showHistoryCalls: IApiHarness["showHistoryCalls"] = [];
  const runExecutableCalls: IApiHarness["runExecutableCalls"] = [];
  let runProcess = (_options: IRunOptions): Promise<void> => Promise.resolve();

  const api = {
    getState: () => store.getState(),
    store: {
      getState: () => store.getState(),
      dispatch,
      subscribe: (listener: () => void) => store.subscribe(listener),
    },
    events,
    // a driver registers will-install-mod via onAsync; route it onto the same bus so a
    // plain emit() runs it (the returned promise is ignored, which is fine for assertions)
    onAsync: (event: string, cb: (...args: unknown[]) => unknown) => {
      events.on(event, cb);
    },
    onStateChange: (statePath: string[], cb: (previous: unknown, current: unknown) => void) => {
      // a dispatch inside a callback replays the change being handled; skipped, as in production
      let lastValue: unknown = UNSEEN_STATE_VALUE;
      watcher.on(statePath, ({ prevValue, currentValue }) => {
        if (lastValue !== UNSEEN_STATE_VALUE && currentValue === lastValue) {
          return;
        }
        lastValue = currentValue;
        cb(prevValue, currentValue);
      });
    },
    sendNotification: (notification: INotification) => {
      notifications.push(notification);
      return notification.id ?? "test-notification";
    },
    runExecutable: (executable: string, args: string[], options: IRunOptions) => {
      runExecutableCalls.push({ executable, args, options });
      return runProcess(options);
    },
    genMd5Hash: () => Promise.resolve({ md5sum: "test-md5", numBytes: 0 }),
    dismissNotification: (id: string) => {
      dismissedNotifications.push(id);
    },
    showErrorNotification: (
      title: string,
      message: unknown,
      options?: { allowReport?: boolean },
    ) => {
      errorNotifications.push({ title, message, allowReport: options?.allowReport });
    },
    showDialog: (
      type: DialogType,
      title: string,
      _content: IDialogContent,
      _actions: DialogActions,
    ) => {
      dialogCalls.push({ type, title });
      return Promise.resolve(nextDialog);
    },
    // interpolates {{name}} placeholders like the real translate, so assertions see the names
    translate: (key: string, options?: { replace?: Record<string, string | number | boolean> }) =>
      Object.entries(options?.replace ?? {}).reduce(
        (text, [name, value]) => text.replaceAll(`{{${name}}}`, String(value)),
        key,
      ),
    ext: {
      awaitProfileSwitch: () => Promise.resolve(),
      addToHistory: (stack: string, entry: IHistoryEvent) => {
        historyEntries.push({ stack, entry });
      },
      showHistory: (stackId: string) => {
        showHistoryCalls.push(stackId);
      },
    },
    emitAndAwait: () => Promise.resolve([]),
    // no meta server rules; sorting uses the mods' own
    lookupModMeta: () => Promise.resolve([]),
  } as unknown as IExtensionApi;

  const setState = (mutate: (draft: IState) => void) => {
    // copy-on-write
    const draft = structuredClone(store.getState());
    mutate(draft);
    store.dispatch({ type: REPLACE_TYPE, payload: draft });
  };

  return {
    api,
    dispatched,
    emit: (event: string, ...args: unknown[]) => {
      events.emit(event, ...args);
    },
    emitAndAwait: async (event: string, ...args: unknown[]) => {
      const listeners = events.listeners(event) as Array<(...listenerArgs: unknown[]) => unknown>;
      await Promise.all(listeners.map((listener) => listener(...args)));
    },
    getState: () => store.getState(),
    setState,
    setNextDialog: (result: IDialogResult) => {
      nextDialog = result;
    },
    openModalDialog: (id: string = "harness-dialog") => {
      setState((draft) => {
        draft.session.notifications = {
          notifications: [],
          global_notifications: [],
          ...draft.session.notifications,
          dialogs: [
            ...(draft.session.notifications?.dialogs ?? []),
            { id, type: "question", title: "", content: {}, defaultAction: "", actions: [] },
          ],
        };
      });
    },
    setFomodDialog: (activeInstanceId: string | null) => {
      setState((draft) => {
        Object.assign(draft.session, {
          fomod: { installer: { dialog: { activeInstanceId, instances: {} } } },
        });
      });
    },
    dialogCalls,
    errorNotifications,
    notifications,
    dismissedNotifications,
    historyEntries,
    showHistoryCalls,
    runExecutableCalls,
    setRunProcess: (run) => {
      runProcess = run;
    },
  };
}

/**
 * The staging folder a harness seeds for a game
 */
export function harnessStagingPath(gameId: string): string {
  return path.join(os.tmpdir(), "vortex-staging", gameId);
}

/**
 * A fake api seeded with an active profile on a game (active + last-active set in state), the
 * game's installed mods and its staging folder: the shared base the game-scoped domain harnesses
 * build on.
 */
export function makeGameHarness(
  opts: IGameHarnessOpts = {},
  extraReducers: IHarnessReducerBinding[] = [],
): IGameHarness {
  const gameId = opts.gameId ?? "skyrimse";
  const profileId = opts.profileId ?? "profile-1";
  const stagingPath = opts.installPath?.[gameId] ?? harnessStagingPath(gameId);
  const gamePath = opts.gamePath;
  registerHarnessGame(gameId, { stub: opts.stub });
  const base = makeApiHarness(
    {
      profiles: { [profileId]: makeProfile({ id: profileId, gameId }) },
      mods: { [gameId]: opts.mods ?? {} },
      activeProfileId: profileId,
      lastActiveProfile: { [gameId]: profileId },
      installPath: { ...opts.installPath, [gameId]: stagingPath },
      discovered: gamePath !== undefined ? { [gameId]: { path: gamePath } } : {},
    },
    extraReducers,
  );
  if (opts.instanceId !== undefined || opts.activatorId !== undefined) {
    base.setState((draft) => {
      if (opts.instanceId !== undefined) {
        draft.app = { ...draft.app, instanceId: opts.instanceId };
      }
      if (opts.activatorId !== undefined) {
        draft.settings.mods.activator = { [gameId]: opts.activatorId };
      }
    });
  }
  const dataPath = gamePath !== undefined ? getGame(gameId).getModPaths(gamePath)[""] : undefined;
  return { ...base, gameId, profileId, stagingPath, dataPath };
}

/**
 * The real profile_management extension over a fake api, for driving profile switches through
 * state.
 */
export async function makeProfileSwitchHarness(
  init: (context: IExtensionContext) => boolean,
  opts: IProfileSwitchOpts,
): Promise<IProfileSwitchHarness> {
  const gameIds = [...new Set(opts.profiles.map((profile) => profile.gameId))];
  gameIds.forEach((gameId) => registerHarnessGame(gameId));

  const gameRoot = await mkdtemp(path.join(os.tmpdir(), "vortex-profile-switch-"));
  const gameSettingsPath = (gameId: string) => path.join(gameRoot, gameId, "settings.ini");
  const profileDir = (profileId: string) => {
    const profile = opts.profiles.find((candidate) => candidate.id === profileId);
    if (profile === undefined) {
      throw new Error(`unknown profile ${profileId}`);
    }
    return profilePath(profile);
  };
  const savedSettingsPath = (profileId: string) => path.join(profileDir(profileId), "settings.ini");
  const writeSettings = async (filePath: string, content: string) => {
    await mkdir(path.dirname(filePath), { recursive: true });
    await writeFile(filePath, content);
  };
  const readSettings = (filePath: string) =>
    readFile(filePath, "utf8").catch((): undefined => undefined);
  for (const [gameId, content] of Object.entries(opts.gameSettings ?? {})) {
    await writeSettings(gameSettingsPath(gameId), content);
  }
  for (const [profileId, content] of Object.entries(opts.savedSettings ?? {})) {
    await writeSettings(savedSettingsPath(profileId), content);
  }

  const base = makeApiHarness(
    { profiles: Object.fromEntries(opts.profiles.map((profile) => [profile.id, profile])) },
    [
      // the switch is driven through next/active/last-active profile and the per-game pending flag
      { path: ["settings", "profiles"], reducer: profileSettingsReducer },
      { path: ["persistent", "deployment"], reducer: deploymentReducer },
      { path: ["session", "base"], reducer: sessionReducer },
    ],
  );
  base.setState((draft) => {
    draft.settings.profiles = {
      activeProfileId: opts.activeProfileId,
      nextProfileId: opts.activeProfileId,
      lastActiveProfile: { ...opts.lastActive },
    };
    draft.persistent.deployment.needToDeploy = { ...opts.needToDeploy };
    draft.session.base = { ...draft.session.base, commandLine: opts.commandLine ?? {} };
    draft.session.gameMode = {
      ...draft.session.gameMode,
      known: gameIds.map((id) => makeGameStored({ id })),
    };
    Object.assign(draft.settings.gameMode.discovered, opts.discovered);
  });

  const { store } = base.api;
  const deployed: string[] = [];
  base.api.events.on(
    "deploy-mods",
    (
      cb: (err: Error | null) => void,
      profileId: string,
      _progress?: unknown,
      deployOptions?: IDeployOptions,
    ) => {
      deployed.push(profileId);
      const gameId = base.getState().persistent.profiles[profileId]?.gameId;
      const failure = opts.failingDeploys?.[VortexProfileId(profileId)];
      if (failure !== undefined) {
        // the real deployment notifies and only hands the error on when asked to
        store.dispatch(setDeploymentNecessary(gameId, true));
        cb(deployOptions?.failOnError ? failure : null);
        return;
      }
      // stands in for the per-profile config a deployment generates (plugins.txt and the like)
      void writeSettings(gameSettingsPath(gameId), `deployed:${profileId}`).then(() => {
        store.dispatch(setDeploymentNecessary(gameId, false));
        cb(null);
      });
    },
  );

  const onceCallbacks: Array<() => void> = [];
  const registered: Record<string, unknown> = {
    api: base.api,
    once: (cb: () => void) => onceCallbacks.push(cb),
  };
  // every other register* call is irrelevant to switching, so it is a no-op
  const context = new Proxy(registered, {
    get: (target, prop: string) => (prop in target ? target[prop] : () => undefined),
  }) as unknown as IExtensionContext;
  const logStart = vi.mocked(window.api).log.mock.calls.length;
  init(context);
  gameIds.forEach((gameId) => context.registerProfileFile(gameId, gameSettingsPath(gameId)));
  const nextProfileChange = () =>
    new Promise<void>((resolve) => {
      base.api.events.once("profile-did-change", () => resolve());
    });
  // startup saves the active profile's files, then announces the profile
  const requested = opts.commandLine?.game ?? opts.commandLine?.profile;
  const started = requested === undefined ? nextProfileChange() : undefined;
  onceCallbacks.forEach((cb) => cb());
  await started;

  return {
    ...base,
    deployed,
    switchTo: (profileId: string) => {
      const switched = nextProfileChange();
      store.dispatch(setNextProfile(profileId));
      return switched;
    },
    profileChanged: nextProfileChange,
    gameSettings: (gameId: string) => readSettings(gameSettingsPath(gameId)),
    savedSettings: (profileId: string) => readSettings(savedSettingsPath(profileId)),
    // test-setup stubs window.api.log with a vi.fn, so its calls are the renderer's log
    loggedMessages: () =>
      vi
        .mocked(window.api)
        .log.mock.calls.slice(logStart)
        .map((call) => String(call[1])),
    cleanup: async () => {
      await Promise.all(
        [gameRoot, ...opts.profiles.map(profilePath)].map((dir) =>
          rm(dir, { recursive: true, force: true }),
        ),
      );
    },
  };
}

/**
 * Resolve once the driver reaches `step`. The driver fires onUpdate on every step transition, so
 * this awaits that exact event rather than a fixed delay (a fixed tick races the async
 * did-install-dependencies handler under load). A driver that never reaches the step is bounded by
 * the caller's per-test timeout.
 */
export function waitForDriverStep(driver: InstallDriver, step: string): Promise<void> {
  return new Promise((resolve) => {
    if (driver.step === step) {
      resolve();
      return;
    }
    const dispose = driver.onUpdate(() => {
      if (driver.step === step) {
        dispose();
        resolve();
      }
    });
  });
}

/**
 * Harness for InstallDriver orchestration tests. The driver is a singleton reacting to a
 * GLOBAL event bus while mutating a SINGLE redux install session - the surface that
 * misbehaves under churn (many member mods installing/updating/downgrading at once, events
 * for non-member mods, several collections in a setup). Drives the REAL driver through the
 * fake api (makeApiHarness) plus a fake game registered in the local() registry getGame reads.
 */
export function makeDriverHarness(
  DriverCtor: new (api: IExtensionApi) => InstallDriver,
  overrides: Partial<IDriverHarnessState> = {},
  gameId = "skyrimse",
): IDriverHarness {
  registerHarnessGame(gameId);
  const base = makeApiHarness(overrides);
  const driver = new DriverCtor(base.api);
  return { driver, ...base };
}

/**
 * Harness for InstallManager phase-engine tests. Constructs the REAL InstallManager against the
 * fake api (makeApiHarness), so its event handlers (install-from-dependencies, did-finish-download,
 * ...) are wired onto the same bus a harness.emit drives. The ctor is passed in (like
 * makeDriverHarness) to keep the heavy InstallManager import out of builders. Seeds
 * settings.mods.installPath so installPathForGame resolves a concrete staging folder.
 */
export function makeInstallManagerHarness(
  ManagerCtor: new (api: IExtensionApi, installPath: (gameId: string) => string) => InstallManager,
  overrides: Partial<IDriverHarnessState> = {},
  gameId = "skyrimse",
): IInstallManagerHarness {
  registerHarnessGame(gameId);
  const base = makeApiHarness({
    installPath: { [gameId]: harnessStagingPath(gameId) },
    ...overrides,
  });
  const manager = new ManagerCtor(base.api, harnessStagingPath);
  // single seam: reach the manager's private phase map once here so suites get a typed handle
  // instead of casting the manager per test
  const phaseTracker = (manager as unknown as { mPhaseTracker: InstallPhaseTracker }).mPhaseTracker;
  return { manager, phaseTracker, ...base };
}

/**
 * Typed handle on the private InstallManager members phase-engine suites drive (the phase walk, the
 * requeue pass, the completion poll). The single cast site for them, so suites state which member
 * they drive rather than each casting the manager.
 */
export function managerInternals(manager: InstallManager): IManagerInternals {
  return manager as unknown as IManagerInternals;
}

/**
 * Harness for InstallContext analytics tests. Constructs the REAL InstallContext against the fake
 * api (makeApiHarness) - its ctor wires every callback from the api, so no external stubs are
 * needed - and collects the per-mod analytics it emits on the bus. A test seeds the member's
 * download, then drives ctx.startInstallCB / finishInstallCB and asserts mixpanelEvents. The ctor
 * is passed in (like the other harnesses) to keep the heavy InstallContext import out of builders.
 */
/** Collects every mixpanel event emitted on an api's bus, in order, into the returned array. */
export function collectMixpanelEvents(api: IExtensionApi): MixpanelEvent[] {
  const mixpanelEvents: MixpanelEvent[] = [];
  api.events.on("analytics-track-mixpanel-event", (e: MixpanelEvent) => mixpanelEvents.push(e));
  return mixpanelEvents;
}

export function makeInstallContextHarness(
  ContextCtor: new (gameMode: string, api: IExtensionApi, silent: boolean) => InstallContext,
  overrides: Partial<IDriverHarnessState> = {},
  opts: { gameId?: string; silent?: boolean } = {},
): IInstallContextHarness {
  const gameId = opts.gameId ?? "skyrimse";
  const base = makeApiHarness(overrides);
  const mixpanelEvents = collectMixpanelEvents(base.api);
  const ctx = new ContextCtor(gameId, base.api, opts.silent ?? false);
  return { ctx, mixpanelEvents, ...base };
}

/**
 * Records the high-water mark of concurrent operations. Bracket each holder's window with
 * enter()/leave(): a bounded fan-out peaks at its cap, an unbounded one at the item count.
 */
export function makeConcurrencyProbe(): IConcurrencyProbe {
  let live = 0;
  let peak = 0;
  return {
    enter: () => {
      live += 1;
      peak = Math.max(peak, live);
    },
    leave: () => {
      live -= 1;
    },
    peak: () => peak,
  };
}

/**
 * Harness for HealthCheckRegistry scheduling tests. Constructs the REAL registry against the fake
 * api (makeApiHarness) with an active profile, so activeGameId resolves and the registry routes
 * per-mod checks the way it does in the app. The ctor is passed in (like makeDriverHarness) to keep
 * the registry import out of builders.
 *
 * `parkCheck` registers a body that works until released, so a test can observe what the registry
 * does with a run it has given up on. Every parked body must be released, so suites go through the
 * healthCheckTest fixture rather than constructing this directly.
 */
export function makeHealthCheckHarness(
  RegistryCtor: new (api: IExtensionApi) => HealthCheckRegistry,
  opts: IHealthCheckHarnessOpts = {},
): IHealthCheckHarness {
  const gameId = opts.gameId ?? "skyrimse";
  const profileId = opts.profileId ?? "profile-1";
  const base = makeApiHarness({
    profiles: { [profileId]: makeProfile({ id: profileId, gameId }) },
    activeProfileId: profileId,
    lastActiveProfile: { [gameId]: profileId },
  });

  const registry = new RegistryCtor(base.api);
  const releases: Array<() => void> = [];
  // one entry per body invocation, resolved when that body returns
  const bodies: Array<Promise<void>> = [];

  const parkCheck = ({
    id,
    timeout,
    tickMs = 10,
    respectAbort = true,
  }: IParkCheckOpts): IParkedCheck => {
    let starts = 0;
    let ticks = 0;
    let inFlight = 0;
    let parked = true;
    releases.push(() => {
      parked = false;
    });

    registry.register({
      id,
      name: id,
      description: "",
      category: HealthCheckCategory.System,
      severity: HealthCheckSeverity.Info,
      triggers: [HealthCheckTrigger.Manual],
      timeout,
      check: async (_api, signal) => {
        starts += 1;
        inFlight += 1;
        let done!: () => void;
        bodies.push(
          new Promise<void>((resolve) => {
            done = resolve;
          }),
        );
        try {
          while (parked && !(respectAbort && signal?.aborted === true)) {
            ticks += 1;
            await new Promise<void>((resolve) => setTimeout(resolve, tickMs));
          }
          return makeHealthCheckResult({ checkId: id, message: "released" });
        } finally {
          inFlight -= 1;
          done();
        }
      },
    });

    return {
      id,
      starts: () => starts,
      ticks: () => ticks,
      hasSettled: () => starts > 0 && inFlight === 0,
    };
  };

  const registerModCheck = ({ id, gameId: checkGameId }: IModCheckOpts): string => {
    registry.register(
      makeModHealthCheck({
        id,
        gameId: checkGameId,
        name: id,
        triggers: [HealthCheckTrigger.ModsChanged, HealthCheckTrigger.Manual],
        checkMod: () => Promise.resolve(makeHealthCheckResult({ checkId: id })),
      }),
    );
    return id;
  };

  return {
    ...base,
    registry,
    gameId,
    parkCheck,
    registerModCheck,
    // the registry keys off arbitrary extension-supplied ids, not just the built-in union
    run: (id: string) => registry.runHealthCheck(id as HealthCheckId, base.api, true),
    resultFor: (id: string) => registry.get(id as HealthCheckId)?.lastResult,
    releaseParked: async () => {
      releases.forEach((release) => release());
      await Promise.all(bodies);
      // Let the fire-and-forget completion handling that follows a settled body run - and, with
      // it, any rerun that handling schedules after a collision - before cancelling it below.
      await new Promise((resolve) => setTimeout(resolve, 0));
      registry.cancelPendingReruns();
    },
  };
}

/**
 * Api harness for the mod enable/disable/remove analytics: a seeded fake api plus a mixpanel
 * collector. Tests seed mods/profiles via `overrides` then either call the emit helpers directly
 * or drive the real (exported) onRemoveMods and assert the mods_state_changed / mods_removed events.
 */
export function makeModChangeHarness(
  overrides: Partial<IDriverHarnessState> = {},
): IModChangeHarness {
  const base = makeApiHarness(overrides);
  const mixpanelEvents = collectMixpanelEvents(base.api);
  return { ...base, mixpanelEvents };
}

/**
 * Harness for the IPCDownloadAdapter (the renderer side of the download IPC). Seeds one paused
 * download and constructs the REAL adapter against the fake api (makeApiHarness), then replaces the
 * window.api.downloader IPC boundary with a mock - unlike the driver/manager harnesses there is no
 * in-process collaborator to fake, only the main-process seam. start() invokes the resolve handler
 * the adapter registers (as main would) and resolves `started` so a test can await a restart. The
 * ctor is passed in (like makeDriverHarness) to keep the heavy adapter import out of builders.
 *
 * The suite owns the window.api save/restore and fake timers (the adapter's poll loop): capture
 * window.api in beforeEach and restore it in afterEach.
 */
export function makeDownloadAdapterHarness(
  AdapterCtor: new (api: IExtensionApi) => IPCDownloadAdapter,
  opts: IDownloadAdapterOpts = {},
): IDownloadAdapterHarness {
  const downloadId = "dl-0";
  const download = makeDownload({
    id: downloadId,
    state: "paused",
    game: ["skyrimse"],
    urls: ["https://cdn.example/file.bin"],
    localPath: "file.bin",
    size: 100,
    ...opts.download,
  });

  const base = makeApiHarness({ downloads: { [downloadId]: download } });
  base.setState((draft) => {
    // the collection harness only seeds session.collections; the adapter also reads knownGames
    // (session.gameMode.known), the automation setting, and the checkpoints slice
    const state = draft as unknown as {
      session: { gameMode: { known: unknown[] } };
      settings: { automation: { install: boolean } };
      persistent: { downloads: { checkpoints: Record<string, WireDownloadCheckpoint> } };
    };
    state.session.gameMode = { known: [] };
    state.settings.automation = { install: opts.automationInstall ?? false };
    state.persistent.downloads.checkpoints =
      opts.checkpoint !== undefined ? { [downloadId]: { ...opts.checkpoint, downloadId } } : {};
  });

  // the same computation the adapter runs, so a test can assert start() was called with this exact
  // destination regardless of how downloadPathForGame resolves the path pattern
  const dest = path.join(
    downloadPathForGame(base.getState(), download.game[0]),
    download.localPath ?? "",
  );

  // window.api.downloader is the IPC boundary to the main-process downloader; mock it. start()
  // drives the resolve handler the adapter registered, then resolves `started`.
  let resolveHandler: ((collationId: number) => Promise<WireResolvedResource>) | undefined;
  const started = { resolve: (): void => undefined, promise: Promise.resolve() };
  started.promise = new Promise<void>((r) => (started.resolve = r));

  const resume = vi.fn().mockResolvedValue(undefined);
  const getStates = vi.fn().mockResolvedValue({});
  const start = vi
    .fn()
    .mockImplementation(async (_dest: string, collationId: number, id?: string) => {
      await resolveHandler?.(collationId);
      started.resolve();
      return { downloadId: id ?? `new-${collationId}` };
    });
  const downloader = {
    onResolve: vi.fn((handler: (collationId: number) => Promise<WireResolvedResource>) => {
      resolveHandler = handler;
      return () => undefined;
    }),
    getState: vi.fn(),
    getStates,
    configure: vi.fn().mockResolvedValue(undefined),
    start,
    resume,
    pause: vi.fn(),
    cancel: vi.fn().mockResolvedValue(undefined),
  } as unknown as DownloaderApi;
  window.api = { log: vi.fn(), downloader } as unknown as Api;

  const adapter = new AdapterCtor(base.api);

  return {
    ...base,
    adapter,
    downloadId,
    dest,
    events: base.api.events,
    started,
    start,
    resume,
    getStates,
  };
}

/** A complete installed-extension entry, as `addExtension` writes it. */
export function makeExtensionState(overrides: Partial<IExtensionState> = {}): IExtensionState {
  return {
    enabled: true,
    remove: false,
    name: "Test Extension",
    description: "A test extension",
    author: "Test Author",
    version: "1.0.0",
    path: "/path/to/extension",
    endorsed: "Undecided",
    ...overrides,
  };
}

/** An entry holding only the fields a write touched - no path, no name. */
export function makeLegacyExtensionState(
  overrides: Partial<IExtensionState> = {},
): IExtensionState {
  return { enabled: false, ...overrides } as IExtensionState;
}

/** A catalog entry as the extensions endpoint mapping produces it. */
export function makeAvailableExtension(
  overrides: Partial<IAvailableExtension> = {},
): IAvailableExtension {
  return {
    name: "Test Extension",
    modId: 0,
    fileId: 0,
    author: "Test Author",
    version: "1.0.0",
    timestamp: 0,
    image: "image.png",
    ...overrides,
  };
}

let loEntrySeq = 0;

export function makeLoadOrderEntry(overrides: Partial<ILoadOrderEntry> = {}): ILoadOrderEntry {
  const id = overrides.id ?? `entry-${(loEntrySeq += 1)}.pak`;
  return {
    id,
    name: id,
    enabled: true,
    ...overrides,
  };
}

/** A load order registration whose functors do nothing; defaults to an id-less order for "skyrim". */
export function makeLoadOrderGameInfo(
  overrides: Partial<ILoadOrderGameInfo> = {},
): ILoadOrderGameInfo {
  return {
    gameId: "skyrim",
    serializeLoadOrder: () => Promise.resolve(),
    deserializeLoadOrder: () => Promise.resolve([]),
    validate: () => Promise.resolve(undefined),
    ...overrides,
  };
}

/** A load order of default entries with the given ids, in that order. */
export function makeLoadOrder(...entryIds: string[]): LoadOrder {
  return entryIds.map((id) => makeLoadOrderEntry({ id }));
}

/** A load order registration as the registry stores it, from an official extension. */
export function makeRegisteredLoadOrder(
  overrides: Partial<ILoadOrderGameInfo> = {},
): IRegisteredLoadOrder {
  return resolveEntry(makeLoadOrderGameInfo(overrides), false);
}

/** A failed load order validation with one invalid entry. */
export function makeValidationResult(
  overrides: Partial<IValidationResult> = {},
): IValidationResult {
  return { invalid: [{ id: "entry-1.pak", reason: "missing master" }], ...overrides };
}

/**
 * The shared api harness plus an observable Nexus connection, for the nxm protocol handler.
 * Defaults to one known game so an nxm domain resolves without every suite spelling that out.
 *
 * The nexus methods are vi.fn()s that reject by default: a test states the one call it exercises,
 * and any unexpected request fails loudly instead of resolving to undefined.
 */
export function makeNxmHarness(opts: Partial<IDriverHarnessState> = {}): INxmHarness {
  const base = makeApiHarness({ knownGames: [makeGameStored()], ...opts });

  const rejectUnexpected = (name: string) => () =>
    Promise.reject(new Error(`unexpected nexus.${name} call`));

  const getDownloadURLs = vi.fn(rejectUnexpected("getDownloadURLs"));
  const getCollectionRevisionGraph = vi.fn(rejectUnexpected("getCollectionRevisionGraph"));
  const getCollectionDownloadLink = vi.fn(rejectUnexpected("getCollectionDownloadLink"));
  const getModFiles = vi.fn(rejectUnexpected("getModFiles"));
  const getUserInfo = vi.fn(rejectUnexpected("getUserInfo"));

  const nexus = {
    getDownloadURLs,
    getCollectionRevisionGraph,
    getCollectionDownloadLink,
    getModFiles,
    getUserInfo,
  } as unknown as NexusT;

  return {
    ...base,
    nexus,
    freeUserQueue: () => {
      const nexusSession = base.getState().session["nexus"] as { freeUserDLQueue?: string[] };
      return nexusSession.freeUserDLQueue ?? [];
    },
    setUserInfo: (userInfo) => {
      base.setState((draft) => {
        const nexusPersistent = draft.persistent["nexus"] as {
          userInfo?: Partial<IValidateKeyDataV2>;
        };
        nexusPersistent.userInfo = userInfo;
      });
    },
    getDownloadURLs,
    getCollectionRevisionGraph,
    getCollectionDownloadLink,
    getModFiles,
    getUserInfo,
  };
}

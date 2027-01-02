import {
  getErrorMessageOrDefault,
  parseError,
  unknownToError,
  VortexError,
  VortexGameId,
} from "@vortex/shared";
import { QualifiedPath } from "@vortex/shared/filesystem";
import update from "immutability-helper";

import { log } from "../../../logging";
import type { IErrorOptions, IPersistor } from "../../../types/IExtensionContext";
import { recordErrorSpan } from "../../../util/errorHandling";
import { delayed } from "../../../util/util";
import type { IPluginLoadOrderEntry } from "../types/IPluginLoadOrderEntry";
import {
  gameDataPath,
  gameSupported,
  nativePlugins,
  pluginFormat,
  pluginPath,
} from "../util/gameSupport";
import toPluginId from "../util/toPluginId";
import { definedAttributes, SpanAttribute } from "./spanAttributes";

export type PluginFormat = "original" | "fallout4";

/** Why Vortex is asking before it writes the plugin files. */
export const PluginFileConflict = {
  /** Another tool or the game rewrote the files while Vortex held state for this game. */
  ForeignChange: "foreign-change",
  /** The files could not be read, so writing would replace a load order Vortex never saw. */
  Unreadable: "unreadable",
} as const;

export type PluginFileConflict = (typeof PluginFileConflict)[keyof typeof PluginFileConflict];

interface IPluginMap {
  [id: string]: IPluginLoadOrderEntry;
}

const retryCount = 3;

/** How often a file operation is attempted before its failure is reported. */
const FILE_ATTEMPTS = 5;

/** How long to wait before the second attempt; each later wait doubles. */
const RETRY_DELAY_MS = 100;

/** The files Vortex writes and watches for foreign changes. */
const PLUGIN_FILE_NAMES: ReadonlySet<string> = new Set(["loadorder.txt", "plugins.txt"]);

/**
 * Under Proton the game rewrites plugins.txt as Plugins.txt. Wine treats both
 * as one file, so an existing spelling has to be reused on a case-sensitive disk.
 */
async function resolvePluginFile(
  directory: QualifiedPath,
  fileName: string,
): Promise<QualifiedPath> {
  const matches = await withFileRetry(async () => {
    const found: { file: QualifiedPath; isSymLink: boolean }[] = [];
    const listing = await window.api.fs.enumerateDirectory(directory, {
      includeStatus: "symlink",
    });
    for await (const [file, status] of listing) {
      if (file.basename.toLowerCase() === fileName) {
        found.push({ file, isSymLink: status.isSymLink });
      }
    }

    return found;
  }).catch((err: unknown) => {
    if (parseError(err).data.kind === "fs:not-found") {
      return [];
    }
    throw err;
  });
  // a real file wins over a link to it, which replaceFile would turn into a second file
  matches.sort(
    (lhs, rhs) =>
      Number(lhs.isSymLink) - Number(rhs.isSymLink) ||
      (lhs.file.basename < rhs.file.basename ? -1 : 1),
  );

  return matches[0]?.file ?? directory.join(fileName);
}

/** How long writes are collected before they go to disk together, unless told otherwise. */
const DEFAULT_SERIALIZE_DELAY_MS = 200;

/** Whether another process may be holding the file: busy, or refusing access while it does. */
function isHeld(err: unknown): boolean {
  const parsed = parseError(err);
  return parsed.isTransient || parsed.data.kind === "fs:no-permissions";
}

/**
 * Whether the operation may work a moment later, rather than being wrong: another process holds
 * the file, this one is briefly out of file handles (a deployment opens thousands of files at
 * once), or the OS failed in a way it has no name for.
 */
function mayPass(err: unknown): boolean {
  return isHeld(err) || parseError(err).data.kind === "os:generic";
}

/**
 * Runs a file operation, retrying while another process is holding the file. The game, another
 * mod manager or an antivirus scanner all touch these files, so a first failure says little.
 * The wait doubles each time, which gives a shortage of file handles time to pass.
 */
export async function withFileRetry<T>(operation: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await operation();
    } catch (err) {
      if (attempt >= FILE_ATTEMPTS || !mayPass(err)) {
        throw err;
      }
      await delayed(RETRY_DELAY_MS * 2 ** (attempt - 1));
    }
  }
}

/**
 * Replaces a file's content without ever leaving it empty or half written: the content goes to
 * a temporary file next to it, which then takes its place. A write that is interrupted, or that
 * cannot even open its file, leaves the previous content where it was.
 */
export async function replaceFile(
  target: QualifiedPath,
  content: string,
  encoding: BufferEncoding,
): Promise<void> {
  const fs = window.api.fs;
  const tmp = target.with({ basename: `${target.basename}.vortex-tmp` });
  const bytes = Buffer.from(content, encoding);
  let moved = false;
  try {
    await fs.writeFile(tmp, bytes);
    try {
      await fs.move(tmp, target, { overwrite: true });
      moved = true;
    } catch (err) {
      if (!isHeld(err)) {
        throw err;
      }
      // whoever holds the file may still let it be written in place
      await fs.writeFile(target, bytes);
    }
  } finally {
    if (!moved) {
      await fs.delete(tmp).catch(() => undefined);
    }
  }
}

/**
 * persistor syncing to and from the gamebryo plugins.txt and loadorder.txt
 *
 * @class PluginPersistor
 * @implements {IPersistor}
 */
class PluginPersistor implements IPersistor {
  private mDataPath: QualifiedPath | undefined;
  private mPluginPath: QualifiedPath | undefined;
  private mPluginFormat: PluginFormat;
  private mNativePlugins: string[];
  private mGameId: VortexGameId | undefined;
  private mResetCallback: () => PromiseLike<void>;

  private mWatch: AbortController | undefined;
  private mRefreshTimer: NodeJS.Timeout;
  private mLastWriteTime: Temporal.Instant = Temporal.Now.instant();
  private mSerializing: boolean = false;
  private mSerializeScheduled: boolean = false;
  private mSerializeQueue: Promise<void> = Promise.resolve();

  // "dynamic" plugins for which we store a load order (excluding native)
  private mPlugins: IPluginMap;
  // deployed plugins, mapping their plugin id to their file name on disk
  private mKnownPlugins: { [pluginId: string]: string } = {};
  // plugin ids of Blueprint plugins (Starfield-only) — these are managed by
  // the game itself and must not be written to plugins.txt / loadorder.txt.
  private mBlueprintPluginIds: Set<string> = new Set();
  // plugin ids that come from a mod Vortex manages, rather than from the game or its DLC
  private mModPluginIds: Set<string> = new Set();
  private mInstalledNative: string[] = [];
  private mRetryCounter: number = retryCount;
  private mLoaded: boolean = false;
  private mFailed: boolean = false;
  private mOnError: (message: string, details: Error, options?: IErrorOptions) => void;
  private mControlOrder: () => boolean;
  private mOnExternalChange: (reason: PluginFileConflict) => PromiseLike<"keep" | "revert">;
  private mExternalChoicePending: boolean = false;
  private mOnEmptyList: (() => void) | undefined;
  // the entries of each plugin file as this persistor last wrote them
  private mWritten: { loadorder: string[]; plugins: string[] } | undefined;
  private mRecord: typeof recordErrorSpan;
  private mSerializeDelayMs: number;

  /**
   * @param serializeDelayMs How long writes are collected before they go to disk together. Writes
   * requested in the same tick are always one write; 0 skips the wait, so a write lands as soon as
   * the write queue gets to it.
   */
  constructor(
    onError: (message: string, details: Error, options?: IErrorOptions) => void,
    controlLoadOrder: () => boolean,
    record: typeof recordErrorSpan = recordErrorSpan,
    serializeDelayMs: number = DEFAULT_SERIALIZE_DELAY_MS,
  ) {
    this.mPlugins = {};
    this.mOnError = onError;
    this.mControlOrder = controlLoadOrder;
    this.mRecord = record;
    this.mSerializeDelayMs = serializeDelayMs;
  }

  public disable(): Promise<void> {
    log("debug", "PluginPersistor.disable called");
    return this.enqueue(
      () =>
        new Promise<void>((resolve) => {
          this.mPlugins = {};
          this.mPluginPath = undefined;
          this.mPluginFormat = undefined;
          this.mNativePlugins = undefined;
          this.mLoaded = false;
          this.mExternalChoicePending = false;
          this.mWritten = undefined;
          let prom = Promise.resolve();
          if (this.mResetCallback) {
            prom = this.reset();
          }
          prom
            .then(() => {
              this.stopWatch();
              resolve();
            })
            .catch((err: unknown) => {
              log("error", "failed to disable plugin persistor", {
                error: getErrorMessageOrDefault(err),
              });
              this.stopWatch();
              resolve();
            });
        }),
    );
  }

  public loadFiles(gameMode: VortexGameId): Promise<void> {
    return this.enqueue(() => {
      if (!gameSupported(gameMode)) {
        return Promise.resolve();
      }
      // the game support table hands out native paths; this is where they are qualified
      this.mDataPath = QualifiedPath.fromNative(gameDataPath(gameMode));
      this.mPluginPath = QualifiedPath.fromNative(pluginPath(gameMode));
      this.mPluginFormat = pluginFormat(gameMode);
      this.mNativePlugins = nativePlugins(gameMode);
      this.mGameId = gameMode;
      this.updateNative();
      // ensure that the native plugins are always included
      log("debug", "synching plugins", { pluginsPath: this.mPluginPath.value });
      // read the files now and update the store
      return (
        this.deserialize()
          // start watching for external changes
          .then(() => {
            this.startWatch();
            void this.serialize();
            return Promise.resolve();
          })
      );
    });
  }

  /**
   * Update the set of known plugins and — atomically — the set of Blueprint
   * plugin ids (Starfield-only). Blueprint plugins are managed by the game
   * itself and must not appear in plugins.txt or loadorder.txt; writing them
   * causes the game to strip them on launch. Passing both in a single call
   * guarantees the serializer never observes a state where known plugins have
   * been updated but the Blueprint filter has not.
   *
   * modPluginIds names the plugins that come from a mod. Only those make an emptied plugins.txt
   * a lost load order: a game with nothing but its own plugins and DLC has none to lose.
   */
  public setKnownPlugins(
    knownPlugins: { [pluginId: string]: string },
    blueprintPluginIds: Set<string> = new Set(),
    modPluginIds: Set<string> = new Set(),
  ) {
    this.mKnownPlugins = knownPlugins;
    this.mBlueprintPluginIds = blueprintPluginIds;
    this.mModPluginIds = modPluginIds;
    this.updateNative();
    void this.serialize();
  }

  public setResetCallback(cb: () => PromiseLike<void>) {
    this.mResetCallback = cb;
  }

  /**
   * Called before Vortex writes over plugin files it cannot account for; resolves the user's
   * decision to keep what is on disk or revert to the load order Vortex holds.
   */
  public setExternalChangeCallback(
    cb: (reason: PluginFileConflict) => PromiseLike<"keep" | "revert">,
  ) {
    this.mOnExternalChange = cb;
  }

  /**
   * Called when plugins.txt turned up empty and Vortex held no load order of its own, so the
   * order was rebuilt from loadorder.txt with every plugin disabled.
   */
  public setEmptyListCallback(cb: () => void) {
    this.mOnEmptyList = cb;
  }

  /**
   * Merge the redux loadOrder hive into the persisted plugin state and write it to
   * disk, bypassing the debounced per-key diff pipeline. Merging keeps position memory
   * for plugins the hive does not know (disabled mods); native plugins are never
   * stored. loadOrder is stored relative to the installed native plugins, matching
   * setItem. Errors are swallowed: a rejection would poison the serialize queue.
   */
  public syncFromState(
    gameId: VortexGameId,
    // keyed by plugin id (toPluginId form)
    loadOrder: Record<string, IPluginLoadOrderEntry>,
  ): Promise<void> {
    return this.enqueue(() => {
      try {
        if (!this.mLoaded || this.mPluginPath === undefined || gameId !== this.mGameId) {
          return Promise.resolve();
        }
        const entries = Object.entries(loadOrder ?? {});
        if (entries.length === 0) {
          // an empty hive means a profile/game activation is mid-flight; syncing it
          // would serialize every plugin as disabled
          return Promise.resolve();
        }
        const nativeSet = new Set(this.mNativePlugins ?? []);
        const next: IPluginMap = { ...this.mPlugins };
        entries.forEach(([pluginId, value]) => {
          if (value == null || nativeSet.has(pluginId)) {
            return;
          }
          next[pluginId] = {
            ...value,
            loadOrder: (value.loadOrder ?? -1) - this.mInstalledNative.length,
          };
        });
        this.mPlugins = next;
        return this.doSerialize();
      } catch (err) {
        // doSerialize reports its own write failures, so reaching here is our own mistake
        this.recordFailure("failed to merge the plugin state", unknownToError(err));
        return Promise.resolve();
      }
    });
  }

  /** An entry as it is stored, before getItem serializes it for the persistor interface. */
  public entry(pluginId: string): IPluginLoadOrderEntry {
    return { ...this.mPlugins[pluginId], loadOrder: this.loadOrder(pluginId) };
  }

  public getItem(key: string[]): Promise<string> {
    if (key.length === 1) {
      // I think right now this branch is always used
      return Promise.resolve(JSON.stringify(this.entry(key[0])));
    } else if (key.length === 2 && key[1] === "loadOrder") {
      // This case doesn't actually seem to occur
      return Promise.resolve(this.loadOrder(key[0]).toString());
    } else {
      const field = key[1] as keyof IPluginLoadOrderEntry;
      return Promise.resolve(JSON.stringify(this.mPlugins[key[0]]?.[field]));
    }
  }

  public setItem(key: string[], value: string): Promise<void> {
    // a whole entry for a one-element key, otherwise that entry's single field
    const newValue = JSON.parse(value) as IPluginLoadOrderEntry & number;
    if (
      key.length > 0 &&
      this.mNativePlugins !== undefined &&
      this.mNativePlugins[key[0]] !== undefined
    ) {
      // ignore native plugins
      return Promise.resolve();
    }

    // loadOrder is stored relative to the installed native plugins. The parsed value is ours
    // alone, so it is adjusted in place.
    if (key.length === 1) {
      newValue.loadOrder -= this.mInstalledNative.length;
    } else if (key.length === 2 && key[1] === "loadOrder") {
      return this.setField(key, newValue - this.mInstalledNative.length);
    }
    if (key.length === 2) {
      return this.setField(key, newValue);
    }
    this.mPlugins = update(this.mPlugins, { [key[0]]: { $set: newValue } });
    return this.serialize();
  }

  /** Stores one field of an entry, which may not exist yet. */
  private setField(key: string[], value: unknown): Promise<void> {
    const field = key[1] as keyof IPluginLoadOrderEntry;
    if (value === this.mPlugins[key[0]]?.[field]) {
      return Promise.resolve();
    }
    this.mPlugins = update(this.mPlugins, {
      [key[0]]: { $apply: (entry?: IPluginLoadOrderEntry) => ({ ...entry, [field]: value }) },
    });
    return this.serialize();
  }

  public removeItem(key: string[]): Promise<void> {
    const entry = this.mPlugins[key[0]];
    if (entry === undefined) {
      return this.serialize();
    }
    if (key.length === 1) {
      this.mPlugins = update(this.mPlugins, { $unset: [key[0]] });
    } else {
      const remaining = update(entry, { $unset: [key[1] as keyof IPluginLoadOrderEntry] });
      // an entry with no fields left is the entry being gone
      this.mPlugins =
        Object.keys(remaining).length === 0
          ? update(this.mPlugins, { $unset: [key[0]] })
          : update(this.mPlugins, { [key[0]]: { $set: remaining } });
    }
    return this.serialize();
  }

  public getAllKeys(): Promise<string[][]> {
    return Promise.resolve(Object.keys(this.mKnownPlugins || {}).map((key) => [key]));
  }

  /**
   * Tells the user a plugin file operation failed, once until one succeeds, and tells telemetry
   * every time. The two are separate decisions: a failure we do not interrupt the user with is
   * still worth knowing about, and recordErrorSpan drops the ones caused by their environment.
   */
  private reportError(message: string, detail: Error, options?: IErrorOptions) {
    if (this.mFailed) {
      // the user has already been told, but a failure that keeps happening is still news to us,
      // unless the caller judged it to be the user's environment rather than our doing
      if (options?.allowReport !== false) {
        this.recordFailure(message, detail);
      }
      return;
    }
    this.mFailed = true;
    // showErrorNotification logs and records the span itself
    this.mOnError(message, detail, options);
  }

  /** Forwards a failure of our own to telemetry. */
  private recordFailure(message: string, detail: Error) {
    log("error", message, { error: getErrorMessageOrDefault(detail) });
    this.mRecord(
      message,
      detail,
      definedAttributes({ [SpanAttribute.ErrorCode]: parseError(detail).data.kind }),
    );
  }

  private toPluginList(input: string[]) {
    if (this.mPluginFormat === "original") {
      return this.toPluginListOriginal(input);
    } else {
      return this.toPluginListFallout4(input);
    }
  }

  private updateNative() {
    const previous = this.mInstalledNative;
    if (this.mKnownPlugins === undefined) {
      this.mInstalledNative = [];
    }
    this.mInstalledNative = (this.mNativePlugins || []).filter(
      (iter) => this.mKnownPlugins[iter] !== undefined,
    );
    const changed =
      previous.length !== this.mInstalledNative.length ||
      this.mInstalledNative.some((iter, idx) => previous[idx] !== iter);
    if (changed && this.mResetCallback) {
      void this.reset();
    }
  }

  private toPluginListOriginal(input: string[]) {
    // enabled defaults to true for native plugins because they are always
    // enabled
    const nativePluginSet = new Set(this.mNativePlugins);
    return input.filter((name) => {
      if (nativePluginSet.has(name.toLowerCase())) {
        return true;
      }
      // a ghosted plugin still holds its place in the order
      const enabled = this.mPlugins[name.toLowerCase()]?.enabled;
      return enabled === true || enabled === "ghost";
    });
  }

  private toPluginListFallout4(input: string[]) {
    // LOOT and previous versions of Vortex don't store native plugins so
    // this has been handled this way for a while
    const nativePluginSet = new Set(this.mNativePlugins);
    return (
      input
        .filter((name) => !nativePluginSet.has(name.toLowerCase()))
        // only a plugin that is actually on gets the active marker; ghosted ones stay bare
        .map((name) => (this.mPlugins[name.toLowerCase()]?.enabled === true ? "*" + name : name))
    );
  }

  private enqueue(fn: () => Promise<void>): Promise<void> {
    this.mSerializeQueue = this.mSerializeQueue.then(fn);
    return this.mSerializeQueue;
  }

  private serialize(): Promise<void> {
    if (!this.mLoaded) {
      // this happens during initialization, when the persistor is initially created
      return Promise.resolve();
    }
    if (this.mExternalChoicePending) {
      // don't serialize while the user is deciding what to do about the files on disk
      return Promise.resolve();
    }
    if (!this.mSerializeScheduled) {
      this.mSerializeScheduled = true;
      // ensure we don't try to concurrently write the files
      void this.enqueue(async () => {
        if (this.mSerializeDelayMs > 0) {
          await delayed(this.mSerializeDelayMs);
        }
        try {
          await this.doSerialize();
        } catch (err) {
          // a write failure is already reported, so this is our own mistake
          this.recordFailure("failed to serialize plugin list", unknownToError(err));
        }
      });
    }
    return Promise.resolve();
  }

  private loadOrder(pluginId: string): number {
    const nativeIdx = this.mInstalledNative.indexOf(pluginId);
    if (nativeIdx !== -1) {
      return nativeIdx;
    }
    if (this.mPlugins[pluginId] === undefined) {
      return -1;
    }
    return this.mPlugins[pluginId].loadOrder + this.mInstalledNative.length;
  }

  private doSerialize(): Promise<void> {
    if (this.mPluginPath === undefined || this.mDataPath === undefined) {
      return Promise.resolve();
    }
    if (this.mExternalChoicePending) {
      return Promise.resolve();
    }
    if (this.mKnownPlugins === undefined) {
      return Promise.resolve();
    }
    const destPath = this.mPluginPath;
    const dataPath = this.mDataPath;

    this.mSerializing = true;
    this.mSerializeScheduled = false;

    // we need a list that includes all deployed plugins and only those,
    // sorted by their load order
    // this includes native plugins, which may be filtered out later, depending on the game
    // Blueprint plugins (Starfield) are excluded entirely: the game manages them
    // itself and strips any that appear in plugins.txt / loadorder.txt on launch.
    // a plugin without a position goes last
    const rank = (pluginId: string) => {
      const pos = this.loadOrder(pluginId);
      return pos < 0 ? Number.MAX_SAFE_INTEGER : pos;
    };
    const sorted: string[] = Object.keys(this.mKnownPlugins)
      .filter((pluginId) => !this.mBlueprintPluginIds.has(pluginId))
      .sort((lhs: string, rhs: string) => rank(lhs) - rank(rhs))
      .filter((pluginId) => pluginId !== undefined)
      .map((pluginId) => this.mKnownPlugins[pluginId]);

    return this.writeFiles(destPath, dataPath, sorted)
      .then((writtenAt) => {
        this.mFailed = false;
        this.mLastWriteTime = writtenAt;
      })
      .catch((err: unknown) => {
        const parsed = parseError(err);
        if (parsed.isTransient) {
          // the file is held by another process, quite possibly the game itself
          return;
        }
        // Disallow error reports for:
        //  - Permissions related issues
        //  - Missing files, as we're literally creating/writing them at the beginning of this
        //    chain; if one is missing that's guaranteed to be due to an external application
        //    removing it (AV or something else).
        const allowReport =
          parsed.data.kind !== "fs:no-permissions" && parsed.data.kind !== "fs:not-found";
        this.reportError("failed to write plugin list", parsed, { allowReport });
      })
      .finally(() => {
        this.mSerializing = false;
      });
  }

  /**
   * Writes both list files, then stamps the plugins so the game reads them in this order.
   * Resolves with the time plugins.txt was written.
   */
  private async writeFiles(
    destPath: QualifiedPath,
    dataPath: QualifiedPath,
    sorted: string[],
  ): Promise<Temporal.Instant> {
    const fs = window.api.fs;
    // this createDirectory should not be necessary
    await fs.createDirectory(destPath);
    const loadOrderFile = await resolvePluginFile(destPath, "loadorder.txt");
    const pluginsFile = await resolvePluginFile(destPath, "plugins.txt");
    await withFileRetry(() =>
      replaceFile(
        loadOrderFile,
        "# Automatically generated by Vortex\r\n" + sorted.join("\r\n"),
        "utf8",
      ),
    );
    const filtered: string[] = this.toPluginList(sorted);
    await withFileRetry(() =>
      replaceFile(
        pluginsFile,
        "# Automatically generated by Vortex\r\n" + filtered.join("\r\n") + "\r\n",
        "latin1",
      ),
    );
    this.mWritten = { loadorder: sorted, plugins: filtered };

    if (this.mPluginFormat === "original" && this.mControlOrder()) {
      const offset = 946684800;
      const oneDay = 24 * 60 * 60;
      for (const [idx, fileName] of sorted.entries()) {
        const mtime = Temporal.Instant.fromEpochMilliseconds((offset + oneDay * idx) * 1000);
        try {
          await withFileRetry(() => fs.setModifiedTime(dataPath.join(fileName), mtime));
        } catch (err) {
          // a plugin listed for a file that is no longer deployed
          if (parseError(err).data.kind !== "fs:not-found") {
            throw err;
          }
        }
      }
    }

    const written = await withFileRetry(() => fs.stat(pluginsFile));
    if (!written.exists) {
      throw new VortexError(`'${pluginsFile.value}' vanished right after it was written`, {
        kind: "fs:not-found",
        path: pluginsFile.value,
      });
    }
    return written.modifiedTime;
  }

  /** Whether a file still holds exactly the entries this persistor last wrote into it. */
  private holdsOurLastWrite(entries: string[], plugins: boolean): boolean {
    const ours = this.mWritten?.[plugins ? "plugins" : "loadorder"];
    return (
      ours !== undefined &&
      ours.length > 0 &&
      entries.length === ours.length &&
      entries.every((entry, idx) => entry.toLowerCase() === ours[idx].toLowerCase())
    );
  }

  private filterFileData(
    input: string,
    plugins: boolean,
    foreign?: { detected: boolean },
  ): string[] {
    const lines = input.split(/\r?\n/);

    const res = lines.filter((value: string) => {
      return !value.startsWith("#") && value.length > 0;
    });

    // the game stamps its own header into plugins.txt as it starts without touching the list,
    // so a header alone is not a change the user has anything to decide about
    if (
      (lines.length === 0 || lines[0].indexOf("generated by Vortex") === -1) &&
      !this.holdsOurLastWrite(res, plugins)
    ) {
      const header =
        lines.length === 0 || !lines[0].startsWith("#") ? "<empty>" : lines[0].slice(1).trim();
      if (foreign !== undefined) {
        foreign.detected = true;
      }
      log("info", "plugins file was changed by foreign application", {
        header,
        pluginstxt: plugins,
      });
    }

    return res;
  }

  private initFromKeyList(plugins: IPluginMap, keys: string[], enable: boolean, offset: number) {
    // plugins identifies files actually on disk, keys is from loadorder.txt or plugins.txt, can't
    // be sure if those files actually exist on disk, could be outdated

    let loadOrderPos = offset;
    const nativePluginSet = new Set<string>(this.mNativePlugins);
    // eliminate duplicates
    const transformedKeys = Array.from(new Set(keys.map((key) => key.toLowerCase())));
    transformedKeys.forEach((key: string) => {
      const keyEnabled = enable && (this.mPluginFormat === "original" || key[0] === "*");
      if (this.mPluginFormat === "fallout4" && key[0] === "*") {
        key = key.slice(1);
      }
      // ignore native plugins in all games (we have those in the list of "known" plugins but
      // for the load order we only store the "dynamic" plugins)
      if (nativePluginSet.has(key)) {
        return;
      }
      // ignore files that don't exist on disk
      if (plugins[key] === undefined) {
        plugins[key] = {
          enabled: false,
          loadOrder: -1,
        };
      }

      plugins[key].enabled = keyEnabled || nativePluginSet.has(key);
      if (plugins[key].loadOrder === -1) {
        plugins[key].loadOrder = loadOrderPos++;
      }
    });
    return loadOrderPos;
  }

  /**
   * For the old format where Vortex does not control the order, the game reads it off the file
   * times, so the plugins are ordered by when they were last written.
   */
  private async orderByFileTime(newPlugins: IPluginMap): Promise<void> {
    const dataPath = this.mDataPath;
    if (
      dataPath === undefined ||
      this.mPluginFormat !== "original" ||
      this.mControlOrder() ||
      this.mGameId === VortexGameId("skyrim")
    ) {
      return;
    }
    const entries: { fileName: string; fileTime: Temporal.Instant }[] = [];
    await withFileRetry(async () => {
      entries.length = 0;
      const listing = await window.api.fs.enumerateDirectory(dataPath, {
        includeStatus: true,
        types: "files",
      });
      for await (const [file, status] of listing) {
        if (newPlugins[toPluginId(file.basename)] !== undefined) {
          entries.push({ fileName: file.basename, fileTime: status.modifiedTime });
        }
      }
    });
    entries
      .sort((lhs, rhs) => Temporal.Instant.compare(lhs.fileTime, rhs.fileTime))
      .forEach((entry, idx) => {
        newPlugins[toPluginId(entry.fileName)].loadOrder = idx;
      });
  }

  private deserialize(retry: boolean = false, adoptForeign: boolean = false): Promise<void> {
    if (this.mPluginPath === undefined) {
      return Promise.resolve();
    }

    if (this.mExternalChoicePending && !adoptForeign) {
      return Promise.resolve();
    }

    const foreign = { detected: false };

    let offset = 0;

    const pluginDir = this.mPluginPath;

    const newPlugins: IPluginMap = {};

    const readFile = async (fileName: string) => {
      const file = await resolvePluginFile(pluginDir, fileName);

      return withFileRetry(() => window.api.fs.readFile(file));
    };

    let phaseOne: Promise<Uint8Array>;
    // for games with the old format we use the loadorder.txt file as reference for the
    // load order and only use the plugins.txt as "backup".
    // for newer games, since all plugins are listed, we don't really need the loadorder.txt
    // at all
    if (this.mPluginFormat === "original") {
      log("debug", "deserialize", {
        format: this.mPluginFormat,
        pluginPath: pluginDir.value,
      });
      phaseOne = readFile("loadorder.txt").then((data) => {
        const keys: string[] = this.filterFileData(
          Buffer.from(data).toString("utf-8"),
          false,
          foreign,
        );
        offset = this.initFromKeyList(newPlugins, keys, false, offset);
        return readFile("plugins.txt");
      });
    } else {
      phaseOne = readFile("plugins.txt");
    }
    return phaseOne
      .then((data) => {
        if (data.length === 0) {
          // not even a header? I don't trust this. Read once more, a moment later, in case we
          // caught a write mid-flight; an empty file is never the user's load order
          if (retry) {
            return this.recoverFromEmptyList(newPlugins);
          }
          return delayed(RETRY_DELAY_MS).then(() => this.deserialize(true, adoptForeign));
        }
        const keys: string[] = this.filterFileData(
          Buffer.from(data).toString("latin1"),
          true,
          foreign,
        );
        this.initFromKeyList(newPlugins, keys, true, offset);

        return this.orderByFileTime(newPlugins).then(() => {
          if (
            foreign.detected &&
            !adoptForeign &&
            this.mLoaded &&
            this.mOnExternalChange !== undefined
          ) {
            // a foreign rewrite while Vortex holds state for this game: the user decides
            this.promptExternalChange(PluginFileConflict.ForeignChange);
            return Promise.resolve();
          }
          this.adoptParsed(newPlugins);
          return Promise.resolve();
        });
      })
      .catch((err: unknown) => {
        if (parseError(err).data.kind === "fs:not-found") {
          this.mLoaded = true;
          return;
        }
        log("warn", "failed to read plugin file", {
          pluginPath: this.mPluginPath?.value,
          error: getErrorMessageOrDefault(err),
        });
        if (this.mRetryCounter > 0) {
          --this.mRetryCounter;
          this.scheduleRefresh(100);
        } else {
          // loaded, so enables still reach the file, but holding no load order for a file
          // that has one: the user decides before anything writes over it
          this.mLoaded = true;
          const firstFailure = !this.mFailed;
          this.reportError("failed to read plugin list", unknownToError(err));
          // one dialog per streak, since a kept file that is still unreadable lands back here
          if (firstFailure && this.mOnExternalChange !== undefined) {
            this.promptExternalChange(PluginFileConflict.Unreadable);
          }
        }
      });
  }

  /**
   * plugins.txt is still empty on the second read, so nobody was mid-write. What Vortex holds
   * in memory goes back to disk; with nothing in memory, loadorder.txt still has the order,
   * though not which plugins were enabled.
   */
  private async recoverFromEmptyList(newPlugins: IPluginMap): Promise<void> {
    // a game with only its own plugins and DLC leaves the file empty, so it only held a load
    // order if mods add plugins
    const lostLoadOrder = Object.keys(this.mKnownPlugins ?? {}).some((pluginId) =>
      this.mModPluginIds.has(pluginId),
    );
    if (lostLoadOrder) {
      this.recordFailure(
        "the plugin list on disk is empty",
        new Error("plugins.txt has no content, not even a header"),
      );
    }

    if (Object.keys(this.mPlugins).length > 0) {
      // The persistor must still count as loaded, or serialize() drops every write
      this.mLoaded = true;
      void this.serialize();
      return;
    }

    if (this.mPluginFormat !== "original") {
      // the old format has read loadorder.txt already
      try {
        const loadOrderFile = await resolvePluginFile(this.mPluginPath, "loadorder.txt");
        const data = await withFileRetry(() => window.api.fs.readFile(loadOrderFile));
        const keys = this.filterFileData(Buffer.from(data).toString("utf-8"), false);
        this.initFromKeyList(newPlugins, keys, false, 0);
      } catch (err) {
        log("info", "no load order to recover the emptied plugin list from", {
          error: getErrorMessageOrDefault(err),
        });
      }
    }
    if (Object.keys(newPlugins).length === 0) {
      this.mLoaded = true;
      return;
    }
    this.adoptParsed(newPlugins);
    if (lostLoadOrder) {
      this.mOnEmptyList?.();
    }
  }

  private scheduleRefresh(timeout: number) {
    if (this.mRefreshTimer !== null) {
      clearTimeout(this.mRefreshTimer);
    }
    this.mRefreshTimer = setTimeout(() => {
      this.mRefreshTimer = null;
      this.deserialize()
        .then(() => null)
        .catch((err: unknown) => {
          this.mOnError("Failed to synchronise plugin list", unknownToError(err));
        });
    }, timeout);
  }

  private startWatch() {
    this.stopWatch();

    if (this.mPluginPath === undefined) {
      return;
    }

    const watching = new AbortController();
    this.mWatch = watching;
    void this.watchPluginFiles(this.mPluginPath, watching.signal);
  }

  private async watchPluginFiles(directory: QualifiedPath, signal: AbortSignal) {
    try {
      const watcher = await window.api.fs.watchDirectory(directory, {
        signal,
      });
      for await (const events of watcher) {
        for (const event of events) {
          // a rescan or a change of either file: look at both
          if (event.kind === "rescan" || PLUGIN_FILE_NAMES.has(event.path.basename.toLowerCase())) {
            await this.checkForExternalWrite(directory);
            break;
          }
        }
      }
    } catch (err) {
      if (signal.aborted) {
        return;
      }
      // the watched directory going away is the game being moved or uninstalled, not our doing
      log("warn", "failed to look for plugin changes", {
        pluginPath: directory.value,
        error: getErrorMessageOrDefault(err),
      });
    }
  }

  /** Schedules a refresh if either plugin file was written by someone other than us. */
  private async checkForExternalWrite(path: QualifiedPath) {
    if (this.mSerializing) {
      return;
    }
    for (const fileName of PLUGIN_FILE_NAMES) {
      try {
        const pluginFile = await resolvePluginFile(path, fileName);
        const status = await withFileRetry(() => window.api.fs.stat(pluginFile));
        if (
          status.exists &&
          Temporal.Instant.compare(status.modifiedTime, this.mLastWriteTime) > 0
        ) {
          this.scheduleRefresh(500);
          return;
        }
      } catch (err) {
        const parsed = parseError(err);
        this.mOnError(`failed to read "${fileName}"`, parsed, {
          allowReport: parsed.data.kind !== "fs:no-permissions",
        });
      }
    }
  }

  private stopWatch() {
    this.mWatch?.abort();
    this.mWatch = undefined;
  }

  private reset(): Promise<void> {
    return Promise.resolve(this.mResetCallback())
      .then(() => {
        this.mRetryCounter = retryCount;
        return Promise.resolve();
      })
      .catch((err: unknown) => {
        this.reportError("failed to reset load order info", unknownToError(err));
      });
  }

  private adoptParsed(newPlugins: IPluginMap) {
    this.mPlugins = newPlugins;
    this.mLoaded = true;
    if (this.mResetCallback) {
      // reset() owns the retry counter and reports hydration failures
      void this.reset();
    }
    this.mFailed = false;
  }

  /**
   * Ask the user what to do about plugin files Vortex cannot account for, either because
   * something else rewrote them or because it could not read them. Runs detached from the
   * serialize queue (a pending dialog must not block writes); bursts of change events
   * collapse into the one open prompt. Keep re-parses the file at decision time; until then
   * nothing is written.
   */
  private promptExternalChange(reason: PluginFileConflict) {
    if (this.mExternalChoicePending) {
      return;
    }
    this.mExternalChoicePending = true;
    Promise.resolve(this.mOnExternalChange(reason))
      .then((choice) => {
        this.mExternalChoicePending = false;
        if (choice === "keep") {
          return this.deserialize(false, true);
        }
        // revert: rewrite the files from Vortex's own state
        return this.enqueue(() =>
          this.doSerialize().catch((err) => {
            log("error", "failed to revert external plugin file change", {
              error: getErrorMessageOrDefault(err),
            });
          }),
        );
      })
      .catch((err) => {
        this.mExternalChoicePending = false;
        log("warn", "failed to resolve external plugin file change", {
          error: getErrorMessageOrDefault(err),
        });
      });
  }
}

export default PluginPersistor;

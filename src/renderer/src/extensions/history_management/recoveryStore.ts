import { createHash, randomUUID } from "crypto";
import { constants, createReadStream } from "fs";
import * as fs from "fs/promises";
import * as path from "path";

import type { VortexGameId } from "@vortex/shared";

import type { IMod } from "../mod_management/types/IMod";

type Entry = { mod: IMod; enabledIn: string[]; digest: string; bytes: number };
export interface RecoveryBatch {
  id: string;
  game: VortexGameId;
  created: number;
  replacement: boolean;
  successor?: { digest: string; version?: string; installed: string; archive?: string };
  status: "prepared" | "removed" | "partial";
  items: Entry[];
  restored: string[];
}

const key = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const active = new Set<string>();
let queue: Promise<void> = Promise.resolve();
function exclusive<T>(run: () => Promise<T>) {
  const result = queue.then(run);
  queue = result.then(() => undefined, () => undefined);
  return result;
}

function child(dir: string, name: string) {
  if (!name || /[\\/:\0]|[. ]$/.test(name) || name === "." || name === "..") {
    throw new Error("Invalid recovery path");
  }
  return path.join(dir, name);
}

async function stat(file: string) {
  try {
    return await fs.lstat(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return undefined;
  }
}

async function directory(dir: string) {
  const info = await stat(dir);
  if (!info?.isDirectory() || info.isSymbolicLink()) {
    throw new Error("Missing or linked folder. Check the storage location: " + dir);
  }
}

// Walk one file at a time. Include names, folder structure and sizes in the digest.
// Never hardlink to staging: deployed files may still be edited through another link.
async function tree(source: string, destination?: string) {
  const hash = createHash("sha256");
  let bytes = 0;
  async function visit(dir: string, target?: string) {
    await directory(dir);
    if (target) await fs.mkdir(target);
    for (const name of (await fs.readdir(dir)).sort()) {
      const file = child(dir, name);
      const output = target && child(target, name);
      const info = await fs.lstat(file);
      if (info.isSymbolicLink()) throw new Error("Cannot snapshot a link: " + file);
      hash.update(JSON.stringify([name, info.isDirectory() ? "dir" : info.size]));
      if (info.isDirectory()) {
        await visit(file, output);
      } else {
        if (!info.isFile()) throw new Error("Unsupported recovery file: " + file);
        if (output) await fs.copyFile(file, output, constants.COPYFILE_EXCL);
        for await (const chunk of createReadStream(file)) hash.update(chunk);
        bytes += info.size;
      }
    }
    hash.update("]");
  }
  await visit(source, destination);
  return { digest: hash.digest("hex"), bytes };
}

async function save(dir: string, batch: RecoveryBatch) {
  const temp = path.join(dir, randomUUID() + ".tmp");
  await fs.writeFile(temp, JSON.stringify(batch), { flag: "wx", flush: true });
  await fs.rename(temp, path.join(dir, "record.json"));
}

async function read(root: string, id: string): Promise<RecoveryBatch> {
  if (!key.test(id)) throw new Error("Invalid recovery ID");
  await directory(root);
  const dir = child(root, id);
  await directory(dir);
  const file = path.join(dir, "record.json");
  if (!(await stat(file))?.isFile()) throw new Error("Recovery record unavailable");
  const batch: RecoveryBatch = JSON.parse(await fs.readFile(file, "utf8"));
  if (batch.id !== id || !Array.isArray(batch.items) || !Array.isArray(batch.restored)) {
    throw new Error("Invalid recovery record");
  }
  return batch;
}

async function list(root: string) {
  if (!(await stat(root))) return [];
  await directory(root);
  const records: RecoveryBatch[] = [];
  for (const id of await fs.readdir(root)) {
    if (key.test(id)) records.push(await read(root, id));
  }
  return records.sort((a, b) => b.created - a.created);
}

export const listRecovery = (root: string) => exclusive(() => list(root));

export function capture(root: string, staging: string, game: VortexGameId,
  items: Array<Pick<Entry, "mod" | "enabledIn">>, replacement: boolean) {
  return exclusive(async () => {
    await directory(staging);
    if (!(await stat(root))) await fs.mkdir(root);
    await directory(root);
    const id = randomUUID();
    const temp = child(root, id + ".pending");
    await fs.mkdir(temp);
    const batch: RecoveryBatch = { id, game, replacement, created: Date.now(),
      items: [], restored: [], status: "prepared" };
    try {
      for (const item of items) {
        const source = child(staging, item.mod.installationPath);
        const relative = path.relative(source, root);
        if (!relative || (!relative.startsWith("..") && !path.isAbsolute(relative))) {
          throw new Error("Recovery storage overlaps the mod folder");
        }
        const target = child(temp, String(batch.items.length));
        const snapshot = await tree(source, target);
        if ((await tree(target)).digest !== snapshot.digest) throw new Error("Backup verification failed");
        batch.items.push({ ...item, ...snapshot });
      }
      await save(temp, batch);
      await fs.rename(temp, child(root, id));
      active.add(id);
      return batch;
    } catch (error) {
      await fs.rm(temp, { recursive: true, force: true });
      throw error;
    }
  });
}

export async function verifyRemoval(batch: RecoveryBatch, mod: IMod, staging: string) {
  const item = batch.items.find(entry => entry.mod.id === mod.id);
  if (!item) return;
  if ((await tree(child(staging, mod.installationPath))).digest !== item.digest) {
    throw new Error("Files changed during removal. Kept the staged mod: " + mod.id);
  }
}

async function discard(root: string, id: string) {
  if (active.has(id) || pinned.has(id)) throw new Error("An operation is still in progress");
  await read(root, id);
  await fs.rm(child(root, id), { recursive: true });
}

export function finish(root: string, id: string, success: boolean) {
  return exclusive(async () => {
    try {
      const record = await read(root, id);
      record.status = success ? "removed" : "partial";
      await save(child(root, id), record);
    } finally {
      active.delete(id);
    }
    const completed = (await list(root)).filter(r => r.status === "removed" && !active.has(r.id));
    for (const old of completed.slice(20)) if (!pinned.has(old.id)) await discard(root, old.id);
  });
}

// The confirmation dialog owns the exact list. New arrivals can never be cleared by it.
export function clearRecovery(root: string, ids: string[]) {
  return exclusive(async () => {
    if (ids.some(id => active.has(id) || pinned.has(id))) throw new Error("Wait for active removals to finish");
    for (const id of ids) await discard(root, id);
  });
}

export function recover(root: string, id: string, index: number, staging: string,
  validate: (batch: RecoveryBatch, item: Entry) => void, register: (item: Entry) => void) {
  return exclusive(async () => {
    if (active.has(id)) throw new Error("Removal is still in progress");
    const batch = await read(root, id);
    const item = batch.items[index];
    if (!Number.isSafeInteger(index) || !item || batch.restored.includes(item.mod.id)) {
      throw new Error("Recovery entry unavailable");
    }
    validate(batch, item);
    await directory(staging);
    const target = child(staging, item.mod.installationPath);
    if (await stat(target)) throw new Error("Existing files would be overwritten. Restore cancelled.");
    const temp = child(staging, ".auraforge-" + randomUUID());
    const dir = child(root, id);
    try {
      const copy = await tree(child(dir, String(index)), temp);
      if (copy.digest !== item.digest || (await tree(temp)).digest !== item.digest) {
        throw new Error("Recovery files have changed. Restore cancelled.");
      }
      validate(batch, item);
      if (await stat(target)) throw new Error("The staging folder changed during restore");
      await fs.rename(temp, target);
    } catch (error) {
      await fs.rm(temp, { recursive: true, force: true });
      throw error;
    }
    register(item);
    batch.restored.push(item.mod.id);
    await save(dir, batch);
  });
}



// A match is recorded only by the installer that actually replaced this entry.
export function bindReplacement(root: string, id: string, staging: string, mod: IMod) {
  return exclusive(async () => {
    const record = await read(root, id);
    const previous = record.items[0]?.mod;
    if (!record.replacement || record.status !== "removed" || record.items.length !== 1 ||
        previous?.id !== mod.id || mod.state !== "installed" ||
        previous.installationPath !== mod.installationPath || record.successor) {
      throw new Error("Cannot identify the installed replacement");
    }
    await directory(staging);
    const { digest } = await tree(child(staging, mod.installationPath));
    record.successor = {
      digest, version: mod.attributes?.version, installed: String(mod.attributes?.installTime ?? ""),
      archive: mod.archiveId,
    };
    await save(child(root, id), record);
  });
}

const pinned = new Set<string>();

// Scope mechanical disable/install notifications to the user's replacement.
const operations = new Map<string, string>();
export function linkOperation(game: string, ids: string[], operation: string) {
  for (const id of ids) operations.set(JSON.stringify([game, id]), operation);
}
export function unlinkOperation(operation: string) {
  for (const [id, value] of operations) if (value === operation) operations.delete(id);
}
export function linkedOperation(game: string, ids: string[]) {
  const links = new Set(ids.map(id => operations.get(JSON.stringify([game, id]))));
  return links.size === 1 ? links.values().next().value : undefined;
}

export async function rollbackUpdate(root: string, id: string, staging: string,
  current: () => IMod | undefined, remove: (digest: string) => Promise<void>,
  restore: () => Promise<void>) {
  if (pinned.has(id)) throw new Error("Rollback already in progress");
  pinned.add(id);
  try {
    const expected = await exclusive(async () => {
      const record = await read(root, id);
      const old = record.items[0];
      const next = record.successor;
      const mod = current();
      if (!next || !mod || record.restored.length || record.status !== "removed" ||
          mod.state !== "installed" || mod.id !== old.mod.id ||
          mod.installationPath !== old.mod.installationPath || mod.archiveId !== next.archive ||
          mod.attributes?.version !== next.version ||
          String(mod.attributes?.installTime ?? "") !== next.installed) {
        throw new Error("This backup does not match the currently installed version.");
      }
      await directory(staging);
      const payload = child(child(root, id), "0");
      if ((await tree(payload)).digest !== old.digest) throw new Error("Backup verification failed");
      if ((await tree(child(staging, mod.installationPath))).digest !== next.digest ||
          current() !== mod) throw new Error("The updated mod changed. No files replaced.");
      return next.digest;
    });
    // The normal removal path first verifies a second backup, then undeploys.
    // It takes the cache lock itself, so never hold the queue while calling it.
    await remove(expected);
    if (current()) throw new Error("The current mod could not be removed.");
    await restore();
  } finally {
    pinned.delete(id);
  }
}


export function expireBackups(root: string, ids: string[]) {
  return exclusive(async () => {
    for (const id of ids) {
      if (!key.test(id) || pinned.has(id) || active.has(id) || !(await stat(child(root, id)))) continue;
      const record = await read(root, id);
      if (record.status === "removed") await discard(root, id);
    }
  });
}

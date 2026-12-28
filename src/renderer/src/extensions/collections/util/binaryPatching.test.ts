import { mkdir, readFile, rm, truncate, writeFile } from "node:fs/promises";
import * as path from "node:path";

import { expect, onTestFinished, vi } from "vitest";

import {
  makeDownload,
  makeInstalledCollection,
  makeMod,
  makeReference,
  makeRule,
} from "../../../test-utils/builders";
import { type IHarnessFixtures, test } from "../../../test-utils/harnessTest";
import { makeTempDir } from "../../../test-utils/tempDir";
import type { IMod, IModReference, IModRule } from "../../mod_management/types/IMod";
import { PATCHES_PATH } from "../constants";
import {
  applyPatches,
  findRepatchedMembers,
  scanForDiffs,
  waitForPendingPatches,
} from "./binaryPatching";

// node-7z shells out to a real 7z binary, so the archive listing is a stub
const archive = vi.hoisted(() => ({
  entries: [] as Array<{ name: string; attr: string; crc: string }>,
}));
vi.mock("node-7z", () => ({
  default: class {
    list = async (
      _archivePath: string,
      _options: unknown,
      onEntries: (entries: typeof archive.entries) => Promise<void>,
    ) => onEntries(archive.entries);
  },
}));

// the CRC32 of a file of 2 GiB of zero bytes
const TWO_GIB_ZEROS_CRC = "4DBDF21C";
const GAME_ID = "skyrimse";
const STAGED_FILE = "big.ba2";

// window.api.bsdiff forwards to the main process; the patch stub writes "patched" as the output
function stubBsdiff() {
  const bsdiff = {
    diff: vi.fn(async () => undefined),
    patch: vi.fn((_oldPath: string, outputPath: string) => writeFile(outputPath, "patched")),
  };
  vi.stubGlobal("api", { ...window.api, bsdiff });
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
  return bsdiff;
}

// stages STAGED_FILE in the mod as 2 GiB of zero bytes
async function stageTwoGiBFile(stagingPath: string, mod: IMod): Promise<string> {
  const filePath = path.join(stagingPath, mod.installationPath, STAGED_FILE);
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, "");
  await truncate(filePath, 2 * 1024 * 1024 * 1024);
  return filePath;
}

test("finds no edits in a staged 2 GiB file that matches its archive", async ({ makeApi }) => {
  const stagingPath = await makeTempDir("binary-patching-");
  const mod = makeMod({ archiveId: "dl-1", installationPath: "mod-1" });
  await stageTwoGiBFile(stagingPath, mod);
  // 7z lists CRCs in lower case
  archive.entries = [{ name: STAGED_FILE, attr: "A", crc: TWO_GIB_ZEROS_CRC.toLowerCase() }];
  const bsdiff = stubBsdiff();

  const { api } = makeApi({
    mods: { [GAME_ID]: { [mod.id]: mod } },
    downloads: {
      [mod.archiveId]: makeDownload({ state: "finished", localPath: `${mod.installationPath}.7z` }),
    },
    installPath: { [GAME_ID]: stagingPath },
  });
  api.events.on(
    "simulate-installer",
    (
      _gameId: string,
      _archiveId: string,
      _options: unknown,
      onInstalled: (...args: unknown[]) => void,
    ) =>
      onInstalled(
        { instructions: [{ type: "copy", source: STAGED_FILE, destination: STAGED_FILE }] },
        stagingPath,
      ),
  );

  const patches = await scanForDiffs(
    api,
    GAME_ID,
    mod.id,
    path.join(stagingPath, "out"),
    () => undefined,
  );
  expect(patches).toEqual({});
  expect(bsdiff.diff).not.toHaveBeenCalled();
}, 60_000);

test("applies a collection patch to a staged 2 GiB file", async ({ makeApi }) => {
  const stagingPath = await makeTempDir("binary-patching-");
  const mod = makeMod({ installationPath: "mod-1" });
  const collection = makeInstalledCollection({ installationPath: "collection-1" });
  const stagedPath = await stageTwoGiBFile(stagingPath, mod);
  const patchPath = path.join(
    stagingPath,
    collection.installationPath,
    PATCHES_PATH,
    "Mod One",
    `${STAGED_FILE}.diff`,
  );
  await mkdir(path.dirname(patchPath), { recursive: true });
  await writeFile(patchPath, "");
  stubBsdiff();

  const { api, errorNotifications } = makeApi({
    mods: { [GAME_ID]: { [mod.id]: mod, [collection.id]: collection } },
    installPath: { [GAME_ID]: stagingPath },
  });

  await applyPatches(api, collection, GAME_ID, "Mod One", mod.id, {
    [STAGED_FILE]: TWO_GIB_ZEROS_CRC,
  });
  expect(errorNotifications).toEqual([]);
  expect(await readFile(stagedPath, "utf8")).toBe("patched");
}, 60_000);

// the CRC32 of an empty file
const EMPTY_CRC = "00000000";

// stages an empty STAGED_FILE in the mod and its patch in the collection, and records the
// patches on the mod as the install does before they are applied
async function stagePatchedMember(makeApi: IHarnessFixtures["makeApi"]) {
  const stagingPath = await makeTempDir("binary-patching-");
  const patches = { [STAGED_FILE]: EMPTY_CRC };
  const mod = makeMod({ installationPath: "mod-1", attributes: { patches } });
  const collection = makeInstalledCollection({ installationPath: "collection-1" });
  const stagedPath = path.join(stagingPath, mod.installationPath, STAGED_FILE);
  await mkdir(path.dirname(stagedPath), { recursive: true });
  await writeFile(stagedPath, "");
  const patchPath = path.join(
    stagingPath,
    collection.installationPath,
    PATCHES_PATH,
    "Mod One",
    `${STAGED_FILE}.diff`,
  );
  await mkdir(path.dirname(patchPath), { recursive: true });
  await writeFile(patchPath, "");
  const harness = makeApi({
    mods: { [GAME_ID]: { [mod.id]: mod, [collection.id]: collection } },
    installPath: { [GAME_ID]: stagingPath },
  });
  return { ...harness, mod, collection, patches };
}

test("clears the mod's patch record when a patch fails, so a later pass retries it", async ({
  makeApi,
}) => {
  const bsdiff = stubBsdiff();
  bsdiff.patch.mockRejectedValue(new Error("hdiffz failed with exit code 2"));
  const { api, getState, errorNotifications, mod, collection, patches } =
    await stagePatchedMember(makeApi);

  await applyPatches(api, collection, GAME_ID, "Mod One", mod.id, patches);

  expect(errorNotifications.map((n) => n.title)).toEqual(["failed to patch"]);
  expect(getState().persistent.mods[GAME_ID][mod.id].attributes?.patches).toBeUndefined();
});

test("keeps the mod's patch record when every patch applies", async ({ makeApi }) => {
  stubBsdiff();
  const { api, getState, errorNotifications, mod, collection, patches } =
    await stagePatchedMember(makeApi);

  await applyPatches(api, collection, GAME_ID, "Mod One", mod.id, patches);

  expect(errorNotifications).toEqual([]);
  expect(getState().persistent.mods[GAME_ID][mod.id].attributes?.patches).toEqual(patches);
});

test("reports a mod file moved away during its patch as missing", async ({ makeApi }) => {
  const bsdiff = stubBsdiff();
  // a move deployment takes the staged file away while its patch waits for the patcher
  bsdiff.patch.mockImplementation(async (oldPath: string) => {
    await rm(oldPath);
    throw new Error("hdiffz failed with exit code 2");
  });
  const { api, errorNotifications, mod, collection, patches } = await stagePatchedMember(makeApi);

  await applyPatches(api, collection, GAME_ID, "Mod One", mod.id, patches);

  expect(errorNotifications).toHaveLength(1);
  expect(errorNotifications[0].message).toMatchObject({ "Mod file": "missing" });
});

test("a deployment waits for a patch that is still running", async ({ makeApi }) => {
  const bsdiff = stubBsdiff();
  let finishPatch: () => void = () => undefined;
  bsdiff.patch.mockImplementation(
    (_oldPath: string, outputPath: string) =>
      new Promise<void>((resolve) => {
        finishPatch = () => {
          void writeFile(outputPath, "patched").then(() => resolve());
        };
      }),
  );
  const { api, mod, collection, patches } = await stagePatchedMember(makeApi);

  // started the way the collection driver starts it: not awaited
  const patching = applyPatches(api, collection, GAME_ID, "Mod One", mod.id, patches);
  let deployMayStart = false;
  const deploy = waitForPendingPatches().then(() => {
    deployMayStart = true;
  });
  await vi.waitFor(() => expect(bsdiff.patch).toHaveBeenCalled());
  expect(deployMayStart).toBe(false);

  finishPatch();
  await patching;
  await deploy;
  expect(deployMayStart).toBe(true);
});

// a collection revision on disk that patches STAGED_FILE of the mod it lists as `name`, and its rule.
// The checksum in the rule is the unpatched file's, so it is the same for every patch.
async function makePatchingRevision(patch: string | undefined, name = "Mod One") {
  const collectionPath = await makeTempDir("binary-patching-");
  if (patch !== undefined) {
    const patchPath = path.join(collectionPath, PATCHES_PATH, name, `${STAGED_FILE}.diff`);
    await mkdir(path.dirname(patchPath), { recursive: true });
    await writeFile(patchPath, patch);
  }
  return { collectionPath, rule: makePatchRule({ description: name }) };
}

const makePatchRule = (reference: Partial<IModReference> = {}, overrides: Partial<IModRule> = {}) =>
  makeRule({
    reference: makeReference({ tag: "member", ...reference }),
    patches: { [STAGED_FILE]: EMPTY_CRC },
    ...overrides,
  });

const patchedMember = makeMod({
  id: "patched",
  attributes: { referenceTag: "member", patches: { [STAGED_FILE]: EMPTY_CRC } },
});

// the ids of the members to patch again when a collection that patched `patchedMember` is updated
async function repatchedIds(
  oldRevision: Awaited<ReturnType<typeof makePatchingRevision>>,
  newRevision: Awaited<ReturnType<typeof makePatchingRevision>>,
  { newRule = newRevision.rule, others = [] }: { newRule?: IModRule; others?: IMod[] } = {},
) {
  const collection = makeInstalledCollection({ rules: [oldRevision.rule] });
  const mods = Object.fromEntries(
    [...others, collection, patchedMember].map((mod) => [mod.id, mod]),
  );
  const result = await findRepatchedMembers(
    mods,
    collection.id,
    [newRule],
    oldRevision.collectionPath,
    newRevision.collectionPath,
  );
  return result.changed.map((mod) => mod.id);
}

test.for([
  { what: "a changed patch", patches: ["one", "two"], expected: ["patched"] },
  { what: "the same patch", patches: ["one", "one"], expected: [] },
  { what: "a missing old patch", patches: [undefined, "two"], expected: ["patched"] },
  { what: "a missing new patch", patches: ["one", undefined], expected: [] },
])("finds the members to patch again: $what", async ({ patches, expected }) => {
  const oldRevision = await makePatchingRevision(patches[0]);
  const newRevision = await makePatchingRevision(patches[1]);

  expect(await repatchedIds(oldRevision, newRevision)).toEqual(expected);
});

test("compares the patches of a mod the curator renamed between two revisions", async () => {
  const oldRevision = await makePatchingRevision("one");

  const unchanged = await makePatchingRevision("one", "Renamed Mod");
  expect(await repatchedIds(oldRevision, unchanged)).toEqual([]);

  const changed = await makePatchingRevision("two", "Renamed Mod");
  expect(await repatchedIds(oldRevision, changed)).toEqual(["patched"]);
});

test("leaves an optional member alone, an update doesn't install it again", async () => {
  const oldRevision = await makePatchingRevision("one");
  const newRevision = await makePatchingRevision("two");
  const newRule = makePatchRule({ description: "Mod One" }, { type: "recommends" });

  expect(await repatchedIds(oldRevision, newRevision, { newRule })).toEqual([]);
});

test.for([
  { what: "patches", rule: makePatchRule(), expected: [] },
  {
    what: "patches but skipped",
    rule: makePatchRule({}, { ignored: true }),
    expected: ["patched"],
  },
  {
    what: "uses unpatched",
    rule: makePatchRule({}, { patches: undefined }),
    expected: ["patched"],
  },
])("a member that another collection $what", async ({ rule, expected }) => {
  const oldRevision = await makePatchingRevision("one");
  const newRevision = await makePatchingRevision("two");
  const others = [makeInstalledCollection({ id: "collection-2", rules: [rule] })];

  expect(await repatchedIds(oldRevision, newRevision, { others })).toEqual(expected);
});

test("picks the patched copy when an unpatched copy of the mod is installed too", async () => {
  const oldRevision = await makePatchingRevision("one");
  const newRevision = await makePatchingRevision("two");
  const others = [makeMod({ id: "unpatched", attributes: { referenceTag: "member" } })];

  expect(await repatchedIds(oldRevision, newRevision, { others })).toEqual(["patched"]);
});

test("lists a member that the new revision no longer patches as dropped", async () => {
  const { collectionPath, rule } = await makePatchingRevision("one");
  const collection = makeInstalledCollection({ rules: [rule] });
  const newRule = makePatchRule({}, { patches: undefined });
  const find = (mods: IMod[], newRules: IModRule[]) =>
    findRepatchedMembers(
      Object.fromEntries(mods.map((mod) => [mod.id, mod])),
      collection.id,
      newRules,
      collectionPath,
      collectionPath,
    );

  const members = [collection, patchedMember];
  expect(await find(members, [newRule])).toEqual({ changed: [], dropped: [patchedMember] });
  expect(await find(members, [rule])).toEqual({ changed: [], dropped: [] });
  // removed from the collection
  expect(await find(members, [])).toEqual({ changed: [], dropped: [] });
  // another collection still patches it
  const other = makeInstalledCollection({ id: "collection-2", rules: [rule] });
  expect(await find([...members, other], [newRule])).toEqual({ changed: [], dropped: [] });
});

import type { VortexGameId } from "@vortex/shared";

import type { IDownload } from "../../../download_management/types/IDownload";
import getDownloadGames from "../../../download_management/util/getDownloadGames";
import type { IProfileMod } from "../../../profile_management/types/IProfile";
import type { IMod } from "../../types/IMod";
import type { IModWithState } from "../../types/IModProps";
import { sameItems } from "../keep_same_lists/keepSameLists";
import groupMods, { type IGroupingOptions } from "../modGrouping";

export interface IModsTableDataInput {
  /** The game whose downloads are listed. */
  gameId: VortexGameId;
  /** The game's mods. */
  mods: { [modId: string]: IMod };
  /** Each mod's state in the active profile. */
  modState: { [modId: string]: IProfileMod };
  /** The finished downloads, of any game. */
  downloads: { [downloadId: string]: IDownload };
  /** What the attribute extractors found for each download, once they have. */
  downloadInfo: ReadonlyMap<IDownload, object>;
}

export interface IModsTableData {
  /** Every mod with its state, and each download not installed as a mod of its own. */
  modsWithState: { [modId: string]: IModWithState };
  /** Each mod's versions, by the id of the one shown, which comes first. */
  groupedMods: { [modId: string]: IModWithState[] };
  /** The version shown of each mod, by its id. */
  primaryMods: { [modId: string]: IModWithState };
}

const GROUPING: IGroupingOptions = { groupBy: "file", multipleEnabled: false };

/** The versions of a mod are only ever found among those sharing its Nexus mod or collection. */
const bucketOf = (mod: IModWithState) =>
  String(mod.attributes?.modId ?? mod.attributes?.collectionSlug);

const modRow = (mod: IMod, state: IProfileMod | undefined): IModWithState => ({
  ...mod,
  enabled: false,
  ...state,
});

const downloadRow = (id: string, download: IDownload, info: object): IModWithState => ({
  id,
  state: "downloaded",
  archiveId: id,
  type: "",
  installationPath: undefined,
  enabled: null,
  enabledTime: 0,
  attributes: {
    ...info,
    // The archive's time as the number it is, as the classic table's rebuild gives it, so an
    // extension's attribute reads the same in either table.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the type doesn't allow the number
    installTime: download.fileTime as unknown as Date,
    wasInstalled: download.installed !== undefined,
  },
});

const sameEntries = <T>(a: { [key: string]: T }, b: { [key: string]: T }) => {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => a[key] === b[key]);
};

/**
 * Builds the mods as the Mods table lists them, the way the classic table's rebuild does, from
 * what changed since the last call only: a mod is joined with its state again only once either
 * changes, and its versions grouped again only among those that share its Nexus mod. So it can
 * run on every change to the store, rather than after a pause in them.
 */
export const makeModsTableData = () => {
  const modRows = new Map<string, { mod: IMod; state?: IProfileMod; row: IModWithState }>();
  const downloadRows = new Map<string, { download: IDownload; info: object; row: IModWithState }>();
  let buckets = new Map<string, { members: IModWithState[]; groups: IModWithState[][] }>();
  let last: IModsTableData = { modsWithState: {}, groupedMods: {}, primaryMods: {} };

  const rowsFor = ({ gameId, mods, modState, downloads, downloadInfo }: IModsTableDataInput) => {
    const rows: { [modId: string]: IModWithState } = {};
    const installed = new Set<string>();

    for (const [id, mod] of Object.entries(mods)) {
      if (mod.archiveId) {
        installed.add(mod.archiveId);
      }
      const kept = modRows.get(id);
      const state = modState[id];
      if (kept?.mod === mod && kept.state === state) {
        rows[id] = kept.row;
        continue;
      }
      rows[id] = modRow(mod, state);
      modRows.set(id, { mod, state, row: rows[id] });
    }

    for (const [id, download] of Object.entries(downloads)) {
      if (
        download.state !== "finished" ||
        installed.has(id) ||
        !getDownloadGames(download).includes(gameId)
      ) {
        continue;
      }
      const info = downloadInfo.get(download);
      const kept = downloadRows.get(id);
      // A replaced download keeps its row until what's found for it now is known.
      if (!info) {
        if (kept) {
          rows[id] = kept.row;
        }
        continue;
      }
      if (kept?.download === download && kept.info === info) {
        rows[id] = kept.row;
        continue;
      }
      rows[id] = downloadRow(id, download, info);
      downloadRows.set(id, { download, info, row: rows[id] });
    }

    for (const id of modRows.keys()) {
      if (!mods[id]) {
        modRows.delete(id);
      }
    }
    // An installed one's too, or uninstalling it would show its old row until it's looked at again.
    for (const id of downloadRows.keys()) {
      if (!downloads[id] || installed.has(id)) {
        downloadRows.delete(id);
      }
    }

    return rows;
  };

  return (input: IModsTableDataInput): IModsTableData => {
    const modsWithState = rowsFor(input);
    if (sameEntries(modsWithState, last.modsWithState)) {
      return last;
    }

    const members = new Map<string, IModWithState[]>();
    for (const mod of Object.values(modsWithState)) {
      const key = bucketOf(mod);
      const bucket = members.get(key);
      if (bucket) {
        bucket.push(mod);
      } else {
        members.set(key, [mod]);
      }
    }

    const nextBuckets = new Map<string, { members: IModWithState[]; groups: IModWithState[][] }>();
    const groupedMods: IModsTableData["groupedMods"] = {};
    const primaryMods: IModsTableData["primaryMods"] = {};
    for (const [key, bucket] of members) {
      const kept = buckets.get(key);
      const groups =
        kept && sameItems(kept.members, bucket) ? kept.groups : groupMods(bucket, GROUPING);
      nextBuckets.set(key, { members: bucket, groups });
      for (const group of groups) {
        groupedMods[group[0].id] = group;
        primaryMods[group[0].id] = group[0];
      }
    }

    buckets = nextBuckets;
    last = { modsWithState, groupedMods, primaryMods };
    return last;
  };
};

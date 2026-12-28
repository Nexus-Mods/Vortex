import { redactUrlForLog, unknownToError } from "@vortex/shared";
import * as _ from "lodash";
import minimatch from "minimatch";
import type { ILookupResult, IReference, IRule } from "modmeta-db";
import normalizeUrl from "normalize-url";
import * as semver from "semver";

import type { IExtensionApi } from "../../../types/IExtensionContext";
import type { IDownload } from "../../../types/IState";
import { modRuleId } from "../../../util/collectionInstallSession";
import ConcurrencyLimiter from "../../../util/ConcurrencyLimiter";
import { NotFound, ProcessCanceled, UserCanceled } from "../../../util/CustomErrors";
import { log } from "../../../util/log";
import { activeGameId } from "../../../util/selectors";
import { getSafe } from "../../../util/storeHelper";
import { semverCoerce, truthy } from "../../../util/util";
import type { IDependency, ILookupResultEx } from "../types/IDependency";
import type { IDownloadHint, IMod, IModReference, IModRule } from "../types/IMod";
import { findModByRef } from "./findModByRef";
import { isFuzzyVersion } from "./isFuzzyVersion";
import { rulePhase } from "./rulePhase";
import testModReference, {
  downloadReferenceTags,
  isLatestMemberRef,
  isOptionalRule,
  ruleInstallSpec,
  testRefByIdentifiers,
} from "./testModReference";
import type { IModLookupInfo } from "./testModReference";

/**
 * Whether a rule is an optional (recommends) member the user has selected. Undecided (ignored
 * undefined) counts as selected, as it does for the dependency gather: the collection install
 * defaults every undecided optional to skipped before it gathers anything, so an undecided one
 * left after that is one the install would gather anyway. The single definition of "selected",
 * shared by the members still to install and the installed members still to enable, so the two
 * can't disagree about the same rule.
 */
export function isSelectedOptionalRule(rule: IModRule): boolean {
  return isOptionalRule(rule) && !rule.ignored;
}

/**
 * The selected optional members (isSelectedOptionalRule) that still need installing - not already
 * installed with the wanted install spec. Drives the trailing optional phase from the LIVE rules so
 * a mid-install "Stop Ignoring" is picked up (the start snapshot missed it). Keyed off the durable
 * `ignored` flag, so it reflects the user's current choice.
 */
export function selectedOptionalRules(rules: IModRule[], mods: Record<string, IMod>): IModRule[] {
  return (rules ?? []).filter(
    (rule) =>
      isSelectedOptionalRule(rule) &&
      findModByRef(rule.reference, mods, undefined, ruleInstallSpec(rule)) === undefined,
  );
}

/**
 * The selected optional members (isSelectedOptionalRule) whose mod is already installed with the
 * wanted install spec, each paired with that mod. The counterpart of selectedOptionalRules: those
 * still need installing, these only need enabling in the profile the collection is installed to.
 */
export function installedSelectedOptionals(
  rules: IModRule[],
  mods: Record<string, IMod>,
): Array<{ rule: IModRule; mod: IMod }> {
  return (rules ?? []).flatMap((rule) => {
    if (!isSelectedOptionalRule(rule)) {
      return [];
    }
    const mod = findModByRef(rule.reference, mods, undefined, ruleInstallSpec(rule));
    return mod === undefined ? [] : [{ rule, mod }];
  });
}

interface IBrowserResult {
  url: string | (() => PromiseLike<string>);
  referer?: string | (() => PromiseLike<string>);
}

/** A hint's URL for the log; one that is only resolved on demand has no value yet. */
function loggableHintUrl(value: IBrowserResult["url"] | undefined): string | undefined {
  if (value === undefined) return undefined;
  return typeof value === "string" ? redactUrlForLog(value) : "<resolved on demand>";
}

function newerSort(lhs: IDownload, rhs: IDownload): number {
  const lVersion = semver.coerce(getSafe(lhs, ["modInfo", "version"], undefined));
  const rVersion = semver.coerce(getSafe(rhs, ["modInfo", "version"], undefined));

  if (lVersion !== null && rVersion !== null) {
    return semver.compare(rVersion, lVersion);
  }

  return rhs.fileTime - lhs.fileTime;
}

function browseForDownload(
  api: IExtensionApi,
  url: string,
  instruction: string,
): Promise<IBrowserResult> {
  return new Promise((resolve, reject) => {
    let lookupResult: PromiseLike<{ url: string; referer: string }>;

    const doLookup = () => {
      if (lookupResult === undefined) {
        lookupResult = api
          .emitAndAwait("browse-for-download", url, instruction, true)
          .then((resultList: string[]) => {
            if (resultList.length === 0) {
              return undefined;
            }
            if (resultList[0].startsWith("err:")) {
              const msg = resultList[0].slice(4);
              if (msg === "skip") {
                return Promise.reject(new UserCanceled(true));
              } else if (msg === "cancel") {
                return Promise.reject(new UserCanceled(false));
              }
              return Promise.reject(new Error(msg));
            }
            const [dlUrl, referer] = resultList[0].split("<");
            return { url: dlUrl, referer };
          });
      }
      return lookupResult;
    };

    return resolve({
      url: () => doLookup().then((out) => Promise.resolve(out?.url)),
      referer: () => doLookup().then((out) => out?.referer),
    });
  });
}

function lookupDownloadHint(api: IExtensionApi, input: IDownloadHint): Promise<IBrowserResult> {
  if (input === undefined) {
    return Promise.resolve(undefined);
  }

  if (input.mode === "direct") {
    try {
      const urlNorm = normalizeUrl(input.url ?? "", { defaultProtocol: "https:" });
      return Promise.resolve({ url: urlNorm });
    } catch (err) {
      return Promise.reject(
        new NotFound(`Invalid url set for external dependency: "${input.url ?? "<unset>"}"`),
      );
    }
  } else if (input.mode === "browse" || (input.mode === "manual" && input.url)) {
    let urlNorm: string;
    try {
      urlNorm = normalizeUrl(input.url ?? "", { defaultProtocol: "https:" });
    } catch (err) {
      return Promise.reject(
        new NotFound(`Invalid url set for external dependency: "${input.url ?? "<unset>"}"`),
      );
    }
    return browseForDownload(api, urlNorm, input.instructions)
      .then((result) => {
        if (result === undefined) {
          return Promise.reject(new NotFound("No download found browsing url"));
        } else {
          return Promise.resolve(result);
        }
      })
      .catch((err) => {
        if (err instanceof UserCanceled) {
          return Promise.reject(new UserCanceled(err.skipped ?? true));
        } else {
          return Promise.reject(err);
        }
      });
  } else {
    return Promise.reject(new ProcessCanceled(input.instructions));
  }
}

function makeLookupResult(lookup: ILookupResult, fromHint: IBrowserResult): ILookupResultEx {
  if (fromHint === undefined) {
    return lookup;
  }

  return _.merge(lookup, {
    value: {
      sourceURI: fromHint.url,
      referer: fromHint.referer,
    },
  });
}

function lookupFulfills(lookup: ILookupResult, reference: IReference) {
  const { fileExpression, fileMD5, fileSize, gameId, logicalFileName, versionMatch } = reference;
  if (lookup === undefined) {
    return false;
  }
  const { value } = lookup;

  // When using exact version matching (non-fuzzy), also require fileId to match.
  // This prevents incorrectly deduplicating different files from the same mod
  // (same modId but different fileId) when they are meant to be installed separately.
  const refRepo = (reference as IModReference).repo;
  if (refRepo?.fileId !== undefined && !isFuzzyVersion(versionMatch)) {
    const lookupFileId = value?.details?.fileId?.toString();
    if (lookupFileId !== undefined && lookupFileId !== refRepo.fileId) {
      return false;
    }
  }

  return (
    (gameId === undefined || gameId === value.gameId) &&
    (fileMD5 === undefined || fileMD5 === value.fileMD5) &&
    (fileSize === undefined || fileSize === value.fileSizeBytes) &&
    (logicalFileName === undefined || logicalFileName === value.logicalFileName) &&
    (fileExpression === undefined ||
      (value.fileName !== undefined && minimatch(value.fileName, fileExpression))) &&
    (versionMatch === undefined || semver.satisfies(semver.coerce(value.fileVersion), versionMatch))
  );
}

function tagDuplicates(input: IDependencyNode[]): Promise<IDependencyNode[]> {
  // for all dependencies, figure out which of the other dependencies
  // would be solved by the same lookup result, sorted by the number of
  // collaterals it would fulfill
  const temp = input
    .map((dep) => ({
      dep,
      collateral: input.filter(
        (inner) => inner !== dep && lookupFulfills(dep.lookupResults[0], inner.reference),
      ),
    }))
    .sort((lhs, rhs) => {
      if (lhs.collateral.length !== rhs.collateral.length) {
        return rhs.collateral.length - lhs.collateral.length;
      } else {
        const fileVerL = lhs.dep.lookupResults[0]?.value?.fileVersion ?? "0.0.1";
        const fileVerR = rhs.dep.lookupResults[0]?.value?.fileVersion ?? "0.0.1";
        try {
          // within blocks of equal number of collaterals, consider the newer versions
          // before the ones with lower version
          return semver.compare(semverCoerce(fileVerR), semverCoerce(fileVerL));
        } catch (err) {
          log("error", "failed to compare version", {
            lhs: fileVerL,
            rhs: fileVerR,
          });
          return fileVerR.localeCompare(fileVerL);
        }
      }
    });

  // now starting with the largest set of "collateral" fulfillments filter
  // those from the result
  // theoretically this may not produce ideal results, multiple smaller sets may eliminate
  // more collaterals than one large set but in practice I don't think this is going to be
  // relevant.
  // If this turns out to be a real problem, a much more complex recursive algorithm will
  // be necessary but I believe that to be very hypothetical.

  // tslint:disable-next-line:prefer-for-of
  for (let i = 0; i < temp.length; ++i) {
    if (!temp[i].dep.redundant) {
      temp[i].collateral.forEach((collateralItem) => {
        // we can't store the index before because the list got sorted in the meantime
        // so we have to go searching for each collateral again
        const collateralIdx = temp.findIndex((iter) => iter.dep === collateralItem);
        // tag items as redundant, this way they will get filtered out later, including
        // their own dependencies
        temp[collateralIdx].dep.redundant = true;
      });
    }
  }

  return Promise.resolve(temp.filter((iter) => iter !== null).map((iter) => iter.dep));
}

export function lookupFromDownload(download: IDownload): IModLookupInfo {
  // depending on where Vortex got the id (metadb, rest api or graph api and in which version,
  // the modid/fileid may be stored in different places).
  // Newer versions should be more consistent but existing downloads may still be messy
  const modId =
    download.modInfo?.meta?.details?.modId ??
    download.modInfo?.nexus?.ids?.modId ??
    download.modInfo?.ids?.modId;

  const fileId =
    download.modInfo?.meta?.details?.fileId ??
    download.modInfo?.nexus?.ids?.fileId ??
    download.modInfo?.ids?.fileId;

  return {
    fileMD5: download.fileMD5,
    fileName: download.localPath,
    fileSizeBytes: download.size,
    version: download.modInfo?.version ?? download.modInfo?.meta?.fileVersion,
    logicalFileName: download.modInfo?.name ?? download.modInfo?.meta?.logicalFileName,
    game: download.game,
    source: download.modInfo?.source,
    referenceTag: download.modInfo?.referenceTag,
    referenceTags: download.modInfo?.referenceTags,
    modId,
    fileId,
  };
}

export function findDownloadByRef(
  reference: IReference,
  downloads: { [dlId: string]: IDownload },
): string {
  if (!reference) {
    return undefined;
  }
  const latest = isLatestMemberRef(reference as IModReference);
  if (reference["md5Hint"] !== undefined && !latest) {
    const result = Object.keys(downloads).find(
      (dlId) => downloads[dlId].fileMD5 === reference["md5Hint"],
    );
    if (result !== undefined) {
      return result;
    }
  }

  if (
    isFuzzyVersion(reference.versionMatch) &&
    reference.fileMD5 !== undefined &&
    (reference.logicalFileName !== undefined || reference.fileExpression !== undefined)
  ) {
    reference = _.omit(reference, ["fileMD5"]);
  }

  // Downloads don't contain patch/fileList/installerChoices info, so exclude
  // these from matching to avoid false negatives
  reference = _.omit(reference, ["patches", "fileList", "installerChoices"]);

  try {
    const fuzzy = isFuzzyVersion(reference.versionMatch);
    const fileExpression = reference?.fileExpression || reference?.logicalFileName;
    const bundled = fileExpression && fileExpression.toLowerCase().startsWith("bundled");

    const existing: string[] = Object.keys(downloads)
      .filter((dlId: string): boolean => {
        const download: IDownload = downloads[dlId];
        const isRelevantDownload =
          download.game.includes(reference.gameId) && !download.modInfo?.collectionSlug;
        if (download.state === "failed" || !isRelevantDownload) {
          return false;
        }
        const lookup = lookupFromDownload(download);
        const fileIdSet = new Set<string>();
        const nameSet = new Set<string>();
        fileIdSet.add(lookup?.fileId?.toString?.());
        nameSet.add(lookup?.logicalFileName);
        nameSet.add(lookup?.customFileName);
        nameSet.add(download.modInfo?.name);
        const identifiers = {
          modId: parseInt(lookup?.modId, 10),
          fileId: parseInt(lookup?.fileId, 10),
          fileIds: Array.from(fileIdSet).filter(truthy),
          fileNames: Array.from(nameSet).filter(truthy),
          gameId: download.game[0],
        };
        return fuzzy || bundled
          ? testModReference(lookup, reference, undefined, fuzzy)
          : testModReference(lookup, reference, undefined, fuzzy) ||
              testRefByIdentifiers(identifiers, reference);
      })
      .sort((lhs, rhs) => newerSort(downloads[lhs], downloads[rhs]));
    if (latest) {
      // other files of the mod page can carry the same tag, so the file's own name goes first
      const untagged = _.omit(reference, ["tag"]);
      const named = existing.find((dlId) =>
        testModReference(lookupFromDownload(downloads[dlId]), untagged, undefined, true),
      );
      return named ?? existing[0];
    }
    return existing[0];
  } catch (err) {
    return undefined;
  }
}

/**
 * Internal tree node used while GATHERING the transitive dependency graph. It is an
 * IDependency plus the tree bookkeeping: child `dependencies`, a `redundant` flag set by
 * tagDuplicates(), and a re-resolve callback. Once the graph is gathered it is flattened
 * and these tree-only fields are stripped (see flatten() + the _.omit below), yielding the
 * flat IDependency[] the installer consumes. Kept separate from IDependency on purpose so
 * those graph-only fields never travel with a flat install unit; this type stays local to
 * this module.
 */
interface IDependencyNode extends IDependency {
  dependencies: IDependencyNode[];
  redundant: boolean;
  reresolveDownloadHint?: () => Promise<void>;
}

async function gatherDependenciesGraph(
  rule: IModRule,
  api: IExtensionApi,
  gameMode: string,
  recommendations: boolean,
  addToCache?: (download: IDownload) => void,
): Promise<IDependencyNode> {
  const state = api.getState();
  const downloads = state.persistent.downloads.files;
  const mods = state.persistent.mods[gameMode] ?? {};

  const mod = findModByRef(rule.reference, mods, undefined, ruleInstallSpec(rule));
  let downloadId: string | undefined;
  if (!isLatestMemberRef(rule.reference)) {
    downloadId = findDownloadByRef(rule.reference, downloads);
  } else if (mod !== undefined && downloads[mod.archiveId] !== undefined) {
    downloadId = mod.archiveId;
  }
  // else: a "Latest" member that has to be installed goes through the update lookup, which reuses
  // the newest file if it's already downloaded
  if (!downloadId) {
    log("debug", "no download found", { ref: rule.reference.logicalFileName });
  } else {
    if (addToCache) {
      addToCache(downloads[downloadId]);
    }
  }
  if (rule.reference.fileMD5 !== undefined) {
    api.lookupModMeta({
      fileMD5: rule.reference.fileMD5,
      gameId: rule.reference.gameId,
      fileSize: rule.reference.fileSize,
    });
  }

  let urlFromHint: IBrowserResult | undefined;

  const limit = new ConcurrencyLimiter(20);

  try {
    if (!downloadId) {
      urlFromHint = await lookupDownloadHint(api, rule.downloadHint);
      if (urlFromHint) {
        log("info", "url from dependency", {
          url: loggableHintUrl(urlFromHint.url),
          referer: loggableHintUrl(urlFromHint.referer),
          md5: rule.reference.fileMD5,
        });
      }
    }

    const lookupResults = await api.lookupModReference(rule.reference, {
      requireURL: true,
    });

    const subRules: IModRule[] = [
      ...(rule.extra?.["rules"] ?? []),
      ...(lookupResults?.[0]?.value?.rules ?? []),
    ].filter(
      (iter) => iter.type === (recommendations ? "recommends" : "requires") && !iter["ignored"],
    );

    const dependencies =
      subRules.length > 0
        ? await Promise.all(
            subRules.map((subRule) =>
              limit.do(() => gatherDependenciesGraph(subRule, api, gameMode, recommendations)),
            ),
          )
        : [];

    const node: IDependencyNode = {
      download: downloadId,
      mod,
      reference: rule.reference,
      lookupResults: lookupResults.map((iter) =>
        makeLookupResult(iter as ILookupResult, urlFromHint),
      ),
      dependencies: dependencies.filter(Boolean),
      redundant: false,
      extra: rule.extra,
      patches: ruleInstallSpec(rule).patches ?? {},
      installerChoices: rule.installerChoices,
      fileList: rule.fileList,
      phase: rulePhase(rule),
    };

    if (urlFromHint) {
      node.lookupResults.unshift({
        key: "from-download-hint",
        value: {
          fileName: rule.reference.logicalFileName,
          fileSizeBytes: rule.reference.fileSize,
          gameId: rule.reference.gameId,
          domainName: rule.reference.gameId,
          fileVersion: undefined,
          fileMD5: rule.reference.fileMD5,
          sourceURI: urlFromHint.url,
          referer: urlFromHint.referer,
          details: {
            homepage: rule.downloadHint.url,
          },
        },
      });
      if (
        rule.downloadHint?.mode === "browse" ||
        (rule.downloadHint?.mode === "manual" && rule.downloadHint?.url)
      ) {
        node.reresolveDownloadHint = () =>
          lookupDownloadHint(api, rule.downloadHint).then((dlHintRes) => {
            node.lookupResults[0].value = {
              ...node.lookupResults[0].value,
              sourceURI: dlHintRes.url,
              referer: dlHintRes.referer,
            };
          });
      }
    }

    return node;
  } catch (unknownErr) {
    if (!(unknownErr instanceof ProcessCanceled)) {
      api.showErrorNotification("Failed to look up dependency", unknownErr, {
        allowReport: false,
        message: rule.downloadHint?.url ?? rule.comment ?? rule.reference.description,
      });
      const err = unknownToError(unknownErr);
      log("error", "failed to look up", {
        rule: JSON.stringify(rule),
        ex: err.name,
        message: err.message,
        stack: err.stack,
      });
    }
    return null;
  }
}

function flatten(nodes: IDependencyNode[]): IDependencyNode[] {
  return nodes.reduce((agg: IDependencyNode[], node: IDependencyNode) => {
    if (node === null || node.redundant) {
      return agg;
    }
    return [].concat(agg, node, flatten(node.dependencies));
  }, []);
}

/**
 * from a set of requires/recommends rules, deduce which of them need to be downloaded
 * and/or installed
 * @param rules
 * @param api
 * @param recommendations
 */
function gatherDependencies(
  rules: IModRule[],
  api: IExtensionApi,
  recommendations: boolean,
  progressCB?: (percent: number) => void,
  addToCache?: (download: IDownload) => void,
): Promise<IDependency[]> {
  const state = api.getState();
  const gameMode: string = activeGameId(state);
  const requirements: IModRule[] =
    rules === undefined
      ? []
      : rules.filter((rule: IRule) => rule.type === (recommendations ? "recommends" : "requires"));

  let numCompleted = 0;
  const onProgress = () => {
    ++numCompleted;
    if (progressCB !== undefined) {
      progressCB(numCompleted / requirements.length);
    }
  };

  const limit = new ConcurrencyLimiter(20);

  // for each requirement, look up the reference and recursively their dependencies
  return (
    Promise.all(
      requirements.map((rule: IModRule) =>
        Promise.resolve(
          limit.do(() => gatherDependenciesGraph(rule, api, gameMode, recommendations, addToCache)),
        )
          .then((node: IDependencyNode) => {
            onProgress();
            if (node !== null) {
              // only these top-level rules are collection members, so only their nodes address a
              // session entry; the sub-dependencies gathered under them carry no key
              node.sessionRuleId = modRuleId(rule);
            }
            return Promise.resolve(node);
          })
          .catch((err) => {
            // gatherDependenciesGraph handles exceptions itself so we shouldn't get here
            // but better to make sure
            api.showErrorNotification("Failed to gather dependencies", err);
            return Promise.resolve(null);
          }),
      ),
    )
      // tag duplicates
      .then((nodes: IDependencyNode[]) => tagDuplicates(flatten(nodes)).then(() => nodes))
      .then((nodes: IDependencyNode[]) =>
        // this filters out the duplicates including their subtrees,
        // then converts IDependencyNodes to IDependencies
        flatten(nodes).map((node) => _.omit(node, ["dependencies", "redundant"])),
      )
  );
}

export default gatherDependencies;

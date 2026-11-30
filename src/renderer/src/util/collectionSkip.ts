import { VortexGameId } from "@vortex/shared";

import { updateModStatus } from "../actions/collectionInstallTracking";
import { addModRule, ignoreCollectionRuleById } from "../extensions/mod_management/actions/mods";
import type { IModReference } from "../extensions/mod_management/types/IMod";
import { isFuzzyVersion } from "../extensions/mod_management/util/isFuzzyVersion";
import {
  isDependencyRule,
  testRefByIdentifiers,
  type IReferenceIdentifiers,
} from "../extensions/mod_management/util/testModReference";
import { log } from "../logging";
import type { IExtensionApi } from "../types/IExtensionContext";
import { modRuleId } from "./collectionInstallSession";
import { getCollectionActiveSession } from "./collectionInstallSessionSelectors";
import { batchDispatch } from "./util";

/**
 * The identity of a download a free user skipped, as Nexus knows it: the mod page (modId), the
 * skipped file (fileId) and the update-chain file ids / names around it. Any field may be
 * absent depending on how the skip was reached. This is the reference-matching identifier shape
 * (without the internal `condition` predicate testRefByIdentifiers accepts).
 */
export type ISkippedDownloadIdentifiers = Omit<IReferenceIdentifiers, "condition">;

/**
 * How a skipped collection member was identified. A premium/automatic skip (InstallManager)
 * has the dependency's full mod reference; a free-user skip (nexus_integration) only has the
 * loose Nexus identifiers of the file. Both resolve to the same outcome - mark the member
 * ignored - so they share one entry point.
 */
type ICollectionDownloadSkip =
  | { reference: IModReference }
  | { identifiers: ISkippedDownloadIdentifiers };

export type ICollectionSkip = ICollectionDownloadSkip | { ruleId: string };

const sanitizeFileName = (fileName: string): string =>
  fileName.toLowerCase().replace(/[^a-z]+/gi, "");

/**
 * A fuzzy-version member can legitimately mismatch on file id (the "incorrect update chains"
 * case), so testRefByIdentifiers' definitive file-id check is not enough on its own - it
 * returns false on a file-id mismatch before any name comparison. This fallback matches such a
 * member by file name instead, and (unlike the previous inline version) guards `fileNames` and
 * the rule's `logicalFileName` before dereferencing them.
 */
function fuzzyChainMatch(identifiers: ISkippedDownloadIdentifiers, ref: IModReference): boolean {
  if (ref.versionMatch == null || !isFuzzyVersion(ref.versionMatch)) {
    return false;
  }
  if (identifiers.modId == null || ref.repo?.modId !== identifiers.modId.toString()) {
    return false;
  }
  const { fileNames } = identifiers;
  if (fileNames != null && fileNames.length > 0) {
    if (ref.logicalFileName == null) {
      return false;
    }
    const names = new Set(fileNames.map(sanitizeFileName));
    return names.has(sanitizeFileName(ref.logicalFileName));
  }
  // same mod page, fuzzy version, no file names to disambiguate - good enough to match
  return true;
}

/**
 * Match the skipped dependency's reference against a collection rule. This mirrors the previous
 * `collection-mod-skipped` handler exactly (tag is most reliable, then file hash, then logical
 * file name) so the automatic/premium skip path is behaviourally unchanged.
 */
function matchesReference(reference: IModReference, ruleRef: IModReference): boolean {
  if (reference.tag && ruleRef.tag === reference.tag) {
    return true;
  }
  if (reference.fileMD5 && ruleRef.fileMD5 === reference.fileMD5) {
    return true;
  }
  if (reference.logicalFileName && ruleRef.logicalFileName === reference.logicalFileName) {
    return true;
  }
  return false;
}

function matchesSkip(skip: ICollectionDownloadSkip, ref: IModReference): boolean {
  if ("reference" in skip) {
    return matchesReference(skip.reference, ref);
  }
  return testRefByIdentifiers(skip.identifiers, ref) || fuzzyChainMatch(skip.identifiers, ref);
}

/**
 * The first item whose reference matches the skip, preferring an exact tag hit anywhere in the
 * list over a loose (md5 / logical file name) hit on an earlier item. Generic Nexus file names
 * like "Main File" are shared by unrelated members, so a first-loose-match scan would settle the
 * wrong member and leave the skipped one undecided.
 */
function findSkipMatch<T>(
  skip: ICollectionDownloadSkip,
  items: T[],
  refOf: (item: T) => IModReference | undefined,
): T | undefined {
  const tag = "reference" in skip ? skip.reference.tag : undefined;
  const exact = tag ? items.find((item) => refOf(item)?.tag === tag) : undefined;
  return (
    exact ??
    items.find((item) => {
      const ref = refOf(item);
      return ref != null && matchesSkip(skip, ref);
    })
  );
}

/**
 * Mark the collection member that was skipped as ignored, directly against the active install
 * session. This is the single entry point for both skip journeys (premium/automatic via
 * InstallManager, free-user via nexus_integration) - they used to emit `collection-mod-skipped`
 * / `free-user-skipped-download` for the InstallDriver to handle, an artifact of collections
 * being a bundled extension. Now that collections is core, the skip site dispatches the decision
 * itself instead of emitting and forgetting.
 *
 * Writes the transient session status AND the durable `ignored` flag on the rule together - the
 * session is not persisted, so without the durable flag a mid-install restart would rehydrate a
 * skipped (required) member as "pending" and the collection could never complete. This is an
 * explicit decision to skip, so it intentionally overrides any terminal protection.
 *
 * Returns true when a session member was settled.
 */
export function markCollectionMemberSkipped(api: IExtensionApi, skip: ICollectionSkip): boolean {
  const state = api.getState();
  // getCollectionActiveSession guards state.session?.collections - collections is an extension
  // reducer, so the slice can be absent (very early startup) where a raw deref would throw
  const session = getCollectionActiveSession(state);
  if (session === undefined) {
    // not installing a collection - the skip is unrelated to collection tracking
    return false;
  }

  const { gameId, collectionId, sessionId } = session;
  const rules = (state.persistent.mods[gameId]?.[collectionId]?.rules ?? []).filter((rule) =>
    isDependencyRule(rule),
  );
  // The session is keyed by each member's rule as it was when the install started, so the entry
  // is matched on its own snapshot rather than on the live rule.
  const matchedRuleId =
    "ruleId" in skip
      ? skip.ruleId
      : findSkipMatch(skip, Object.entries(session.mods), ([, info]) => info.rule?.reference)?.[0];
  const sessionRuleId =
    matchedRuleId !== undefined && session.mods[matchedRuleId] !== undefined
      ? matchedRuleId
      : undefined;

  // The fallback scan relies on members having distinct identities; if two share the matched
  // identifier (e.g. the same logicalFileName, or two fuzzy rules on one modId), the wrong member
  // could be ignored.
  const rule =
    (matchedRuleId !== undefined
      ? rules.find((iter) => modRuleId(iter) === matchedRuleId)
      : undefined) ??
    ("ruleId" in skip ? undefined : findSkipMatch(skip, rules, (iter) => iter.reference));
  // Only a rule the session tracks can be settled. A live rule it never saw (the collection
  // gained it after the install started) still carries the decision durably.
  const liveRuleId = rule !== undefined ? modRuleId(rule) : undefined;
  const memberRuleId =
    sessionRuleId ??
    (liveRuleId !== undefined && session.mods[liveRuleId] !== undefined ? liveRuleId : undefined);
  if (memberRuleId === undefined && rule === undefined) {
    log("error", "could not find collection rule for skipped download", { skip });
    return false;
  }
  if (memberRuleId === undefined) {
    log("warn", "skipped member is not tracked by the install session", { sessionId, skip });
  }

  // The durable flag goes on the current rule only. An exact update keeps members that
  // share a reference separate, even when their required/optional types differ.
  const ignoreRule =
    rule === undefined
      ? []
      : "ruleId" in skip
        ? [ignoreCollectionRuleById(VortexGameId(gameId), collectionId, skip.ruleId)]
        : [addModRule(gameId, collectionId, { ...rule, ignored: true })];
  batchDispatch(api.store, [
    ...(memberRuleId !== undefined ? [updateModStatus(sessionId, memberRuleId, "ignored")] : []),
    ...ignoreRule,
  ]);
  return memberRuleId !== undefined;
}

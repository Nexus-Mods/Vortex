import type { IModReference } from "../../mod_management/types/IMod";
import { isFuzzyVersion } from "../../mod_management/util/isFuzzyVersion";
import type { ICollectionMod, ICollectionModRule } from "../types/ICollection";

/**
 * Gives a fuzzy reference the mod page of the one nexus member whose archive hash it carries.
 * A fuzzy reference ignores its hash, so without a mod page it matches any mod whose file
 * shares its logical name.
 */
function pinToMember(reference: IModReference, collectionMods: ICollectionMod[]): void {
  if (
    reference.repo !== undefined ||
    reference.fileMD5 === undefined ||
    !isFuzzyVersion(reference.versionMatch)
  ) {
    return;
  }
  const members = collectionMods.filter(
    (member) =>
      member.source?.type === "nexus" &&
      member.source.md5 === reference.fileMD5 &&
      member.source.modId != null &&
      member.source.fileId != null,
  );
  if (members.length !== 1) {
    return;
  }
  const [{ domainName, source }] = members;
  reference.repo = {
    repository: "nexus",
    gameId: domainName,
    modId: source.modId.toString(),
    fileId: source.fileId.toString(),
  };
}

/**
 * hook to fix up collection rules to maintain a bit of backwards compatibility for older
 * collections.
 * Should be cleared when we do a stable release
 */
export function postProcessRule(
  rule: ICollectionModRule,
  collectionMods: ICollectionMod[] = [],
): ICollectionModRule {
  const result = JSON.parse(JSON.stringify(rule));
  // remove fileExpression from references with fuzzy version when there's already a
  // logicalFileName, because the fileExpressions we stored are simply the file name and that
  // won't match newer versions.
  // this is handled differently compared to md5 hash which we keep but ignore it testModReference
  // because with an md5 hash it's generally the case it will only match one version whereas
  // fileExpression supports matching multiple versions, it's simply that we have no automated
  // way of generating glob patterns that ignore the version and date field in the file names
  if (isFuzzyVersion(result.reference.versionMatch) && !!result.reference.logicalFileName) {
    delete result.reference.fileExpression;
  }
  if (isFuzzyVersion(result.source.versionMatch) && !!result.source.logicalFileName) {
    delete result.source.fileExpression;
  }
  pinToMember(result.reference, collectionMods);
  pinToMember(result.source, collectionMods);
  return result;
}

/** Whether two lists hold the same items, in the same order. */
export const sameItems = <T>(a: readonly T[] | undefined, b: readonly T[] | undefined): boolean =>
  a === b || (!!a && !!b && a.length === b.length && a.every((item, index) => item === b[index]));

/**
 * The previous lists when the new ones hold the same items under the same keys, so what reads
 * them doesn't change for a rebuild that changed nothing; otherwise the new ones.
 */
export const keepSameLists = <T>(
  previous: { [key: string]: T[] },
  next: { [key: string]: T[] },
): { [key: string]: T[] } => {
  const keys = Object.keys(next);
  const same =
    keys.length === Object.keys(previous).length &&
    keys.every((key) => sameItems(previous[key], next[key]));
  return same ? previous : next;
};

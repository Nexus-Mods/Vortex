/** Whether two lists hold the same values, in any order. */
export const sameValues = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((value) => b.includes(value));

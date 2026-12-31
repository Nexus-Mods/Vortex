/** Whether two lists hold the same values, as often each, in any order. */
export const sameValues = (a: readonly string[], b: readonly string[]) => {
  const sortedB = [...b].sort();

  return a.length === b.length && [...a].sort().every((value, index) => value === sortedB[index]);
};

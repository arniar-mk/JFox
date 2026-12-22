/** The first item of each key, in their order; the list itself when no key is there twice. */
export function firstOfEach<T>(items: readonly T[], keyOf: (item: T) => string): readonly T[] {
  const seen = new Set<string>();
  const first = items.filter((item) => {
    const key = keyOf(item);
    return !seen.has(key) && seen.add(key);
  });
  return first.length === items.length ? items : first;
}

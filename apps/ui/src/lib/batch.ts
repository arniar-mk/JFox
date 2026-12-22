export interface PageOf<T> {
  readonly items: readonly T[];
  /** Where the next page starts; `undefined` after the last. */
  readonly cursor: string | undefined;
}

export interface BatchRequest<T> {
  readonly cursor: string;
  readonly read: (cursor: string) => Promise<PageOf<T>>;
  /** What tells one item from another. */
  readonly idOf: (item: T) => string;
  /** The items already on the page: a source repeats itself. */
  readonly known: Iterable<string>;
}

/** A press on 显示更多 brings about two rows of new titles. */
const ENOUGH = 8;
/** Pages read for one press at most. That many with nothing new count as the end. */
const PAGES_AT_MOST = 5;

/**
 * What one press on 显示更多 brings: pages are read until there is enough
 * that is new. A page that fails after others brought something is left for
 * the next press; it rejects only when there is nothing to show.
 */
export async function nextBatch<T>({ cursor: start, read, idOf, known }: BatchRequest<T>): Promise<PageOf<T>> {
  const seen = new Set(known);
  const items: T[] = [];
  let cursor: string | undefined = start;
  for (let pages = 0; pages < PAGES_AT_MOST && cursor !== undefined && items.length < ENOUGH; pages++) {
    let page: PageOf<T>;
    try {
      page = await read(cursor);
    } catch (error) {
      if (items.length === 0) throw error;
      break;
    }
    for (const item of page.items) {
      const id = idOf(item);
      if (seen.has(id)) continue;
      seen.add(id);
      items.push(item);
    }
    cursor = page.cursor;
  }
  return { items, cursor: items.length > 0 ? cursor : undefined };
}

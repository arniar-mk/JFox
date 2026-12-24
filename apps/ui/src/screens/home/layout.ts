import type { HomeFeed, HomeShelfSection, HomeShelves, TitleSummary } from '../../data/types';
import { pickLead, shelvesWithout } from './lead';

export const SHELF_FROM = 4;

/** A shelf as far as 显示更多 took it. */
export interface ShelfPage {
  /** Everything it shows. */
  readonly titles: readonly TitleSummary[];
  readonly cursor: string | undefined;
  readonly loading: boolean;
  readonly error: boolean;
}

export function firstPage(shelf: HomeShelfSection): ShelfPage {
  return { titles: shelf.titles, cursor: shelf.nextCursor, loading: false, error: false };
}

/**
 * Rankings keep their places even when a ranked title is also the viewer's
 * pick. The titles listed to go on with (`continuing`) come right under the
 * lead, so nothing below repeats them, except the shelves that 显示更多 was
 * pressed on (`paging`): they stay as they are, whatever is read again.
 */
export function homeLayout(
  feed: HomeFeed,
  shelves: HomeShelves,
  resume: TitleSummary | null,
  paging: Readonly<Record<string, ShelfPage>>,
  hidden: readonly string[] = [],
  continuing: readonly string[] = [],
) {
  const topFive = shelves.todayHot.slice(0, 5);
  const pick = resume ? null : pickLead(feed);
  const spotlight = resume ?? pick?.title ?? topFive[0] ?? null;
  const personal = shelvesWithout(feed, spotlight?.id ?? null);
  const listed = new Set(continuing);
  const recommendations = personal.recommendations.filter(({ title }) => !listed.has(title.id));
  const recommended = new Set(recommendations.map(({ title }) => title.id));
  const fromFollows = personal.fromFollows.filter(({ title }) => !recommended.has(title.id) && !listed.has(title.id));

  const seen = new Set([...hidden, ...listed, ...recommended]);
  if (spotlight) seen.add(spotlight.id);
  for (const title of topFive) seen.add(title.id);
  for (const { title } of fromFollows) seen.add(title.id);

  const take = (title: TitleSummary) => {
    if (seen.has(title.id)) return false;
    seen.add(title.id);
    return true;
  };

  const paged = new Map<string, readonly TitleSummary[]>();
  for (const { id } of shelves.shelves) {
    const titles = paging[id]?.titles.filter((title) => !hidden.includes(title.id));
    if (!titles) continue;
    titles.forEach(take);
    paged.set(id, titles);
  }
  const categories: HomeShelfSection[] = [];
  const discovery: TitleSummary[] = [];
  const curated = shelves.shelves.flatMap((shelf) => {
    const page = paging[shelf.id] ?? firstPage(shelf);
    const items = paged.get(shelf.id) ?? shelf.titles.filter(take);
    // Keep a paged section in place, including when the first page consists entirely of repeats.
    if (shelf.kind === 'category' && items.length < SHELF_FROM && !shelf.nextCursor) {
      categories.push(shelf);
      discovery.push(...items);
      return [];
    }
    return items.length || page.cursor ? [{ shelf, items, page }] : [];
  });
  return {
    spotlight,
    pick,
    topFive,
    recommendations,
    fromFollows,
    curated,
    categories,
    discovery,
    seen,
  };
}

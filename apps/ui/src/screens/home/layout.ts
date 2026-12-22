import type { HomeFeed, HomeShelfSection, HomeShelves, TitleSummary } from '../../data/types';
import { pickLead, shelvesWithout } from './lead';

export const SHELF_FROM = 4;

export interface ShelfPage {
  readonly seed: HomeShelfSection;
  readonly extra: readonly TitleSummary[];
  readonly cursor: string | undefined;
  readonly loading: boolean;
  readonly error: boolean;
}

export function firstPage(seed: HomeShelfSection): ShelfPage {
  return { seed, extra: [], cursor: seed.nextCursor, loading: false, error: false };
}

/**
 * Rankings keep their places even when a ranked title is also the viewer's
 * pick. The titles listed to go on with (`continuing`) come right under the
 * lead, so nothing below repeats them.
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

  // Reserve initial items first so paging one shelf never empties another.
  const initial = shelves.shelves.map((shelf) => ({ shelf, titles: shelf.titles.filter(take) }));
  const categories: HomeShelfSection[] = [];
  const discovery: TitleSummary[] = [];
  const curated = initial.flatMap(({ shelf, titles }) => {
    const stored = paging[shelf.id];
    const page = stored?.seed === shelf ? stored : firstPage(shelf);
    const items = [...titles, ...page.extra.filter(take)];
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
    kicker: pick?.kicker,
    topFive,
    recommendations,
    fromFollows,
    curated,
    categories,
    discovery,
    seen,
  };
}

import type { HomeFeed, TitleSummary } from '../../data/types';
import { t } from '../../i18n';
import { describeReason } from '../../i18n/format';

/** A title that leads the page when nothing is being watched, and why it is there (the kicker above its name). */
export interface Chosen {
  readonly title: TitleSummary;
  readonly kicker: string;
}

/**
 * The first recommendation; with nothing personal to go on (a first run),
 * the chart's first; without a chart, the newest title on the sources.
 */
export function pickLead(feed: HomeFeed): Chosen | null {
  const first = feed.recommendations[0];
  if (first) return { title: first.title, kicker: describeReason(first.reason) };
  const top = feed.chart[0];
  if (top) return { title: top.title, kicker: describeReason({ kind: 'popular', rank: top.rank }) };
  const newest = feed.latest[0];
  return newest ? { title: newest, kicker: t('home.latest') } : null;
}

/** The shelves below the lead. */
export type Shelves = Pick<HomeFeed, 'recommendations' | 'latest' | 'fromFollows'>;

/**
 * The shelves without the title the page leads with (`leadId`: the one
 * being watched, or the pick), wherever it came from: it is not shown
 * twice. The chart keeps it, as a ranking keeps its places.
 */
export function shelvesWithout(feed: HomeFeed, leadId: string | null): Shelves {
  if (leadId === null) return feed;
  return {
    recommendations: feed.recommendations.filter((entry) => entry.title.id !== leadId),
    latest: feed.latest.filter((title) => title.id !== leadId),
    fromFollows: feed.fromFollows.filter((entry) => entry.title.id !== leadId),
  };
}

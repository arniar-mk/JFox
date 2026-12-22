import type { HomeFeed, RecommendationReason, TitleSummary } from '../../data/types';
import { t } from '../../i18n';
import { describeReason } from '../../i18n/format';

/** A title that leads the page when nothing is being watched, and why it is there (`null`: it is the newest). */
export interface Chosen {
  readonly title: TitleSummary;
  readonly reason: RecommendationReason | null;
}

/**
 * The first recommendation; with nothing personal to go on (a first run),
 * the chart's first; without a chart, the newest title on the sources.
 */
export function pickLead(feed: HomeFeed): Chosen | null {
  const first = feed.recommendations[0];
  if (first) return first;
  const top = feed.chart[0];
  if (top) return { title: top.title, reason: { kind: 'popular', rank: top.rank } };
  const newest = feed.latest[0];
  return newest ? { title: newest, reason: null } : null;
}

/** The kicker above its name. Worked out when it is shown: a reason names people as they are known by then. */
export const kickerOf = ({ reason }: Chosen): string => (reason ? describeReason(reason) : t('home.latest'));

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

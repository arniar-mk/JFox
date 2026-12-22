import { nameParts } from '@jfox/names';
import type { Reason, Recommender } from '@jfox/recommend';
import { nameKey } from './names';
import { SIMILAR_LIMIT, similarityReason, tasteReason, toSignals } from './recommend';
import {
  hasSubtitles,
  toTitleRef,
  type ContentKind,
  type FollowKind,
  type FollowTarget,
  type Recommendation,
  type RecommendationReason,
  type TitleSummary,
  type UserSignals,
} from './types';

/*
 * Home's personal shelves and a title's similar titles, shared by `MockApi`
 * and `HttpApi`. Each function takes the lists it works on: the mock passes
 * its fixtures, the HTTP client the features pool the backend serves.
 */

/** Recommendations Home asks the library for. */
export const FEED_LIMIT = 20;

/** One title the library ranked for the user, with the library's reason. */
export interface RankedTitle {
  readonly id: string;
  readonly reason: Reason;
}

/**
 * The library's ranking for the user's signals. A ranking that rests on
 * popularity alone is no recommendation: the chart on Home already shows it.
 */
export function rankForUser(
  recommender: Recommender,
  signals: UserSignals,
  popularity: readonly string[],
): readonly RankedTitle[] {
  const ranked = recommender.recommend(toSignals(signals), { limit: FEED_LIMIT, popularity });
  return ranked.basis === 'popularity' ? [] : ranked.items;
}

/** Titles of the user's own that the reasons of a ranking name (a favourite, a finished title). */
export function titlesNamedBy(ranked: readonly RankedTitle[]): string[] {
  return [...new Set(ranked.flatMap((item) => ('source' in item.reason ? [item.reason.source.titleId] : [])))];
}

/** What can be watched with subtitles first, the given order kept within each. */
export function subtitledFirst<T extends { readonly title: TitleSummary }>(entries: readonly T[]): T[] {
  return [...entries.filter((entry) => hasSubtitles(entry.title)), ...entries.filter((e) => !hasSubtitles(e.title))];
}

/**
 * A ranking as Home shows it: each title with its reason, subtitled ones
 * first. A title without a summary, or whose reason names a title without
 * one, is left out.
 */
export function toRecommendations(
  ranked: readonly RankedTitle[],
  summaryOf: (id: string) => TitleSummary | undefined,
): Recommendation[] {
  const refOf = (id: string) => {
    const summary = summaryOf(id);
    return summary ? toTitleRef(summary) : null;
  };
  return subtitledFirst(
    ranked.flatMap((item) => {
      const title = summaryOf(item.id);
      const reason = tasteReason(item.reason, refOf);
      return title && reason ? [{ title, reason }] : [];
    }),
  );
}

/** What the follow shelf reads of a title. */
export interface ReleaseFeatures {
  readonly id: string;
  readonly cast: readonly string[];
  readonly series: string | null;
  readonly studio: string | null;
  readonly director: string | null;
  readonly genres?: readonly string[];
  /** ISO date, `YYYY-MM-DD`. */
  readonly releaseDate: string | null;
}

export interface FollowedReleaseOptions {
  /** The content kind of the pool: follows of another kind name nobody in it. */
  readonly kind: ContentKind;
  /** Epoch ms. */
  readonly now: number;
  /** How far back a release counts as new, in days (up to and including today). */
  readonly days: number;
  readonly hidden: readonly string[];
  readonly limit: number;
}

/** A release of a followed name. */
export interface FollowedTitle {
  readonly id: string;
  readonly follow: FollowTarget;
}

/** What a follow can name of a title. */
type Followable = Omit<ReleaseFeatures, 'id' | 'releaseDate'>;

const keyOf = (kind: FollowKind, name: string) => `${kind}\0${nameKey(kind, name)}`;

/** The keys of somebody a title lists, who may have another name in brackets (`山田花子 (山田はな)`): a search finds it by either. */
const keysIn = (kind: 'person' | 'director', label: string) =>
  (/[(（]/.test(label) ? [label, ...nameParts(kind, label)] : [label]).map((name) => keyOf(kind, name));

/** The keys of everything a follow can name of a title. Its director is a person too. */
function keysOf({ cast, series, studio, director, genres = [] }: Followable): string[] {
  const keys = cast.flatMap((name) => keysIn('person', name));
  if (director !== null) keys.push(...keysIn('person', director), ...keysIn('director', director));
  if (series !== null) keys.push(keyOf('series', series));
  if (studio !== null) keys.push(keyOf('studio', studio));
  return keys.concat(genres.map((name) => keyOf('genre', name)));
}

/** Whether a title has what a follow names, under any of its names. */
export const hasFollow = (title: Followable, follow: Pick<FollowTarget, 'kind' | 'name'>): boolean =>
  keysOf(title).includes(keyOf(follow.kind, follow.name));

const DAY_MS = 86_400_000;
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/**
 * Titles of the pool released within the last `days` days that have
 * something the user follows, newest first, hidden ones left out, each once
 * with the first of `follows` it has: two follows of one person give a
 * release under the first of them.
 */
export function followedReleases(
  pool: Iterable<ReleaseFeatures>,
  follows: readonly FollowTarget[],
  options: FollowedReleaseOptions,
): FollowedTitle[] {
  const wanted = follows.filter((follow) => follow.contentKind === undefined || follow.contentKind === options.kind);
  if (wanted.length === 0 || options.limit <= 0) return [];
  /** Where in `wanted` each thing is followed first. */
  const places = new Map<string, number>();
  wanted.forEach(({ kind, name }, place) => {
    const key = keyOf(kind, name);
    if (!places.has(key)) places.set(key, place);
  });
  const from = isoDay(options.now - options.days * DAY_MS);
  const until = isoDay(options.now);
  const hidden = new Set(options.hidden);
  const found: Array<{ readonly day: string; readonly entry: FollowedTitle }> = [];
  for (const title of pool) {
    const day = title.releaseDate?.slice(0, 10) ?? null;
    if (day === null || day < from || day > until || hidden.has(title.id)) continue;
    const follow = wanted[Math.min(...keysOf(title).map((key) => places.get(key) ?? Infinity))];
    if (follow) found.push({ day, entry: { id: title.id, follow } });
  }
  return found
    .sort((a, b) => b.day.localeCompare(a.day) || (a.entry.id < b.entry.id ? -1 : a.entry.id > b.entry.id ? 1 : 0))
    .slice(0, options.limit)
    .map(({ entry }) => entry);
}

/** One title like another, with what the two share. */
export interface SimilarTitleItem {
  readonly id: string;
  readonly reason: RecommendationReason;
}

/**
 * The titles most like `id` (at most `limit`, best first), never
 * one the user hid; `[]` when the recommender does not know the title.
 */
export function similarTitles(
  recommender: Recommender,
  id: string,
  hidden: readonly string[],
  limit = SIMILAR_LIMIT,
): SimilarTitleItem[] {
  return recommender
    .similarTo(id, { limit, exclude: hidden })
    .map((similar) => ({ id: similar.id, reason: similarityReason(similar.reason) }));
}

import type { Api } from '../api';
import { canonicalCode } from '../codes';
import { rankForUser, similarTitles, toRecommendations } from '../feed';
import { toSummary, type TitleRecord } from '../fixtures/catalog';
import { FEEDS } from '../fixtures/feed';
import { buildInstalledStream, buildStreams, DEMO_SOURCE_IDS, UNSTREAMED_TITLE_IDS } from '../fixtures/system';
import { recommenderCache, SIMILAR_LIMIT } from '../recommend';
import {
  playableKey,
  sameFollow,
  type ContentKind,
  type HomeShelfSection,
  type Recommendation,
  type SimilarTitlesPage,
  type TitleSummary,
} from '../types';
import type { MockContext } from './context';
import { markChallenged } from './system';

/** Titles on the sources' own front pages: the newest of the catalogue. */
const LATEST_LIMIT = 8;

export function createCatalogMock(
  ctx: MockContext,
): Pick<Api, 'getCatalog' | 'getHomeFeed' | 'getHomeShelves' | 'getTitle' | 'getMoreSimilar' | 'getTitles' | 'getStreams'> {
  // One recommender per content kind, built from the fixtures the first time it is needed.
  const recommenders = recommenderCache();
  const recommenderFor = (kind: ContentKind) => recommenders(kind, () => ctx.titles(kind));

  /**
   * A title a source has described, by id, or by its catalogue code however
   * it was written (`jfx204`, `JFX-00204`).
   */
  const lookup = (id: string): TitleRecord | undefined => {
    const record = ctx.known(id);
    if (record) return record;
    const code = canonicalCode(id);
    if (code === null) return undefined;
    return [...ctx.records.values()].find((r) => r.code === code && ctx.known(r.id));
  };

  /** Whether the installed sources describe titles of `kind` at all: none installed, nothing to rank or list. */
  const pooled = (kind: ContentKind) => ctx.pool(kind).length > 0;

  const similarTo = (record: TitleRecord, hidden: readonly string[], limit = SIMILAR_LIMIT): Recommendation[] =>
    pooled(record.kind)
      ? similarTitles(recommenderFor(record.kind), record.id, hidden, limit).flatMap((similar) => {
          const title = ctx.summary(similar.id);
          return title ? [{ title, reason: similar.reason }] : [];
        })
      : [];

  /** Video sources that are on and that this build can load: the ones a request for streams asks. */
  const videoSources = () =>
    ctx.state.sources.filter((s) => s.role === 'video' && s.enabled && s.problem !== 'unsupported');

  /**
   * The newest titles of a kind, as the sources' front pages would show them
   * once a video source is on. While the sites ask for their check, every
   * front page answers with it: nothing.
   */
  const latestOf = (kind: ContentKind, hidden: readonly string[], category?: string): TitleSummary[] => {
    if (videoSources().length === 0 || ctx.state.challenge) return [];
    return ctx
      .pool(kind)
      .filter((record) => !hidden.includes(record.id) && (!category || record.genres.includes(category)))
      .sort((a, b) => (b.releaseDate ?? '').localeCompare(a.releaseDate ?? '') || a.id.localeCompare(b.id))
      .slice(0, LATEST_LIMIT)
      .map(toSummary);
  };

  return {
    // The shell waits for it: never held.
    getCatalog: () =>
      ctx.replyNow({
        kinds: ctx.kinds,
        client: (ctx.options.client ?? 'computer') === 'computer' ? 'computer' : 'device',
        capabilities: ctx.capabilities,
      }),

    getHomeFeed({ kind, signals, category }) {
      // Without a source nothing is described: nothing to rank, follow or list (a first run).
      if (!ctx.kinds.includes(kind) || !pooled(kind)) {
        return ctx.reply({ recommendations: [], fromFollows: [], chart: [], latest: [] });
      }
      const feed = FEEDS[kind];
      // The weekly chart stands in for a metadata source's ranking: the library fills a short list from it.
      const chart =
        ctx.options.chart === false
          ? []
          : feed.chart.flatMap((id) => ctx.summary(id) ?? []).map((title, i) => ({ rank: i + 1, title }));
      const ranked = rankForUser(
        recommenderFor(kind),
        signals,
        chart.map((entry) => entry.title.id),
      );
      const recommendations = toRecommendations(ranked, ctx.summary);
      const fromFollows = feed.fromFollows.flatMap((entry) => {
        const title = ctx.summary(entry.id);
        return title && signals.follows.some((f) => sameFollow(f, entry.follow))
          ? [{ title, follow: entry.follow }]
          : [];
      });
      const latest = latestOf(kind, signals.hidden ?? [], category);
      return ctx.reply({ recommendations, fromFollows, chart, latest });
    },

    getHomeShelves(kind) {
      if (!ctx.kinds.includes(kind) || !pooled(kind)) {
        return ctx.reply({ todayHot: [], shelves: [], studios: [] });
      }
      const pool = ctx.pool(kind);
      const todayHot = latestOf(kind, []).slice(0, 6);
      const genres = [...new Set(pool.flatMap((record) => record.genres))].slice(0, 4);
      const shelves: HomeShelfSection[] = genres
        .map((genre) => ({
          id: `cat:${genre}`,
          title: genre,
          kind: 'category' as const,
          key: genre,
          titles: pool
            .filter((record) => record.genres.includes(genre))
            .slice(0, 12)
            .map(toSummary),
        }))
        .filter((shelf) => shelf.titles.length > 0);
      const titlesOf = new Map<string, number>();
      for (const { studio } of pool) if (studio) titlesOf.set(studio, (titlesOf.get(studio) ?? 0) + 1);
      const studios = [...titlesOf]
        .sort(([, a], [, b]) => b - a)
        .slice(0, 10)
        .map(([studio]) => studio);
      return ctx.reply({ todayHot, shelves, studios });
    },

    getTitle(id, options) {
      const record = lookup(id);
      if (!record) return ctx.reply(null);
      const hidden = options?.hidden ?? [];
      const allSimilar = similarTo(record, hidden, Infinity);
      return ctx.reply({
        ...record,
        similar: allSimilar.slice(0, SIMILAR_LIMIT),
        ...(allSimilar.length > SIMILAR_LIMIT ? { hasMoreSimilar: true } : {}),
      });
    },

    getMoreSimilar({ id, kind, exclude, hidden = [], limit = 12 }): Promise<SimilarTitlesPage> {
      const record = lookup(id);
      if (!record || !pooled(kind)) return ctx.reply({ items: [], hasMore: false });
      const skip = [...new Set([...hidden, ...exclude])];
      const allRest = similarTo(record, skip, Infinity);
      return ctx.reply({
        items: allRest.slice(0, limit),
        hasMore: allRest.length > limit,
      });
    },

    getTitles: (ids) =>
      ctx.reply(
        ids.flatMap((id) => {
          const record = lookup(id);
          return record ? [toSummary(record)] : [];
        }),
      ),

    getStreams(ref) {
      const record = ctx.known(ref.titleId);
      const episode = ref.episodeId ? record?.episodes.find((e) => e.id === ref.episodeId) : undefined;
      if (!record || (ref.episodeId && !episode)) return ctx.fail('not-found');
      // Known from a metadata source, held by no video source: nobody is asked, nothing plays.
      if (UNSTREAMED_TITLE_IDS.has(record.id)) return ctx.reply([]);
      const asked = videoSources();
      // The sites ask for verification: every source that could play it answered with its check.
      if (ctx.state.challenge && asked.length > 0) {
        markChallenged(
          ctx,
          asked.map((s) => s.id),
        );
        return ctx.fail('needs-verification');
      }
      const minutes = episode ? episode.runtimeMinutes : record.runtimeMinutes;
      const durationMs = minutes === null ? null : minutes * 60_000;
      const subtitled = ctx.packages.has(playableKey(ref));
      const enabled = new Set(asked.map((s) => s.id));
      // The built-in sources keep their fixed streams; one installed from a repository offers one of its own.
      const builtIn = buildStreams(subtitled, durationMs).filter((s) => enabled.has(s.sourceId));
      const installed = asked
        .filter((s) => !DEMO_SOURCE_IDS.has(s.id))
        .map((s) => buildInstalledStream(s, subtitled, durationMs));
      return ctx.reply([...builtIn, ...installed]);
    },
  };
}

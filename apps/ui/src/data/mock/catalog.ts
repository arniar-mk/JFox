import type { Api } from '../api';
import { canonicalCode } from '../codes';
import { followedReleases, rankForUser, similarTitles, toRecommendations } from '../feed';
import { getFixtureCatalog, toSummary, type TitleRecord } from '../fixtures/catalog';
import { FEEDS } from '../fixtures/feed';
import { buildInstalledStream, buildStreams, DEMO_SOURCE_IDS, UNSTREAMED_TITLE_IDS } from '../fixtures/system';
import { recommenderCache, SIMILAR_LIMIT } from '../recommend';
import {
  playableKey,
  type ContentKind,
  type HomeShelfSection,
  type Recommendation,
  type SimilarTitlesPage,
  type TitleSummary,
} from '../types';
import type { MockContext } from './context';
import { hasName, namesOfAll } from './names';
import { markChallenged } from './system';

/** Titles on the sources' own front pages: the newest of the catalogue. */
const LATEST_LIMIT = 8;
/** Titles of a Home shelf, and of each further page of one. */
const PAGE_LIMIT = 12;
/** The follow shelf: at most 20, as with the backend, and however old (`FeedFixture.releases` says what is new). */
const FOLLOW_LIMIT = 20;
const FOLLOW_DAYS = 100 * 365;

export function createCatalogMock(
  ctx: MockContext,
): Pick<
  Api,
  | 'getCatalog'
  | 'getHomeFeed'
  | 'getMoreLatest'
  | 'getHomeShelves'
  | 'getTitle'
  | 'getMoreSimilar'
  | 'getTitles'
  | 'getStreams'
  | 'getNames'
> {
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

  /** The sources hold more than their front pages show. */
  const paged = ctx.options.catalogue === 'large' || ctx.options.catalogue === 'broken';

  /** Whether the installed sources describe titles of `kind` at all: none installed, nothing to rank or list. */
  const pooled = (kind: ContentKind) => ctx.pool(kind).length > 0;

  const similarTo = (record: TitleRecord, hidden: readonly string[], limit = SIMILAR_LIMIT): Recommendation[] => {
    if (!pooled(record.kind)) return [];
    ctx.shareNames();
    return similarTitles(recommenderFor(record.kind), record.id, hidden, limit).flatMap((similar) => {
      const title = ctx.summary(similar.id);
      return title ? [{ title, reason: similar.reason }] : [];
    });
  };

  /** Video sources that are on and that this build can load: the ones a request for streams asks. */
  const videoSources = () =>
    ctx.state.sources.filter((s) => s.role === 'video' && s.enabled && s.problem !== 'unsupported');

  /** While none of them can be reached. */
  const down = () => videoSources().length > 0 && videoSources().every((source) => source.health === 'error');

  /**
   * The newest titles of a kind, as the sources' front pages would show them
   * once a video source is on. While the sites ask for their check, every
   * front page answers with it: nothing.
   */
  const latestOf = (
    kind: ContentKind,
    hidden: readonly string[],
    category?: string,
    limit = LATEST_LIMIT,
  ): TitleSummary[] => {
    if (videoSources().length === 0 || ctx.state.challenge || down()) return [];
    return ctx
      .pool(kind)
      .filter((record) => !hidden.includes(record.id) && (!category || hasName(ctx, record, 'genre', category)))
      .sort((a, b) => (b.releaseDate ?? '').localeCompare(a.releaseDate ?? '') || a.id.localeCompare(b.id))
      .slice(0, limit)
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
      ctx.shareNames();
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
      const hidden = signals.hidden ?? [];
      // As the source announced them: a catalogue the mock has altered may not name their cast.
      const releases = feed.releases.flatMap((id) => getFixtureCatalog().records.get(id) ?? []);
      const fromFollows = followedReleases(releases, signals.follows, {
        kind,
        now: ctx.now(),
        days: FOLLOW_DAYS,
        hidden,
        limit: FOLLOW_LIMIT,
      }).flatMap(({ id, follow }) => {
        const title = ctx.summary(id);
        return title ? [{ title, follow }] : [];
      });
      const latest = latestOf(kind, hidden, category);
      const nextCursor = paged && latest.length > 0 ? `${LATEST_LIMIT}:${category ?? ''}` : undefined;
      return ctx.reply({ recommendations, fromFollows, chart, latest, ...(nextCursor ? { nextCursor } : {}) });
    },

    getMoreLatest({ kind, cursor, hidden = [] }) {
      if (ctx.pageFails(cursor)) return ctx.wait(ctx.options.latencyMs ?? 0).then(() => ctx.fail('unavailable'));
      const [, from = '', genre = ''] = /^(\d+):(.*)$/.exec(cursor) ?? [];
      const all = latestOf(kind, hidden, genre || undefined, Infinity);
      const end = Number(from) + PAGE_LIMIT;
      return ctx.reply({
        latest: all.slice(Number(from), end),
        ...(end < all.length ? { nextCursor: `${end}:${genre}` } : {}),
      });
    },

    getHomeShelves(kind) {
      if (!ctx.kinds.includes(kind) || !pooled(kind)) {
        return ctx.reply({ todayHot: [], shelves: [], studios: [] });
      }
      const pool = ctx.pool(kind);
      const todayHot = latestOf(kind, []).slice(0, 6);
      const newest: HomeShelfSection = {
        id: 'feed:new',
        title: '最近更新',
        kind: 'feed',
        key: 'new',
        titles: latestOf(kind, [], undefined, PAGE_LIMIT),
        nextCursor: `${PAGE_LIMIT}:`,
      };
      const genres: HomeShelfSection[] = (down() ? [] : namesOfAll(ctx, pool, 'genre'))
        .slice(0, 4)
        .map(({ name: genre }) => ({
          id: `cat:${genre}`,
          title: genre,
          kind: 'category' as const,
          key: genre,
          titles: pool
            .filter((record) => hasName(ctx, record, 'genre', genre))
            .slice(0, PAGE_LIMIT)
            .map(toSummary),
          ...(paged ? { nextCursor: `0:${genre}` } : {}),
        }))
        .filter((shelf) => shelf.titles.length > 0);
      const shelves = paged && newest.titles.length > 0 ? [newest, ...genres] : genres;
      const studios = namesOfAll(ctx, pool, 'studio')
        .sort((a, b) => b.titles - a.titles)
        .slice(0, 10)
        .map(({ name }) => name);
      return ctx.reply({ todayHot, shelves, studios });
    },

    getTitle(id, options) {
      const record = lookup(id);
      // The sites ask for verification: a code nothing known has could not be looked up.
      if (!record && ctx.state.challenge && canonicalCode(id) !== null && videoSources().length > 0) {
        return ctx.fail('needs-verification');
      }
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

    // The shell waits for it: never held.
    getNames() {
      ctx.shareNames();
      return ctx.replyNow(ctx.state.names);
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

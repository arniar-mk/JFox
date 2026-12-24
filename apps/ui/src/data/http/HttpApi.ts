import type { SubtitlePackage } from '@jfox/subtitle-core';
import { getLocale } from '../../i18n';
import { ApiError, type Api } from '../api';
import {
  followedReleases,
  rankForUser,
  similarTitles,
  titlesNamedBy,
  toRecommendations,
  type FollowedTitle,
  type SimilarTitleItem,
} from '../feed';
import { createRequestReader, type RequestReader } from '../interpret';
import { namesVersion, setNames } from '../names';
import { SIMILAR_LIMIT } from '../recommend';
import type {
  ActressEntry,
  ActressListPage,
  ActressListRequest,
  ApiTopic,
  AppLockStatus,
  AppUpdate,
  Catalog,
  CategoryOption,
  ContentKind,
  FilterToken,
  FollowKind,
  HomeFeed,
  HomeFeedChannel,
  HomeFeedRequest,
  HomeLatestPage,
  HomeShelfSection,
  HomeShelves,
  ImportedTrack,
  Interpretation,
  KnownNames,
  LanguageCode,
  NetworkConfig,
  PhoneAccess,
  PlayableRef,
  Recommendation,
  RecommendationReason,
  RepositoryCheck,
  SearchFacets,
  SharedUserState,
  SimilarTitlesPage,
  Source,
  Stream,
  SubtitleHit,
  SubtitleImportRequest,
  SubtitleImportResult,
  SubtitleLibraryStatus,
  SubtitleQuery,
  SubtitleSearchResult,
  TitleDetail,
  TitleQuery,
  TitleRequest,
  TitleSearchResult,
  TitleSummary,
  UserStateSaved,
} from '../types';
import { FeaturesPools, VocabularyCache } from './cache';
import { isMissingRoute, transportError } from './errors';
import { createWatch, type EventStreamFactory } from './events';
import { createTransport, JFOX_PREFIX, type Call, type FetchLike, type Transport } from './transport';
import type {
  FeaturesResponse,
  HomeResponse,
  InstallRequest,
  MoreSimilarRequest,
  NamesResponse,
  SaveUserStateRequest,
  SetPasscodeRequest,
  SimilarMatchHint,
  SimilarWireItem,
  SummariesRequest,
  TitleDetailWire,
  VocabularyResponse,
} from './wire';

export interface HttpApiOptions {
  /** `window.fetch` in the window; in Node, a fetch that keeps the backend's cookies. */
  readonly fetch: FetchLike;
  /** Opens the backend's event stream (R24), for `watch`. */
  readonly events: EventStreamFactory;
  /** Origin of the backend. Default `''`: the page's own. */
  readonly base?: string;
  /** Clock, for the follow shelf's 90 days and the request reader's year. Default `Date.now`. */
  readonly now?: () => number;
  /** The CSRF token sent as `x-csrf-token` on every request that is not GET; `null`: none. Default: none. */
  readonly csrfToken?: () => string | null;
}

/** R6, R7, R8 answer within 25-30 s of their own; R17, R18 within 90 s; R15 waits for human verification (15 min). */
const LONG_MS = 60_000;
const INSTALL_MS = 120_000;
const VERIFY_MS = 16 * 60_000;
/** What can do without the names (R3e) waits this long for them, counted from the request. */
const NAMES_WAIT_MS = 2000;
/*
 * What the routes take (spec M8 §2.3). A request over one of these limits is
 * refused whole, and a retry could never pass; so nothing over them is sent.
 */
/** R5 takes at most this many ids per request. */
const SUMMARIES_PER_REQUEST = 2000;
/** A title id, in a path or in R5: 1 to 512 characters. Any other is unknown by definition. */
const MAX_ID = 512;
/** R7: at most 32 tokens, string values of at most 256 characters, at most 2000 results, and as many shown already. */
const MAX_TOKENS = 32;
const MAX_VALUE = 256;
const MAX_RESULTS = 2000;
/** The follow shelf: releases of the last 90 days, at most 20. */
const FOLLOW_DAYS = 90;
const FOLLOW_LIMIT = 20;

/* Shapes of the answers: what is not the route's JSON is `unavailable`. */

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isList = (value: unknown): value is unknown[] => Array.isArray(value);
/** A revision, a total: a whole number, never negative. */
const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0;

/** `body[key]` when `check` accepts it; otherwise the answer is not what the route sends. */
function member<T>(body: unknown, key: string, check: (value: unknown) => value is T): T {
  if (isRecord(body) && check(body[key])) return body[key];
  throw transportError('BAD_RESPONSE');
}
const list = <T>(body: unknown, key: string): readonly T[] => member(body, key, isList) as readonly T[];
const record = <T>(body: unknown, key: string): T => member(body, key, isRecord) as T;

function asCatalog(body: unknown): Catalog {
  const capabilities = record<Record<string, unknown>>(body, 'capabilities');
  const kinds = list<ContentKind>(body, 'kinds');
  const client = isRecord(body) ? body.client : undefined;
  const flags = ['browserSources', 'verificationWindow', 'subtitles', 'subtitleSync', 'phoneAccess'] as const;
  if (kinds.length === 0 || (client !== 'computer' && client !== 'device')) throw transportError('BAD_RESPONSE');
  if (!flags.every((flag) => typeof capabilities[flag] === 'boolean')) throw transportError('BAD_RESPONSE');
  return body as Catalog;
}

function asFeatures(body: unknown): FeaturesResponse {
  const mode = isRecord(body) ? body.mode : undefined;
  member(body, 'revision', isCount);
  if (mode === 'full') {
    list(body, 'titles');
  } else if (mode === 'changes') {
    list(body, 'upserted');
    list(body, 'removed');
  } else if (mode !== 'unchanged') {
    throw transportError('BAD_RESPONSE');
  }
  return body as FeaturesResponse;
}

function asVocabulary(body: unknown): VocabularyResponse {
  member(body, 'revision', isCount);
  if (isRecord(body) && body.unchanged === true) return body as VocabularyResponse;
  for (const key of ['people', 'series', 'directors', 'studios', 'genres', 'codeLabels', 'kinds']) list(body, key);
  return body as VocabularyResponse;
}

const NAME_KINDS: ReadonlySet<unknown> = new Set<FollowKind>(['person', 'series', 'director', 'studio', 'genre']);

function asNames(body: unknown): NamesResponse {
  member(body, 'revision', isCount);
  if (isRecord(body) && body.unchanged === true) return body as NamesResponse;
  for (const group of list<unknown>(body, 'groups')) {
    const names = list<unknown>(group, 'names');
    if (!isRecord(group) || !NAME_KINDS.has(group.kind) || !names.every((name) => typeof name === 'string')) {
      throw transportError('BAD_RESPONSE');
    }
  }
  return body as NamesResponse;
}

function asLock(body: unknown): AppLockStatus {
  const ok =
    isRecord(body) &&
    typeof body.enabled === 'boolean' &&
    typeof body.locked === 'boolean' &&
    typeof body.length === 'number' &&
    typeof body.biometrics === 'boolean' &&
    typeof body.retryAfterMs === 'number';
  if (!ok) throw transportError('BAD_RESPONSE');
  return body as unknown as AppLockStatus;
}

function asNetworkConfig(body: unknown): NetworkConfig {
  const ok =
    isRecord(body) &&
    (body.proxyUrl === null || typeof body.proxyUrl === 'string') &&
    (body.activeProxyUrl === null || typeof body.activeProxyUrl === 'string') &&
    typeof body.restartRequired === 'boolean' &&
    typeof body.canRestart === 'boolean';
  if (!ok) throw transportError('BAD_RESPONSE');
  return body as unknown as NetworkConfig;
}

function asUpdate(body: unknown): AppUpdate {
  const latest = isRecord(body) ? body.latest : undefined;
  const ok =
    isRecord(body) &&
    typeof body.current === 'string' &&
    (latest === null || (isRecord(latest) && typeof latest.version === 'string' && typeof latest.url === 'string')) &&
    (body.checkedAt === null || typeof body.checkedAt === 'string') &&
    typeof body.automatic === 'boolean';
  if (!ok) throw transportError('BAD_RESPONSE');
  return body as unknown as AppUpdate;
}

function asRepositoryCheck(body: unknown): RepositoryCheck {
  const status = isRecord(body) ? body.status : undefined;
  if (status === 'ok') list(record(body, 'repository'), 'plugins');
  else if (status !== 'problem' || !isRecord(body) || typeof body.problem !== 'string') {
    throw transportError('BAD_RESPONSE');
  }
  return body as RepositoryCheck;
}

const id = (value: string) => encodeURIComponent(value);
/** An id the routes can be asked about. */
const askable = (value: string) => value.length >= 1 && value.length <= MAX_ID;

/** At most `MAX_VALUE` UTF-16 units, never ending between the two halves of a surrogate pair. */
function clip(value: string): string {
  if (value.length <= MAX_VALUE) return value;
  const high = value.charCodeAt(MAX_VALUE - 1);
  return value.slice(0, high >= 0xd800 && high <= 0xdbff ? MAX_VALUE - 1 : MAX_VALUE);
}

/**
 * A query R7 takes: the first 32 tokens, their words cut to 256 characters
 * (a long pasted text read as one keyword), at most 2000 results and the
 * first 2000 of those shown already. Within the limits it is sent as it is.
 */
function fitQuery(query: TitleQuery): TitleQuery {
  const tokens = query.tokens.slice(0, MAX_TOKENS).map((token): FilterToken => {
    let fitted: FilterToken = 'value' in token ? ({ ...token, value: clip(token.value) } as FilterToken) : token;
    if (fitted.type === 'code' && fitted.variant !== undefined) fitted = { ...fitted, variant: clip(fitted.variant) };
    return fitted;
  });
  return {
    ...query,
    tokens,
    ...(query.limit !== undefined ? { limit: Math.min(query.limit, MAX_RESULTS) } : {}),
    ...(query.shown !== undefined ? { shown: query.shown.filter(askable).slice(0, MAX_RESULTS) } : {}),
  };
}

function asPhoneAccess(value: unknown): PhoneAccess {
  const text = (given: unknown) => given === null || typeof given === 'string';
  if (
    !isRecord(value) ||
    typeof value.canManage !== 'boolean' ||
    typeof value.enabled !== 'boolean' ||
    !text(value.address) ||
    !text(value.pairingUrl) ||
    !Array.isArray(value.devices)
  ) {
    throw transportError('BAD_RESPONSE');
  }
  return value as unknown as PhoneAccess;
}

function asUserState(value: unknown): SharedUserState {
  if (!isRecord(value) || !isCount(value.revision)) throw transportError('BAD_RESPONSE');
  const { revision, state } = value;
  if (state === undefined) return { revision };
  if (state !== null && !isRecord(state)) throw transportError('BAD_RESPONSE');
  return { revision, state };
}

function matchToReason(match: SimilarMatchHint | undefined): RecommendationReason {
  if (!match) return { kind: 'related' };
  switch (match.kind) {
    case 'sameCast':
      return { kind: 'sameCast', name: match.name };
    case 'sameStudio':
      return { kind: 'sameStudio', name: match.name };
    case 'sameGenres':
      return { kind: 'sameGenres', genres: [match.genre] };
    case 'related':
      return { kind: 'related' };
  }
}

/**
 * `Api` over the desktop backend's JFox routes (`/api/v1/jfox/*`, spec M8).
 * Platform services come in as options, so the same class runs in the
 * window, under vitest with a fake fetch, and in Node against a running
 * backend; it touches neither `window` nor `document`.
 *
 * Search, identity and metadata are the backend's. Recommendations, the
 * follow shelf and similar titles are worked out here (`data/feed.ts`) over
 * the features pool, which is kept per content kind and refreshed from the
 * backend's deltas.
 */
export class HttpApi implements Api {
  readonly #call: Transport;
  readonly #now: () => number;
  readonly #watch: (topic: ApiTopic, listener: () => void) => () => void;
  readonly #pools = new FeaturesPools();
  readonly #vocabulary = new VocabularyCache();
  /** Which names belong together, as R3e last gave them; `null` before it has. */
  #known: KnownNames | null = null;
  /** Resolves `NAMES_WAIT_MS` after the last request for them began, however many wait for it, and since when. */
  #namesWaited: Promise<void> = Promise.resolve();
  /** One request at a time for the names, and per kind for the pool and the vocabulary; callers in between share it. */
  readonly #syncing = new Map<string, Promise<void>>();
  readonly #relatedByTitle = new Map<string, readonly TitleSummary[]>();
  #relatedLocale: string | null = null;
  #kinds: Promise<readonly ContentKind[]> | null = null;
  #reader: { readonly key: string; readonly reader: RequestReader } | null = null;

  constructor(options: HttpApiOptions) {
    const base = options.base ?? '';
    this.#call = createTransport({ fetch: options.fetch, base, csrfToken: options.csrfToken ?? (() => null) });
    this.#now = options.now ?? Date.now;
    this.#watch = createWatch(options.events, `${base}${JFOX_PREFIX}/events`);
  }

  #get(path: string, query?: Call['query'], timeoutMs?: number): Promise<unknown> {
    return this.#call({ method: 'GET', path, query, timeoutMs });
  }

  #post(path: string, body: unknown, timeoutMs?: number): Promise<unknown> {
    return this.#call({ method: 'POST', path, body, timeoutMs });
  }

  /** Runs `task` unless one for `key` is running, in which case the caller waits for that one. */
  #once(key: string, task: () => Promise<void>): Promise<void> {
    const running = this.#syncing.get(key);
    if (running) return running;
    const started = task().finally(() => this.#syncing.delete(key));
    this.#syncing.set(key, started);
    return started;
  }

  /** Brings the features pool of `kind` up to the backend's revision (R2). */
  #syncPool(kind: ContentKind): Promise<void> {
    return this.#once(`features:${kind}`, async () => {
      const since = this.#pools.since(kind);
      const answer = asFeatures(await this.#get('/catalog/features', { kind, since: since ?? undefined }));
      this.#pools.apply(kind, answer);
    });
  }

  /** Brings the names requests are read with, of `kind`, up to the backend's revision (R3). */
  #syncVocabulary(kind: ContentKind): Promise<void> {
    return this.#once(`vocabulary:${kind}`, async () => {
      const since = this.#vocabulary.since(kind);
      this.#vocabulary.apply(
        kind,
        asVocabulary(await this.#get('/catalog/vocabulary', { kind, since: since ?? undefined })),
      );
    });
  }

  /**
   * Brings which names belong together up to the backend's revision (R3e),
   * for what is worked out here and for the screens alike (`data/names.ts`).
   * The answer counts whatever its revision: with one request at a time it is
   * the latest, and a lower one is of a backend that has started over.
   */
  #syncNames(): Promise<void> {
    return this.#once('names', async () => {
      this.#namesWaited = new Promise((resolve) => setTimeout(resolve, NAMES_WAIT_MS));
      const answer = asNames(await this.#get('/catalog/names', { since: this.#known?.revision }));
      if (answer.unchanged) return;
      this.#known = { revision: answer.revision, groups: answer.groups };
      setNames(answer.groups);
    });
  }

  /** The same for something that can do without: it goes on with what is known when they cannot be had, or not soon. */
  #tryNames(): Promise<void> {
    const asked = this.#syncNames().catch(() => undefined);
    return Promise.race([asked, this.#namesWaited]);
  }

  /** The kinds on offer, read once: they do not change while the backend runs. */
  #offered(): Promise<readonly ContentKind[]> {
    this.#kinds ??= this.getCatalog().then(
      (catalog) => catalog.kinds,
      (error: unknown) => {
        this.#kinds = null;
        throw error;
      },
    );
    return this.#kinds;
  }

  /* Catalogue */

  async getCatalog(): Promise<Catalog> {
    return asCatalog(await this.#get('/catalog'));
  }

  async getHomeFeed({ kind, signals, feed, category }: HomeFeedRequest): Promise<HomeFeed> {
    const [, home] = await Promise.all([
      this.#syncPool(kind),
      this.#get(
        '/home',
        { kind, ...(feed ? { feed } : {}), ...(category ? { category } : {}) },
        feed || category ? LONG_MS : undefined,
      ),
      this.#tryNames(),
    ]);
    const latest = list<TitleSummary>(home, 'latest');
    const chart = list<HomeResponse['chart'][number]>(home, 'chart');
    const nextCursor =
      isRecord(home) && typeof home.nextCursor === 'string' && home.nextCursor ? home.nextCursor : undefined;
    const feeds = isRecord(home) && Array.isArray(home.feeds) ? (home.feeds as HomeFeedChannel[]) : undefined;
    const hidden = signals.hidden ?? [];
    const ranked = rankForUser(
      this.#pools.recommender(kind),
      signals,
      chart.map((entry) => entry.title.id),
    );
    const follows: FollowedTitle[] = followedReleases(this.#pools.titles(kind), signals.follows, {
      kind,
      now: this.#now(),
      days: FOLLOW_DAYS,
      hidden,
      limit: FOLLOW_LIMIT,
    });
    const wanted = [
      ...new Set([...ranked.map((item) => item.id), ...titlesNamedBy(ranked), ...follows.map((f) => f.id)]),
    ];
    const summaries = new Map((await this.getTitles(wanted)).map((title) => [title.id, title]));
    const summaryOf = (titleId: string) => summaries.get(titleId);
    return {
      recommendations: toRecommendations(ranked, summaryOf),
      fromFollows: follows.flatMap((entry) => {
        const title = summaryOf(entry.id);
        return title ? [{ title, follow: entry.follow }] : [];
      }),
      chart,
      latest: latest.filter((title) => !hidden.includes(title.id)),
      ...(nextCursor ? { nextCursor } : {}),
      ...(feeds && feeds.length > 0 ? { feeds } : {}),
    };
  }

  async getMoreLatest({
    kind,
    cursor,
    hidden = [],
  }: {
    readonly kind: ContentKind;
    readonly cursor: string;
    readonly hidden?: readonly string[];
  }): Promise<HomeLatestPage> {
    const answer = await this.#get('/home', { kind, cursor }, LONG_MS);
    const latest = list<TitleSummary>(answer, 'latest').filter((title) => !hidden.includes(title.id));
    const nextCursor =
      isRecord(answer) && typeof answer.nextCursor === 'string' && answer.nextCursor ? answer.nextCursor : undefined;
    return { latest, ...(nextCursor ? { nextCursor } : {}) };
  }

  async getHomeShelves(kind: ContentKind, source?: string): Promise<HomeShelves> {
    const answer = await this.#get('/home/shelves', { kind, ...(source ? { source } : {}) }, LONG_MS);
    return {
      todayHot: list<TitleSummary>(answer, 'todayHot'),
      shelves: list<HomeShelfSection>(answer, 'shelves'),
      studios: list<string>(answer, 'studios'),
    };
  }

  async getTitle(titleId: string, options?: TitleRequest): Promise<TitleDetail | null> {
    if (!askable(titleId)) return null;
    const answer = await this.#get(`/titles/${id(titleId)}`, undefined, LONG_MS);
    if (!isRecord(answer) || !('title' in answer)) throw transportError('BAD_RESPONSE');
    if (answer.title === null) return null;
    const { relatedTitles: rawRelated, ...wire } = record<TitleDetailWire>(answer, 'title');
    const currentLocale = getLocale();
    if (this.#relatedLocale !== currentLocale) {
      this.#relatedByTitle.clear();
      this.#relatedLocale = currentLocale;
    }
    const relatedTitles = Array.isArray(rawRelated) ? rawRelated : [];
    if (relatedTitles.length > 0) this.#relatedByTitle.set(wire.id, relatedTitles);
    const relatedMap = new Map(relatedTitles.map((item) => [item.id, item]));
    const hidden = options?.hidden ?? [];
    await Promise.all([this.#syncPool(wire.kind), this.#tryNames()]);
    const ranked = this.#rankHybridSimilar(
      wire.id,
      wire.kind,
      hidden,
      relatedTitles.map((item) => item.id),
    );
    const initial = ranked.slice(0, SIMILAR_LIMIT);
    const missingIds = initial.map((s) => s.id).filter((id) => !relatedMap.has(id));
    const summaries =
      missingIds.length > 0
        ? new Map((await this.getTitles(missingIds)).map((s) => [s.id, s]))
        : new Map<string, TitleSummary>();
    const similar = initial.flatMap((s) => {
      const summary = summaries.get(s.id) ?? relatedMap.get(s.id);
      return summary ? [{ title: summary, reason: s.reason }] : [];
    });
    const hasMoreSimilar =
      ranked.length > SIMILAR_LIMIT || wire.cast.length > 0 || wire.genres.length > 0 || wire.studio !== null;
    return {
      ...wire,
      similar,
      ...(hasMoreSimilar ? { hasMoreSimilar: true } : {}),
    };
  }

  async getMoreSimilar({
    id: titleId,
    kind,
    exclude,
    hidden = [],
    limit = 12,
    cursor,
  }: {
    readonly id: string;
    readonly kind: ContentKind;
    readonly exclude: readonly string[];
    readonly hidden?: readonly string[];
    readonly limit?: number;
    readonly cursor?: string;
  }): Promise<SimilarTitlesPage> {
    if (!askable(titleId)) return { items: [], hasMore: false };
    await Promise.all([this.#syncPool(kind), this.#tryNames()]);
    const hiddenAndExcluded = [...new Set([...hidden, ...exclude])];
    const currentLocale = getLocale();
    if (this.#relatedLocale !== currentLocale) {
      this.#relatedByTitle.clear();
      this.#relatedLocale = currentLocale;
    }
    const relatedList = this.#relatedByTitle.get(titleId) ?? [];
    const relatedMap = new Map(relatedList.map((item) => [item.id, item]));
    const localRanked = this.#rankHybridSimilar(
      titleId,
      kind,
      hiddenAndExcluded,
      relatedList.map((item) => item.id),
    ).slice(0, limit);
    const missingIds = localRanked.map((s) => s.id).filter((id) => !relatedMap.has(id));
    const localSummaries =
      missingIds.length > 0
        ? new Map((await this.getTitles(missingIds)).map((s) => [s.id, s]))
        : new Map<string, TitleSummary>();
    const localItems: Recommendation[] = localRanked.flatMap((s) => {
      const summary = localSummaries.get(s.id) ?? relatedMap.get(s.id);
      return summary ? [{ title: summary, reason: s.reason }] : [];
    });
    if (localItems.length >= limit) {
      return {
        items: localItems.slice(0, limit),
        hasMore: true,
        ...(cursor ? { nextCursor: cursor } : {}),
      };
    }
    const remaining = limit - localItems.length;
    const request: MoreSimilarRequest = {
      exclude: [...new Set([...hiddenAndExcluded, ...localItems.map((i) => i.title.id)])].slice(
        0,
        SUMMARIES_PER_REQUEST,
      ),
      limit: remaining,
      ...(cursor ? { cursor } : {}),
    };
    const answer = await this.#post(`/titles/${id(titleId)}/similar/more`, request, LONG_MS);
    const wireItems = list<SimilarWireItem>(answer, 'items');
    const nextCursor =
      isRecord(answer) && typeof answer.nextCursor === 'string' && answer.nextCursor ? answer.nextCursor : undefined;
    const hasMore = isRecord(answer) && answer.hasMore === true;
    if (wireItems.length > 0) {
      try {
        await Promise.all([this.#syncPool(kind), this.#tryNames()]);
      } catch {
        // Pool sync failure must not discard live similar results.
      }
    }
    const localReasons = new Map(
      (this.#pools.has(kind, titleId)
        ? similarTitles(this.#pools.recommender(kind), titleId, hidden, Infinity)
        : []
      ).map((s) => [s.id, s.reason]),
    );
    const seen = new Set<string>([...hiddenAndExcluded, ...localItems.map((i) => i.title.id)]);
    const remoteItems: Recommendation[] = [];
    for (const item of wireItems) {
      if (!item?.title || seen.has(item.title.id)) continue;
      seen.add(item.title.id);
      remoteItems.push({
        title: item.title,
        reason: localReasons.get(item.title.id) ?? matchToReason(item.match),
      });
    }
    return {
      items: [...localItems, ...remoteItems],
      hasMore,
      ...(nextCursor ? { nextCursor } : {}),
    };
  }

  /** Ranks local @jfox/recommend matches merged with upstream source-native `relatedIds`. */
  #rankHybridSimilar(
    titleId: string,
    kind: ContentKind,
    hidden: readonly string[],
    relatedIds: readonly string[],
  ): SimilarTitleItem[] {
    const local = this.#pools.has(kind, titleId)
      ? similarTitles(this.#pools.recommender(kind), titleId, hidden, Infinity)
      : [];
    if (relatedIds.length === 0) return local;
    const localById = new Map(local.map((item) => [item.id, item]));
    const skip = new Set([titleId, ...hidden]);
    const seen = new Set<string>();
    const out: SimilarTitleItem[] = [];
    const push = (id: string, reason: RecommendationReason) => {
      if (skip.has(id) || seen.has(id)) return;
      seen.add(id);
      out.push({ id, reason });
    };
    for (const item of local) {
      if (item.reason.kind === 'sameSeries' || item.reason.kind === 'sameCast' || item.reason.kind === 'sameDirector') {
        push(item.id, item.reason);
      }
    }
    for (const relId of relatedIds) {
      push(relId, localById.get(relId)?.reason ?? { kind: 'related' });
    }
    for (const item of local) {
      push(item.id, item.reason);
    }
    return out;
  }

  async getTitles(ids: readonly string[]): Promise<TitleSummary[]> {
    const asked = ids.filter(askable);
    const titles: TitleSummary[] = [];
    for (let start = 0; start < asked.length; start += SUMMARIES_PER_REQUEST) {
      const request: SummariesRequest = { ids: asked.slice(start, start + SUMMARIES_PER_REQUEST) };
      titles.push(...list<TitleSummary>(await this.#post('/titles/summaries', request), 'titles'));
    }
    return titles;
  }

  async getStreams(ref: PlayableRef): Promise<Stream[]> {
    if (!askable(ref.titleId)) throw new ApiError('not-found', 'NOT_FOUND -');
    const answer = await this.#get(
      `/titles/${id(ref.titleId)}/streams`,
      { episode: ref.episodeId ?? undefined },
      LONG_MS,
    );
    // The play addresses are the backend's own, stable and same-origin: handed on untouched.
    return [...list<Stream>(answer, 'streams')];
  }

  async getNames(): Promise<KnownNames> {
    // An answer that is on its way may be from before the change that made the caller ask.
    await this.#syncing.get('names')?.catch(() => undefined);
    try {
      await this.#syncNames();
    } catch (error) {
      // A backend from before the route knows of no names that belong together.
      if (!isMissingRoute(error)) throw error;
    }
    return this.#known ?? { revision: 0, groups: [] };
  }

  /* Search */

  async interpretRequest(text: string): Promise<Interpretation> {
    const kinds = await this.#offered();
    await Promise.all([...kinds.map((kind) => this.#syncVocabulary(kind)), this.#tryNames()]);
    const { key: revisions, vocabulary } = this.#vocabulary.merged(kinds);
    // The reader indexes every name, in the interface's language where it can: it is rebuilt when one of them changed.
    const key = `${revisions};${namesVersion()};${getLocale()}`;
    const held =
      this.#reader?.key === key ? this.#reader : (this.#reader = { key, reader: createRequestReader(vocabulary) });
    return held.reader.read(text, new Date(this.#now()).getFullYear());
  }

  async searchTitles(query: TitleQuery): Promise<TitleSearchResult> {
    const answer = await this.#post('/titles/search', fitQuery(query), LONG_MS);
    const titles = list<TitleSummary>(answer, 'titles');
    const says = (what: 'hasMore' | 'unanswered') => isRecord(answer) && answer[what] === true;
    return {
      titles,
      total: member(answer, 'total', isCount),
      ...(says('hasMore') ? { hasMore: true } : {}),
      ...(says('unanswered') ? { unanswered: true } : {}),
    };
  }

  async getSearchFacets(kind: ContentKind): Promise<SearchFacets> {
    const answer = await this.#get('/catalog/facets', { kind });
    return {
      categories: list<CategoryOption>(answer, 'categories'),
      studios: list<string>(answer, 'studios'),
      people: list<string>(answer, 'people'),
      series: isRecord(answer) && Array.isArray(answer.series) ? (answer.series as readonly string[]) : [],
      directors: isRecord(answer) && Array.isArray(answer.directors) ? (answer.directors as readonly string[]) : [],
      years: list<number>(answer, 'years'),
    };
  }

  async searchFacetValues(kind: ContentKind, facet: 'studio' | 'person', query: string): Promise<readonly string[]> {
    const trimmed = query.trim();
    if (!trimmed) return [];
    const answer = await this.#get('/catalog/facets/search', { kind, facet, q: trimmed });
    return list<string>(answer, 'items');
  }

  async listActresses(request: ActressListRequest = {}): Promise<ActressListPage> {
    const answer = await this.#get('/actresses', {
      q: request.q?.trim() || undefined,
      sort: request.sort,
      cursor: request.cursor,
      limit: request.limit,
    });
    const items = list<ActressEntry>(answer, 'items');
    const hasMore = isRecord(answer) && answer.hasMore === true;
    const nextCursor = isRecord(answer) && typeof answer.nextCursor === 'string' ? answer.nextCursor : undefined;
    return { items, hasMore, ...(nextCursor ? { nextCursor } : {}) };
  }

  /* Subtitles (M9 local subtitle library) */

  async searchSubtitles(query: SubtitleQuery): Promise<SubtitleSearchResult> {
    const answer = await this.#post('/subtitles/search', query, LONG_MS);
    return {
      hits: list<SubtitleHit>(answer, 'hits'),
      total: member(answer, 'total', isCount),
    };
  }

  async getSubtitlePackage(ref: PlayableRef): Promise<SubtitlePackage | null> {
    if (!askable(ref.titleId)) return null;
    const answer = await this.#get('/subtitles/package', {
      titleId: ref.titleId,
      episodeId: ref.episodeId ?? undefined,
    });
    if (!isRecord(answer)) throw transportError('BAD_RESPONSE');
    if (answer.package === null) return null;
    if (!isRecord(answer.package)) throw transportError('BAD_RESPONSE');
    return answer.package as unknown as SubtitlePackage;
  }

  async getSubtitleLibrary(): Promise<SubtitleLibraryStatus> {
    const answer = await this.#get('/subtitles/library');
    if (!isRecord(answer) || typeof answer.state !== 'string') throw transportError('BAD_RESPONSE');
    return answer as unknown as SubtitleLibraryStatus;
  }

  async syncSubtitleLibrary(): Promise<SubtitleLibraryStatus> {
    const answer = await this.#post('/subtitles/sync', {}, LONG_MS);
    if (!isRecord(answer) || typeof answer.state !== 'string') throw transportError('BAD_RESPONSE');
    return answer as unknown as SubtitleLibraryStatus;
  }

  async importSubtitles(request: SubtitleImportRequest): Promise<SubtitleImportResult> {
    const answer = await this.#post('/subtitles/import', request, LONG_MS);
    return {
      cueCount: member(answer, 'cueCount', isCount),
      diagnostics: list<SubtitleImportResult['diagnostics'][number]>(answer, 'diagnostics'),
      replaced: isRecord(answer) && isRecord(answer.replaced) ? (answer.replaced as unknown as ImportedTrack) : null,
    };
  }

  async removeImportedSubtitles(target: PlayableRef, language?: LanguageCode): Promise<readonly ImportedTrack[]> {
    return list<ImportedTrack>(await this.#post('/subtitles/remove', { target, language }), 'removed');
  }

  async restoreImportedSubtitles(target: PlayableRef, tracks: readonly ImportedTrack[]): Promise<void> {
    for (const track of tracks) await this.#post('/subtitles/restore', { target, track }, LONG_MS);
  }

  /* Sources */

  async getSources(): Promise<Source[]> {
    return [...list<Source>(await this.#get('/sources'), 'sources')];
  }

  async setSourceEnabled(sourceId: string, enabled: boolean): Promise<Source> {
    return record<Source>(await this.#post(`/sources/${id(sourceId)}/enabled`, { enabled }), 'source');
  }

  async inspectRepository(address: string): Promise<RepositoryCheck> {
    return asRepositoryCheck(await this.#post('/repositories/inspect', { address }, INSTALL_MS));
  }

  async installPlugins(address: string, pluginIds: readonly string[]): Promise<Source[]> {
    const request: InstallRequest = { address, ids: [...pluginIds] };
    return [...list<Source>(await this.#post('/repositories/install', request, INSTALL_MS), 'sources')];
  }

  async removeSource(sourceId: string): Promise<void> {
    // No body and no content-type: an empty JSON body is a 400 to the backend's parser.
    await this.#call({ method: 'DELETE', path: `/sources/${id(sourceId)}` });
  }

  async checkSource(sourceId: string): Promise<Source> {
    return record<Source>(await this.#post(`/sources/${id(sourceId)}/check`, {}), 'source');
  }

  /** Human-only visible verification window (milestone M7). */
  async verifySource(sourceId: string): Promise<Source> {
    return record<Source>(await this.#post(`/sources/${id(sourceId)}/verify`, {}, VERIFY_MS), 'source');
  }

  /* Phone access */

  async getPhoneAccess(): Promise<PhoneAccess> {
    return asPhoneAccess(await this.#get('/phone-access'));
  }

  async setPhoneAccessEnabled(enabled: boolean): Promise<PhoneAccess> {
    return asPhoneAccess(await this.#post('/phone-access/enabled', { enabled }));
  }

  async approveDevice(deviceId: string): Promise<PhoneAccess> {
    return asPhoneAccess(await this.#post(`/phone-access/devices/${id(deviceId)}/approve`, {}));
  }

  async declineDevice(deviceId: string): Promise<PhoneAccess> {
    return asPhoneAccess(await this.#post(`/phone-access/devices/${id(deviceId)}/decline`, {}));
  }

  async removeDevice(deviceId: string): Promise<PhoneAccess> {
    return asPhoneAccess(await this.#post(`/phone-access/devices/${id(deviceId)}/remove`, {}));
  }

  /* What the user keeps */

  async getUserState(since?: number): Promise<SharedUserState> {
    return asUserState(await this.#get('/user-state', { since }));
  }

  async saveUserState(base: number, state: Readonly<Record<string, unknown>>): Promise<UserStateSaved> {
    const request: SaveUserStateRequest = { base, state };
    const answer = await this.#post('/user-state', request);
    return { ...asUserState(answer), saved: isRecord(answer) && answer.saved === true };
  }

  /* App lock */

  async getAppLock(): Promise<AppLockStatus> {
    return asLock(await this.#get('/lock'));
  }

  async verifyAppLock(passcode: string): Promise<boolean> {
    return member(await this.#post('/lock/verify', { passcode }), 'ok', (v): v is boolean => typeof v === 'boolean');
  }

  async setAppLock(passcode: string | null, current?: string): Promise<AppLockStatus> {
    const request: SetPasscodeRequest = current === undefined ? { passcode } : { passcode, current };
    return asLock(await this.#post('/lock/passcode', request));
  }

  async unlockApp(passcode: string): Promise<AppLockStatus> {
    return asLock(await this.#post('/lock/unlock', { passcode }));
  }

  async lockApp(): Promise<AppLockStatus> {
    return asLock(await this.#post('/lock/lock', {}));
  }

  /* Network proxy (computer only) */

  async getNetworkConfig(): Promise<NetworkConfig> {
    return asNetworkConfig(await this.#get('/network'));
  }

  async setNetworkConfig(proxyUrl: string | null): Promise<NetworkConfig> {
    return asNetworkConfig(await this.#post('/network', { proxyUrl }));
  }

  async restartApp(): Promise<boolean> {
    return member(await this.#post('/app/restart', {}), 'restarting', (v): v is boolean => typeof v === 'boolean');
  }

  /* Updates (computer only) */

  async getUpdate(): Promise<AppUpdate> {
    return asUpdate(await this.#get('/update'));
  }

  async checkUpdate(): Promise<AppUpdate> {
    return asUpdate(await this.#post('/update/check', {}));
  }

  async setUpdateChecks(automatic: boolean): Promise<AppUpdate> {
    return asUpdate(await this.#post('/update/automatic', { automatic }));
  }

  /* Changes */

  watch(topic: ApiTopic, listener: () => void): () => void {
    return this.#watch(topic, listener);
  }
}

import { MAX_FILE_BYTES, MAX_LINE_HITS } from '@jfox/subtitle-core';
import { searchLines, type LineRequest } from '../../screens/find/lines';
import { ApiError, type Api, type ApiErrorCode } from '../api';
import type {
  ApiTopic,
  Catalog,
  ContentKind,
  FollowKind,
  FollowTarget,
  PluginPreview,
  RecommendationReason,
  RepositoryPreview,
  Source,
  SourcePermission,
  Stream,
  TitleDetail,
  TitleQuery,
  TitleSummary,
  UserSignals,
} from '../types';

/*
 * One conformance suite for every implementation of `Api` (spec M8 §8):
 * `MockApi` under vitest (worlds.ts) and `HttpApi` against the running
 * desktop backend (desktop/app/test/conformance). Runner-agnostic and free
 * of Node imports: each runner supplies its own assertions as a `Check`.
 */

/** Assertions, supplied by the runner: vitest builds it on `expect`, the Node runner on `node:assert/strict`. Each throws an Error on failure. */
export interface Check {
  ok(value: unknown, message?: string): asserts value;
  /** Deep, strict equality. */
  equal(actual: unknown, expected: unknown, message?: string): void;
}

/** What answered a stream's play address (HTTP world only). */
export interface PlaybackProbe {
  /** Status of the play address itself: 307 when it plays. */
  readonly status: number;
  /** `content-type` of what the redirect led to; `''` when it did not redirect. */
  readonly contentType: string;
  /** A range request on what it led to answered 206. */
  readonly ranged: boolean;
  /** It led to `/api/v1/media/…`, and a playlist names nothing else. */
  readonly mediaOnly: boolean;
}

export interface ConformanceWorld {
  readonly name: string;
  readonly api: Api;
  /** A repository with at least one installable video plugin and one installable metadata plugin. */
  readonly repository: string;
  /** An https address nothing answers at. */
  readonly unreachableRepository: string;
  /** A title the repository's video plugin plays: its canonical code and another spelling of it. */
  readonly playable: { readonly code: string; readonly typed: string };
  /** Whether the world has a weekly chart (the demo's); the M8 backend has none. */
  readonly chart: boolean;
  /** Whether the sources have another name for the first person in the playable title and in the newest one. */
  readonly names: boolean;
  /** HTTP world only: follows a stream's play address and checks what answers (status, type, a range). */
  readonly probePlayback?: (stream: Stream) => Promise<PlaybackProbe>;
  /** Makes the sites refuse with their check, and lets the user through again. */
  readonly verification: { require(): Promise<void>; clear(): Promise<void> };
}

export interface ConformanceCase {
  readonly id: string;
  readonly name: string;
  run(world: ConformanceWorld, check: Check): Promise<void>;
}

/** Awaits `promise`, which must reject with an `ApiError` of `code`; resolves with that error. */
export async function rejectsWith(check: Check, promise: Promise<unknown>, code: ApiErrorCode): Promise<ApiError> {
  let outcome:
    | { readonly settled: 'resolved'; readonly value: unknown }
    | { readonly settled: 'rejected'; readonly error: unknown };
  try {
    outcome = { settled: 'resolved', value: await promise };
  } catch (error) {
    outcome = { settled: 'rejected', error };
  }
  check.ok(outcome.settled === 'rejected', `expected a rejection with ${code}, got a value`);
  const { error } = outcome;
  check.ok(error instanceof ApiError, `expected an ApiError with ${code}, got ${String(error)}`);
  check.equal(error.code, code, `the code of ApiError "${error.message}"`);
  return error;
}

const EMPTY_SIGNALS: UserSignals = { favourites: [], follows: [], watched: [], inProgress: [] };
const STATES: ReadonlySet<string> = new Set(['new', 'update', 'installed', 'incompatible', 'rejected']);
const PERMISSIONS: ReadonlySet<SourcePermission> = new Set(['verification', 'session', 'storage', 'browser']);
const REASONS: ReadonlySet<RecommendationReason['kind']> = new Set([
  'followedPerson',
  'followedSeries',
  'sameSeriesAsFavourite',
  'sameSeriesAndDirectorAsWatched',
  'sharedGenres',
  'sameSeries',
  'sameCast',
  'sameDirector',
  'sameStudio',
  'sameGenres',
  'followedStudio',
  'followedDirector',
  'followedGenre',
  'popular',
  'related',
]);
const NAME_KINDS: ReadonlySet<FollowKind> = new Set(['person', 'series', 'director', 'studio', 'genre']);
const MEDIA_TYPES: ReadonlySet<string> = new Set(['video/mp4', 'application/vnd.apple.mpegurl']);
/** A word no title has, so a search for it can only be answered by asking the sources. */
const NOTHING = 'zzqx-no-such-word';
const SRT = '1\n00:00:01,000 --> 00:00:03,000\n好久不见。\n';

/** How long a change may take to be announced (an event stream over HTTP). */
const ANNOUNCE_MS = 5000;
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Every name the sources have for a person, the given one among them. Read
 * from `getNames` alone, not by `data/names.ts`: the suite does not lean on
 * the code it checks.
 */
async function namesFor(api: Api, person: string): Promise<readonly string[]> {
  const groups = (await api.getNames?.())?.groups ?? [];
  return groups.find(({ kind, names }) => kind === 'person' && names.includes(person))?.names ?? [person];
}

/** The titles' own pages, which name the cast; a source's list may not. */
const pagesOf = async (api: Api, titles: readonly TitleSummary[]): Promise<TitleDetail[]> =>
  (await Promise.all(titles.map((title) => api.getTitle(title.id)))).filter((page) => page !== null);

/** What the cases learn and hand on to the next ones: they run in order on one world. */
interface Shared {
  catalog?: Catalog;
  kind?: ContentKind;
  /** Changes announced through `watch`, per topic, since C01. */
  readonly announced: Record<ApiTopic, number>;
  stopWatching: Array<() => void>;
  preview?: RepositoryPreview;
  title?: TitleDetail;
  streams?: readonly Stream[];
  /** The video source that plays the playable title. */
  video?: string;
}

export function conformanceCases(): readonly ConformanceCase[] {
  const shared: Shared = {
    announced: {
      sources: 0,
      'app-lock': 0,
      'subtitle-library': 0,
      'phone-access': 0,
      update: 0,
      'user-state': 0,
      names: 0,
    },
    stopWatching: [],
  };
  const need = <T>(check: Check, value: T | undefined, what: string): T => {
    check.ok(value !== undefined, `${what} (from an earlier case) is missing`);
    return value;
  };
  /** Waits until `topic` was announced after `before` changes, as a screen watching it would be told. */
  const announcedAfter = async (check: Check, topic: ApiTopic, before: number) => {
    for (let waited = 0; shared.announced[topic] <= before && waited < ANNOUNCE_MS; waited += 25) await sleep(25);
    check.ok(shared.announced[topic] > before, `watch('${topic}') fired`);
  };
  const capabilities = (check: Check) => need(check, shared.catalog, 'the catalogue').capabilities;
  const kind = (check: Check) => need(check, shared.kind, 'the content kind');

  const cases: ConformanceCase[] = [
    {
      id: 'C01',
      name: 'the catalogue: kinds, the computer as client, five capabilities',
      async run({ api }, check: Check) {
        const catalog = await api.getCatalog();
        check.ok(catalog.kinds.length > 0, 'kinds on offer');
        check.equal(catalog.client, 'computer');
        for (const flag of [
          'browserSources',
          'verificationWindow',
          'subtitles',
          'subtitleSync',
          'phoneAccess',
        ] as const) {
          check.equal(typeof catalog.capabilities[flag], 'boolean', `capabilities.${flag}`);
        }
        shared.catalog = catalog;
        shared.kind = catalog.kinds[0];
        // Listening from here on, as the shell does, so later cases can see what was announced.
        for (const topic of ['sources', 'app-lock'] as const) {
          shared.stopWatching.push(api.watch(topic, () => void shared.announced[topic]++));
        }
      },
    },
    {
      id: 'C02',
      name: 'a fresh start: no sources, nothing to play, nothing latest',
      async run(world, check: Check) {
        const { api } = world;
        check.equal(await api.getSources(), []);
        try {
          check.equal(await api.getStreams({ titleId: world.playable.code }), []);
        } catch (error) {
          check.ok(error instanceof ApiError && error.code === 'not-found', `streams: ${String(error)}`);
        }
        const feed = await api.getHomeFeed({ kind: kind(check), signals: EMPTY_SIGNALS });
        check.equal(feed.latest, []);
        check.equal(feed.recommendations, []);
        check.equal(feed.fromFollows, []);
        if (!world.chart) check.equal(feed.chart, []);
        // Nothing has described a title yet: nothing to find, nothing to name.
        check.equal(await api.searchTitles({ tokens: [], kind: kind(check) }), { titles: [], total: 0 });
        check.equal(await api.getTitle(world.playable.typed), null, `${world.playable.typed} before any source`);
      },
    },
    {
      id: 'C03',
      name: 'a repository address that is not one, and one nothing answers at',
      async run({ api, repository, unreachableRepository }, check: Check) {
        await rejectsWith(check, api.inspectRepository('not an address'), 'invalid');
        // An https address without a port: anything else is refused before it is fetched.
        await rejectsWith(check, api.inspectRepository(repository.replace(/^https:/, 'http:')), 'invalid');
        const ported = new URL(repository);
        ported.port = '8443';
        await rejectsWith(check, api.inspectRepository(ported.href), 'invalid');
        const unreachable = await api.inspectRepository(unreachableRepository);
        check.ok(unreachable.status === 'problem', 'unreachable is a problem');
        check.equal(unreachable.problem, 'unreachable');
      },
    },
    {
      id: 'C04',
      name: 'inspecting a repository: states, permissions, hosts, what an update adds; the same answer again',
      async run({ api, repository }, check: Check) {
        const first = await api.inspectRepository(repository);
        check.ok(first.status === 'ok', `the repository can be installed from (${JSON.stringify(first)})`);
        const { plugins } = first.repository;
        for (const plugin of plugins) {
          const name = `plugin ${plugin.id}`;
          check.ok(STATES.has(plugin.state), `${name}: state ${plugin.state}`);
          check.ok(
            plugin.permissions.every((p) => PERMISSIONS.has(p)),
            `${name}: permissions ${plugin.permissions.join()}`,
          );
          if (plugin.state === 'new') {
            check.ok(plugin.hosts.length > 0, `${name}: hosts`);
            check.equal(plugin.current, null, `${name}: current`);
          }
          if (plugin.state !== 'update') check.equal(plugin.added, null, `${name}: added`);
          check.equal(plugin.rejection !== null, plugin.state === 'rejected', `${name}: rejection`);
        }
        const fresh = (role: PluginPreview['role']) => plugins.some((p) => p.state === 'new' && p.role === role);
        check.ok(fresh('video'), 'a new video plugin');
        check.ok(fresh('metadata'), 'a new metadata plugin');
        for (let again = 0; again < 2; again++) check.equal(await api.inspectRepository(repository), first);
        shared.preview = first.repository;
      },
    },
    {
      id: 'C05',
      name: 'installing a plugin the inspection did not list installs nothing',
      async run({ api, repository }, check: Check) {
        await rejectsWith(check, api.installPlugins(repository, ['no-such-plugin']), 'invalid');
        check.equal(await api.getSources(), []);
      },
    },
    {
      id: 'C06',
      name: 'installing what can be installed: enabled sources with the previewed roles, announced',
      async run({ api, repository }, check: Check) {
        const preview = need(check, shared.preview, 'the inspection');
        const { browserSources } = capabilities(check);
        const installable = preview.plugins.filter(
          (p) => (p.state === 'new' || p.state === 'update') && (browserSources || !p.permissions.includes('browser')),
        );
        const before = shared.announced.sources;
        const installed = await api.installPlugins(
          repository,
          installable.map((p) => p.id),
        );
        check.equal(installed.length, installable.length, 'one source per plugin');
        for (const source of installed) {
          const plugin = installable.find((p) => p.name === source.name);
          check.ok(plugin, `source ${source.id} is one of the plugins`);
          check.equal([source.enabled, source.role], [true, plugin.role], `source ${source.id}`);
          /*
           * Each one is checked once as it goes in, and nothing is reported
           * that did not happen: a video source's front page was asked (ok,
           * and when); a metadata source has nothing it knows to ask for yet
           * (unknown, never checked).
           */
          check.equal(
            [source.health, source.checkedAt !== null],
            source.role === 'video' ? ['ok', true] : ['unknown', false],
            `source ${source.id}: what its check after installing found`,
          );
        }
        const listed = new Set((await api.getSources()).map((s) => s.id));
        check.ok(
          installed.every((s) => listed.has(s.id)),
          'getSources lists them',
        );
        await announcedAfter(check, 'sources', before);
        const again = await api.inspectRepository(repository);
        if (again.status === 'problem') {
          check.equal(again.problem, 'installed');
        } else {
          const states = new Map(again.repository.plugins.map((p) => [p.id, p.state]));
          for (const plugin of installable) check.equal(states.get(plugin.id), 'installed', `plugin ${plugin.id}`);
        }
      },
    },
    {
      id: 'C07',
      name: 'a title by its code as typed, by its id, among summaries; unknown ids',
      async run({ api, playable }, check: Check) {
        const title = await api.getTitle(playable.typed);
        check.ok(title, `${playable.typed} is found`);
        check.equal(title.code, playable.code);
        check.equal((await api.getTitle(title.id))?.id, title.id);
        check.equal(
          (await api.getTitles([playable.typed, 'no-such-title'])).map((t) => t.id),
          [title.id],
        );
        check.equal(await api.getTitles([]), []);
        check.equal(await api.getTitle('no-such-title'), null);
        shared.title = title;
      },
    },
    {
      id: 'C08',
      name: 'search by a code in another spelling, excluded, counted, paged',
      async run({ api, playable }, check: Check) {
        const title = need(check, shared.title, 'the playable title');
        const code = { type: 'code', value: playable.typed } as const;
        const found = await api.searchTitles({ tokens: [code], kind: kind(check) });
        check.equal([found.titles.map((t) => t.id), found.total], [[title.id], 1]);
        const excluded = await api.searchTitles({ tokens: [{ ...code, negated: true }], kind: kind(check) });
        check.ok(!excluded.titles.some((t) => t.id === title.id), 'an excluded code is absent');
        const counted = await api.searchTitles({ tokens: [], kind: kind(check), limit: 0 });
        check.equal(counted.titles, []);
        check.ok(counted.total >= 1, 'a total without titles');
        const size = Math.max(1, Math.ceil(counted.total / 3));
        const paged: string[] = [];
        for (let offset = 0; offset < counted.total; offset += size) {
          const page = await api.searchTitles({ tokens: [], kind: kind(check), offset, limit: size });
          check.equal(page.total, counted.total, `total at offset ${offset}`);
          paged.push(...page.titles.map((t) => t.id));
        }
        check.equal(paged.length, counted.total, 'the pages add up to the total');
        check.equal(new Set(paged).size, counted.total, 'no title on two pages');
      },
    },
    {
      id: 'C09',
      name: 'search newest first; a person from the cast',
      async run({ api }, check: Check) {
        const title = need(check, shared.title, 'the playable title');
        // The sources' first page brings in more titles than the playable one.
        const { latest } = await api.getHomeFeed({ kind: kind(check), signals: EMPTY_SIGNALS });
        const pages = await pagesOf(api, latest);
        const newest = await api.searchTitles({ tokens: [], kind: kind(check), sort: 'newest' });
        const dates = newest.titles.map((t) => t.releaseDate);
        const unknownFrom = dates.indexOf(null);
        const known = unknownFrom < 0 ? dates : dates.slice(0, unknownFrom);
        check.ok(
          dates.slice(known.length).every((date) => date === null),
          'unknown release dates last',
        );
        check.equal(known, [...known].sort().reverse(), 'release dates do not increase');
        const person = title.cast[0];
        check.ok(person, 'the playable title names its cast');
        const names = await namesFor(api, person);
        const has = (t: TitleSummary) => t.cast.some((name) => names.includes(name));
        const theirs = pages.filter(has);
        check.ok(theirs.length >= 2, `several titles with ${person}`);
        check.ok(
          pages.some((t) => t.cast.length > 0 && !has(t)),
          `a title without ${person}`,
        );
        const cast = await api.searchTitles({ tokens: [{ type: 'person', value: person }], kind: kind(check) });
        const found = new Set(cast.titles.map((t) => t.id));
        check.ok(found.has(title.id), 'the title itself has that person');
        for (const t of theirs) check.ok(found.has(t.id), `${t.id} is found by ${person}`);
        for (const t of cast.titles) {
          check.ok(t.cast.length === 0 || has(t), `${t.id} has ${person}`);
        }
      },
    },
    {
      id: 'C10',
      name: 'reading a request with a code as typed',
      async run({ api, playable }, check: Check) {
        const read = await api.interpretRequest(playable.typed);
        check.equal(read.text, playable.typed);
        check.ok(
          read.tokens.some((t) => t.type === 'code' && t.value === playable.code),
          `a code token ${playable.code} in ${JSON.stringify(read.tokens)}`,
        );
        check.equal(read.spans.length, read.tokens.length, 'a span per token');
      },
    },
    {
      id: 'C24',
      name: 'inputs at the edges of what the routes take: a long pasted word, a long page, an empty id',
      async run({ api }, check: Check) {
        const title = need(check, shared.title, 'the playable title');
        const pasted = await api.searchTitles({
          tokens: [{ type: 'keyword', value: 'あ'.repeat(300) }],
          kind: kind(check),
        });
        check.equal(pasted.total, 0, 'a 300-character word matches nothing');
        const long = await api.searchTitles({ tokens: [], kind: kind(check), limit: 2016 });
        check.ok(
          long.total > 0 && long.titles.length === long.total,
          'a page larger than the catalogue holds all of it',
        );
        check.equal(
          (await api.getTitles([title.id, '', 'x'.repeat(600)])).map((t) => t.id),
          [title.id],
          'ids no title can have are unknown',
        );
      },
    },
    {
      id: 'C26',
      name: 'a list that grows: what it shows stays at its place, in every order',
      async run({ api, playable }, check: Check) {
        const title = need(check, shared.title, 'the playable title');
        for (const sort of ['popular', 'relevance', 'newest', 'longest', 'shortest', 'dialogue'] as const) {
          const ids = async (more: Partial<TitleQuery> = {}) =>
            (await api.searchTitles({ tokens: [], kind: kind(check), sort, ...more })).titles.map((t) => t.id);
          // A first look may bring in titles that were not known.
          await ids();
          const all = await ids();
          // The last three, the last one first: nothing the order would give.
          const shown = [...all].reverse().slice(0, 3);
          const grown = [...shown, ...all.filter((id) => !shown.includes(id))];
          check.equal(
            await ids({ shown: [...shown, 'no-such-title'] }),
            grown,
            `${sort}: the new ones come after them`,
          );
          check.equal(await ids({ shown, limit: 4 }), grown.slice(0, 4), `${sort}: the limit counts them`);
        }
        const without = await api.searchTitles({
          tokens: [{ type: 'code', value: playable.typed, negated: true }],
          kind: kind(check),
          shown: [title.id],
        });
        check.ok(!without.titles.some((t) => t.id === title.id), 'what does not match goes, shown or not');
      },
    },
    {
      id: 'C11',
      name: 'streams: stable ids from enabled video sources, same-origin play addresses',
      async run({ api }, check: Check) {
        const title = need(check, shared.title, 'the playable title');
        const streams = await api.getStreams({ titleId: title.id });
        check.ok(streams.length > 0, 'the title plays');
        const ids = streams.map((s) => s.id);
        check.equal(new Set(ids).size, ids.length, 'ids are unique');
        check.equal(
          (await api.getStreams({ titleId: title.id })).map((s) => s.id),
          ids,
          'the same ids again',
        );
        const video = new Set((await api.getSources()).filter((s) => s.enabled && s.role === 'video').map((s) => s.id));
        for (const stream of streams) {
          check.ok(video.has(stream.sourceId), `${stream.id} comes from an enabled video source`);
          const { playback } = stream;
          if (playback === null) continue;
          check.ok(
            playback.url.startsWith('/api/v1/jfox/play/'),
            `${stream.id}: a same-origin play address (${playback.url})`,
          );
          check.ok(MEDIA_TYPES.has(playback.mimeType), `${stream.id}: ${playback.mimeType}`);
        }
        await rejectsWith(check, api.getStreams({ titleId: 'no-such-title' }), 'not-found');
        shared.streams = streams;
        shared.video = streams[0]!.sourceId;
      },
    },
    {
      id: 'C12',
      name: 'the play address: MP4 with a range, HLS naming only media addresses',
      async run({ probePlayback }, check: Check) {
        if (!probePlayback) return;
        const streams = need(check, shared.streams, 'the streams');
        const mp4 = streams.find((s) => s.playback?.mimeType === 'video/mp4');
        const hls = streams.find((s) => s.playback?.mimeType === 'application/vnd.apple.mpegurl');
        check.ok(mp4 && hls, 'an MP4 and an HLS stream');
        const file = await probePlayback(mp4);
        check.equal([file.status, file.ranged, file.mediaOnly], [307, true, true], `MP4 ${mp4.id}`);
        check.ok(file.contentType.startsWith('video/mp4'), `MP4 type ${file.contentType}`);
        const list = await probePlayback(hls);
        check.equal([list.status, list.mediaOnly], [307, true], `HLS ${hls.id}`);
        check.ok(/mpegurl/i.test(list.contentType), `HLS type ${list.contentType}`);
      },
    },
    {
      id: 'C13',
      name: 'turning a video source off and on: its streams go and come back, announced',
      async run({ api, probePlayback }, check: Check) {
        const title = need(check, shared.title, 'the playable title');
        const video = need(check, shared.video, 'the video source');
        const earlier = need(check, shared.streams, 'the streams').find((s) => s.sourceId === video);
        check.ok(earlier, 'a stream of the video source');
        const found = (await api.getSources()).find((s) => s.id === video);
        check.ok(found, 'the video source is listed');
        // Switching checks nothing: the source keeps what its last check found, and when.
        const observed = (source: Source) => [source.health, source.problem, source.checkedAt];
        const before = shared.announced.sources;
        const off = await api.setSourceEnabled(video, false);
        check.equal(off.enabled, false);
        check.equal(observed(off), observed(found), 'switched off, the same health');
        await announcedAfter(check, 'sources', before);
        const without = await api.getStreams({ titleId: title.id });
        check.ok(!without.some((s) => s.sourceId === video), 'none of its streams');
        if (probePlayback) {
          const { status } = await probePlayback(earlier);
          check.ok(status >= 400, `the earlier play address no longer plays (${status})`);
        }
        const on = await api.setSourceEnabled(video, true);
        check.equal(on.enabled, true);
        check.equal(observed(on), observed(found), 'switched on again, the same health');
        const back = await api.getStreams({ titleId: title.id });
        check.ok(
          back.some((s) => s.id === earlier.id),
          'its streams are back',
        );
        if (probePlayback) check.equal((await probePlayback(earlier)).status, 307, 'it plays again');
      },
    },
    {
      id: 'C14',
      name: 'a source that does not exist',
      async run({ api }, check: Check) {
        await rejectsWith(check, api.setSourceEnabled('no-such-source', true), 'not-found');
        await rejectsWith(check, api.removeSource('no-such-source'), 'not-found');
      },
    },
    {
      id: 'C15',
      name: 'home: latest without signals; with signals, nothing the user has, known reasons, true follows',
      async run({ api, names }, check: Check) {
        const title = need(check, shared.title, 'the playable title');
        const empty = await api.getHomeFeed({ kind: kind(check), signals: EMPTY_SIGNALS });
        check.ok(Array.isArray(empty.chart) && Array.isArray(empty.fromFollows), 'lists');
        check.equal(empty.recommendations, []);
        check.ok(empty.latest.length > 0, 'the sources have something latest');
        check.ok(
          empty.latest.every((t) => t.kind === kind(check)),
          'latest of the kind',
        );
        const others = empty.latest.map((t) => t.id).filter((id) => id !== title.id);
        // The first of the latest is new. Somebody in it is followed under their other name, if there is one,
        // and somebody who is not in it is followed before them.
        const pages = await pagesOf(api, empty.latest);
        const [release] = pages;
        const person = release?.cast[0];
        check.ok(release && person, 'the first of the latest names its cast');
        const stranger = pages.flatMap((t) => t.cast).find((name) => !release.cast.includes(name));
        check.ok(stranger, 'somebody who is not in it');
        const otherName = (await namesFor(api, person)).find((name) => name !== person);
        check.equal(otherName !== undefined, names, `${person} has another name`);
        const follows = [stranger, otherName ?? person].map((name): FollowTarget => ({
          kind: 'person',
          name,
          contentKind: kind(check),
        }));
        const signals: UserSignals = {
          favourites: [title.id],
          follows,
          watched: [],
          inProgress: others.slice(0, 1),
          hidden: others.slice(1, 2),
        };
        const feed = await api.getHomeFeed({ kind: kind(check), signals });
        const own = new Set([...signals.favourites, ...signals.inProgress, ...(signals.hidden ?? [])]);
        for (const entry of feed.recommendations) {
          check.ok(!own.has(entry.title.id), `${entry.title.id} is not the user's own or hidden`);
          check.ok(REASONS.has(entry.reason.kind), `reason ${entry.reason.kind}`);
        }
        check.ok(!feed.latest.some((t) => signals.hidden?.includes(t.id)), 'no hidden title among the latest');
        check.equal(
          feed.fromFollows.find((entry) => entry.title.id === release.id)?.follow,
          follows[1],
          `${release.id} is a release of ${follows[1]!.name}`,
        );
        for (const { title: listed, follow } of feed.fromFollows) {
          const page = await api.getTitle(listed.id);
          const called = await namesFor(api, follow.name);
          check.ok(
            page && [...page.cast, page.director].some((name) => name !== null && called.includes(name)),
            `${listed.id} has ${follow.name}`,
          );
        }
      },
    },
    {
      id: 'C16',
      name: 'similar titles: at most eight, never the title itself or a hidden one',
      async run({ api }, check: Check) {
        const title = need(check, shared.title, 'the playable title');
        const plain = await api.getTitle(title.id);
        check.ok(plain, 'the title');
        const hidden = plain.similar[0]?.title.id ?? 'no-such-title';
        const detail = await api.getTitle(title.id, { hidden: [hidden] });
        check.ok(detail, 'the title again');
        for (const similar of [plain.similar, detail.similar]) {
          check.ok(similar.length <= 8, `${similar.length} similar titles`);
          check.ok(!similar.some((s) => s.title.id === title.id), 'never the title itself');
        }
        check.ok(!detail.similar.some((s) => s.title.id === hidden), 'never a hidden title');
      },
    },
    {
      id: 'C25',
      name: 'names that belong together: groups of different names, a revision that does not fall, the same titles',
      async run({ api, names: several }, check: Check) {
        if (!api.getNames) {
          check.ok(!several, 'the names the sources have');
          return;
        }
        const { revision, groups } = await api.getNames();
        check.ok(Number.isInteger(revision) && revision >= 0, `revision ${revision}`);
        const seen = new Set<string>();
        for (const { kind: of, names } of groups) {
          const group = `${of} ${names.join(' / ')}`;
          check.ok(NAME_KINDS.has(of), `${group}: a known kind`);
          check.ok(names.length >= 2, `${group}: two names or more`);
          for (const name of names) {
            check.ok(name.trim() !== '' && !seen.has(`${of} ${name}`), `${group}: ${name} is there once`);
            seen.add(`${of} ${name}`);
          }
        }
        check.ok((await api.getNames()).revision >= revision, 'the revision does not fall');
        const title = need(check, shared.title, 'the playable title');
        const person = title.cast[0];
        check.ok(person, 'the playable title names its cast');
        const [one, other] = await namesFor(api, person);
        check.equal(other !== undefined, several, `${person} has another name`);
        if (!one || !other) return;
        const find = (value: string) => api.searchTitles({ tokens: [{ type: 'person', value }], kind: kind(check) });
        // Asking the sources may bring in titles the index did not have: counted once both were asked for.
        await find(one);
        const byOther = await find(other);
        check.equal(byOther.total, (await find(one)).total, `as many titles of ${other} as of ${one}`);
        check.ok(
          byOther.titles.some((t) => t.id === title.id),
          `${title.id} is found by ${other}`,
        );
      },
    },
    {
      id: 'C17',
      name: 'the subtitle library as the capability says',
      async run({ api }, check: Check) {
        const target = { titleId: need(check, shared.title, 'the playable title').id };
        if (!capabilities(check).subtitles) {
          await rejectsWith(check, api.searchSubtitles({ text: '雨' }), 'unavailable');
          await rejectsWith(check, api.getSubtitleLibrary(), 'unavailable');
          await rejectsWith(check, api.syncSubtitleLibrary(), 'unavailable');
          await rejectsWith(
            check,
            api.importSubtitles({ target, filename: 'a.srt', content: SRT, language: 'zh' }),
            'unavailable',
          );
          await rejectsWith(check, api.removeImportedSubtitles(target), 'unavailable');
          const track = { language: 'zh', filename: 'a.srt', importedAt: '2026-12-18T00:00:00.000Z', replacedAt: null };
          await rejectsWith(
            check,
            api.restoreImportedSubtitles(target, [{ ...track, cues: [[0, 1000, '好久不见。']] }]),
            'unavailable',
          );
          check.equal(await api.getSubtitlePackage(target), null);
          // Nothing has subtitles, so nothing is found or ordered by them.
          const { titles } = await api.searchTitles({ tokens: [], kind: kind(check) });
          const named = await api.getTitles(titles.map((t) => t.id));
          for (const t of [...titles, ...named]) check.equal(t.subtitles, null, `${t.id} has no subtitles`);
          for (const stream of need(check, shared.streams, 'the streams')) {
            check.equal(stream.alignment.state, 'unknown', `${stream.id} is aligned with nothing`);
          }
          const subtitled = await api.searchTitles({ tokens: [{ type: 'hasSubtitles' }], kind: kind(check) });
          check.equal(subtitled.total, 0, 'no title with subtitles');
          const order = async (sort: 'dialogue' | 'newest') =>
            (await api.searchTitles({ tokens: [], kind: kind(check), sort })).titles.map((t) => t.id);
          check.equal(await order('dialogue'), await order('newest'), 'most dialogue is the newest first');
          return;
        }
        check.ok(Array.isArray((await api.searchSubtitles({ text: '雨' })).hits), 'line search');
        check.ok((await api.getSubtitleLibrary()).state, 'the library');
        check.ok((await api.syncSubtitleLibrary()).state, 'a sync');

        const said = (text: string) => SRT.replace('好久不见。', text);
        const add = (language: string, content: string) =>
          api.importSubtitles({ target, filename: `${language}.srt`, content, language });
        const listed = async () => {
          const { imported } = await api.getSubtitleLibrary();
          return imported.find((entry) => entry.target.titleId === target.titleId)?.languages ?? [];
        };

        // One file per language.
        const first = await add('ja', said('灯台がしゃべる'));
        check.equal(first.cueCount, 1);
        check.equal(first.replaced, null, 'nothing was there before');
        check.equal((await add('zh', said('灯塔会说话'))).replaced, null, 'another language replaces nothing');
        check.equal(await listed(), ['zh', 'ja']);
        check.equal(
          (await api.getTitles([target.titleId]))[0]?.subtitles?.languages,
          ['zh', 'ja'],
          'the title has both',
        );

        // Lines are found as Find asks for them, with its own limits.
        const find = async (word: string, scope: LineRequest['scope'] = []) =>
          (await searchLines(api, { keywords: [word], scope, kind: kind(check) }))?.groups.map((g) => g.title.id);
        check.equal(await find('灯塔'), [target.titleId], 'a line is found');
        check.equal(
          await find('しゃべる', [{ type: 'subtitleLanguage', value: 'ja' }]),
          [target.titleId],
          'in a scope',
        );
        await rejectsWith(check, api.searchSubtitles({ text: '灯塔', limit: MAX_LINE_HITS + 1 }), 'invalid');

        // What a removal or another file takes away can be put back as it was.
        const whole = await api.getSubtitlePackage(target);
        const one = await api.removeImportedSubtitles(target, 'zh');
        check.equal(await listed(), ['ja'], 'only that language goes');
        await api.restoreImportedSubtitles(target, one);
        check.equal(await api.getSubtitlePackage(target), whole, 'the language put back');
        const { replaced } = await add('zh', said('灯塔睡着了'));
        check.ok(replaced, 'the same language is replaced');
        await api.restoreImportedSubtitles(target, [replaced]);
        check.equal(await api.getSubtitlePackage(target), whole, 'the replaced file put back');
        const all = await api.removeImportedSubtitles(target);
        check.equal(await listed(), [], 'every language goes');
        await add('zh', said('灯塔睡着了'));
        await api.restoreImportedSubtitles(target, all);
        check.equal(await listed(), ['zh', 'ja']);
        check.equal(await find('灯塔睡着了'), [target.titleId], 'a file imported since then stays');
        await api.removeImportedSubtitles(target);
        check.equal(await api.removeImportedSubtitles(target), [], 'nothing is left to remove');

        const cue = `\n${said('灯塔会说话')}`;
        const large = cue.repeat(Math.ceil(MAX_FILE_BYTES / new Blob([cue]).size));
        await rejectsWith(check, add('zh', large), 'invalid');
      },
    },
    {
      id: 'C18',
      name: 'phone access as the capability says',
      async run({ api }, check: Check) {
        if (capabilities(check).phoneAccess) {
          check.equal(typeof (await api.getPhoneAccess()).enabled, 'boolean');
          return;
        }
        check.equal(await api.getPhoneAccess(), {
          canManage: false,
          enabled: false,
          address: null,
          pairingUrl: null,
          devices: [],
        });
        await rejectsWith(check, api.setPhoneAccessEnabled(true), 'unavailable');
        await rejectsWith(check, api.approveDevice('no-such-device'), 'unavailable');
        await rejectsWith(check, api.declineDevice('no-such-device'), 'unavailable');
        await rejectsWith(check, api.removeDevice('no-such-device'), 'unavailable');
      },
    },
    {
      id: 'C19',
      name: 'the verification window as the capability says',
      async run({ api }, check: Check) {
        const video = need(check, shared.video, 'the video source');
        if (!capabilities(check).verificationWindow) {
          await rejectsWith(check, api.verifySource(video), 'unavailable');
          return;
        }
        check.equal((await api.verifySource(video)).id, video);
      },
    },
    {
      id: 'C20',
      name: 'a site that asks for its check: needs-verification, then fine again',
      async run({ api, verification }, check: Check) {
        const title = need(check, shared.title, 'the playable title');
        const video = need(check, shared.video, 'the video source');
        await verification.require();
        try {
          const before = shared.announced.sources;
          check.equal((await api.checkSource(video)).health, 'needs-verification');
          await announcedAfter(check, 'sources', before);
          await rejectsWith(check, api.getStreams({ titleId: title.id }), 'needs-verification');
          await rejectsWith(
            check,
            api.searchTitles({ tokens: [{ type: 'keyword', value: NOTHING }], kind: kind(check) }),
            'needs-verification',
          );
        } finally {
          await verification.clear();
        }
        check.equal((await api.checkSource(video)).health, 'ok');
        check.ok((await api.getStreams({ titleId: title.id })).length > 0, 'it plays again');
      },
    },
    {
      id: 'C21',
      name: 'removing every source that plays: gone, nothing to play, the title still named',
      async run({ api }, check: Check) {
        const title = need(check, shared.title, 'the playable title');
        const playing = (await api.getSources()).filter((s) => s.provides.includes('streams'));
        check.ok(playing.length > 0, 'sources that play');
        const before = shared.announced.sources;
        for (const source of playing) await api.removeSource(source.id);
        const left = new Set((await api.getSources()).map((s) => s.id));
        check.ok(!playing.some((s) => left.has(s.id)), 'they are gone');
        check.equal(await api.getStreams({ titleId: title.id }), []);
        check.equal(
          (await api.getTitles([title.id])).map((t) => t.id),
          [title.id],
        );
        await announcedAfter(check, 'sources', before);
      },
    },
    {
      id: 'C22',
      name: 'the app lock: set, lock, wrong and right passcodes, change refused',
      async run({ api }, check: Check) {
        check.equal((await api.getAppLock()).enabled, false);
        await rejectsWith(check, api.setAppLock('12'), 'invalid');
        const set = await api.setAppLock('2580');
        check.equal([set.enabled, set.locked, set.length], [true, false, 4]);
        const before = shared.announced['app-lock'];
        check.equal((await api.lockApp()).locked, true);
        await announcedAfter(check, 'app-lock', before);
        check.equal((await api.unlockApp('0000')).locked, true);
        check.equal((await api.unlockApp('2580')).locked, false);
        check.equal(await api.verifyAppLock('2580'), true);
        await rejectsWith(check, api.setAppLock('1357', '0000'), 'invalid');
      },
    },
    {
      id: 'C23',
      name: 'wrong passcodes: five are answered, the sixth waits',
      async run({ api }, check: Check) {
        try {
          check.equal(await api.verifyAppLock('2580'), true);
          for (let i = 0; i < 5; i++) check.equal(await api.verifyAppLock('0000'), false, `wrong passcode ${i + 1}`);
          const throttled = await rejectsWith(check, api.verifyAppLock('0000'), 'throttled');
          check.ok((throttled.retryAfterMs ?? 0) > 0, `retryAfterMs ${throttled.retryAfterMs}`);
          check.ok((await api.getAppLock()).retryAfterMs > 0, 'the status says how long');
        } finally {
          // The last case: stop listening, which closes an event stream.
          for (const stop of shared.stopWatching.splice(0)) stop();
        }
      },
    },
  ];
  return cases;
}

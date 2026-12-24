import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_LOCALE, setLocale } from '../../i18n';
import { ApiError } from '../api';
import { fixtureSummary } from '../fixtures/catalog';
import { sameName, setNames } from '../names';
import type { NameGroup, Source, Stream, TitleSummary, UserSignals } from '../types';
import type { EventStreamFactory, EventStreamHandlers } from './events';
import { HttpApi, type HttpApiOptions } from './HttpApi';
import type { FetchLike } from './transport';
import type { FeaturesResponse, HomeResponse, TitleFeaturesWire } from './wire';

/*
 * HttpApi against a fake backend: each test answers the routes it needs and
 * looks at the requests HttpApi made.
 */

const BASE = 'http://127.0.0.1:41234';
const NOW = Date.UTC(2026, 11, 14, 12);

interface Seen {
  readonly method: string;
  /** Path below the origin, query included. */
  readonly url: string;
  readonly path: string;
  readonly query: URLSearchParams;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: unknown;
  readonly signal: AbortSignal | undefined;
}
type Handler = (request: Seen) => Response | Promise<Response>;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const envelope = (status: number, code: string, more: Record<string, unknown> = {}) =>
  json({ error: { code, messageKey: code, retryable: false, requestId: 'r-1', ...more } }, status);

/** A backend that answers `routes` (keyed `METHOD /path` below /api/v1/jfox) and records every request. */
function backend(routes: Record<string, Handler>) {
  const seen: Seen[] = [];
  const fetch = vi.fn<FetchLike>(async (input, init) => {
    const url = new URL(input);
    expect(url.origin).toBe(BASE);
    const request: Seen = {
      method: init.method ?? 'GET',
      url: url.pathname + url.search,
      path: url.pathname.replace('/api/v1/jfox', ''),
      query: url.searchParams,
      headers: { ...(init.headers as Record<string, string>) },
      body: typeof init.body === 'string' ? JSON.parse(init.body) : init.body,
      signal: init.signal ?? undefined,
    };
    seen.push(request);
    const handler = routes[`${request.method} ${request.path}`];
    return handler ? handler(request) : envelope(404, 'NOT_FOUND', { causeCategory: 'not_found' });
  });
  return { fetch, seen };
}

function fakeEvents() {
  const streams: Array<{ url: string; handlers: EventStreamHandlers; closed: boolean }> = [];
  const factory: EventStreamFactory = (url, handlers) => {
    const stream = { url, handlers, closed: false };
    streams.push(stream);
    return { close: () => void (stream.closed = true) };
  };
  return { factory, streams };
}

function make(routes: Record<string, Handler>, options: Partial<HttpApiOptions> = {}) {
  const server = backend(routes);
  const events = fakeEvents();
  const api = new HttpApi({ fetch: server.fetch, events: events.factory, base: BASE, now: () => NOW, ...options });
  return { api, seen: server.seen, fetch: server.fetch, events };
}

const summary = (id: string, more: Partial<TitleSummary> = {}): TitleSummary => ({
  ...fixtureSummary('JFX-240'),
  id,
  code: id,
  ...more,
});
const features = (id: string, more: Partial<TitleFeaturesWire> = {}): TitleFeaturesWire => ({
  id,
  cast: [],
  series: null,
  studio: null,
  director: null,
  genres: [],
  releaseDate: null,
  hasSubtitles: false,
  ...more,
});
const source = (id: string, more: Partial<Source> = {}): Source => ({
  id,
  name: id,
  role: 'video',
  enabled: true,
  health: 'ok',
  checkedAt: null,
  provides: ['streams'],
  address: 'https://repo.jfox-mock.test/index.json',
  version: '0.0.1',
  problem: null,
  ...more,
});
const lock = { enabled: true, locked: false, length: 4, biometrics: false, retryAfterMs: 0 };
const catalog = {
  kinds: ['live-action'],
  client: 'computer',
  capabilities: {
    browserSources: false,
    verificationWindow: false,
    subtitles: false,
    subtitleSync: false,
    phoneAccess: false,
  },
};
const nobody: UserSignals = { favourites: [], follows: [], watched: [], inProgress: [] };

/** R5 answering every id it is asked for that `known` holds, in the order asked. */
const summaries =
  (known: ReadonlyMap<string, TitleSummary>): Handler =>
  ({ body }) =>
    json({ titles: (body as { ids: string[] }).ids.flatMap((id) => known.get(id) ?? []) });

afterEach(() => {
  vi.useRealTimers();
  setNames([]);
});

describe('requests', () => {
  it('asks the routes of the spec, with ids encoded and JSON bodies', async () => {
    const { api, seen } = make({
      'GET /catalog': () => json(catalog),
      'GET /sources': () => json({ sources: [source('jfoxmock')] }),
      'POST /sources/a%2Fb%20c/enabled': () => json({ source: source('a/b c', { enabled: false }) }),
      'POST /sources/jfoxmock/check': () => json({ source: source('jfoxmock') }),
      'POST /repositories/inspect': () => json({ status: 'problem', problem: 'unreachable', requires: null }),
      'POST /repositories/install': () => json({ sources: [source('jfoxmock')] }),
      'POST /titles/search': () => json({ titles: [summary('MOCK-101')], total: 7 }),
      'GET /titles/MOCK-101/streams': () => json({ streams: [] }),
      'GET /lock': () => json(lock),
      'POST /lock/verify': () => json({ ok: true }),
      'POST /lock/passcode': () => json(lock),
      'POST /lock/unlock': () => json(lock),
      'POST /lock/lock': () => json({ ...lock, locked: true }),
    });
    expect(await api.getCatalog()).toEqual(catalog);
    expect(await api.getSources()).toEqual([source('jfoxmock')]);
    expect((await api.setSourceEnabled('a/b c', false)).enabled).toBe(false);
    expect((await api.checkSource('jfoxmock')).id).toBe('jfoxmock');
    expect(await api.inspectRepository('https://x.example/i.json')).toMatchObject({ problem: 'unreachable' });
    expect(await api.installPlugins('https://x.example/i.json', ['jfoxmock', 'jfoxmock-meta'])).toHaveLength(1);
    const query = { tokens: [{ type: 'code', value: 'mock101' }], sort: 'newest', limit: 5 } as const;
    expect(await api.searchTitles(query)).toEqual({ titles: [summary('MOCK-101')], total: 7 });
    expect(await api.getStreams({ titleId: 'MOCK-101', episodeId: 'ep 1' })).toEqual([]);
    expect(await api.getAppLock()).toEqual(lock);
    expect(await api.verifyAppLock('2580')).toBe(true);
    await api.setAppLock('1357', '2580');
    await api.setAppLock(null);
    await api.unlockApp('1357');
    expect((await api.lockApp()).locked).toBe(true);
    expect(seen.map((r) => [r.method, r.url, r.body])).toEqual([
      ['GET', '/api/v1/jfox/catalog', undefined],
      ['GET', '/api/v1/jfox/sources', undefined],
      ['POST', '/api/v1/jfox/sources/a%2Fb%20c/enabled', { enabled: false }],
      ['POST', '/api/v1/jfox/sources/jfoxmock/check', {}],
      ['POST', '/api/v1/jfox/repositories/inspect', { address: 'https://x.example/i.json' }],
      [
        'POST',
        '/api/v1/jfox/repositories/install',
        { address: 'https://x.example/i.json', ids: ['jfoxmock', 'jfoxmock-meta'] },
      ],
      ['POST', '/api/v1/jfox/titles/search', query],
      ['GET', '/api/v1/jfox/titles/MOCK-101/streams?episode=ep+1', undefined],
      ['GET', '/api/v1/jfox/lock', undefined],
      ['POST', '/api/v1/jfox/lock/verify', { passcode: '2580' }],
      ['POST', '/api/v1/jfox/lock/passcode', { passcode: '1357', current: '2580' }],
      ['POST', '/api/v1/jfox/lock/passcode', { passcode: null }],
      ['POST', '/api/v1/jfox/lock/unlock', { passcode: '1357' }],
      ['POST', '/api/v1/jfox/lock/lock', {}],
    ]);
    // A body is JSON; a GET has none and says it wants JSON.
    for (const request of seen) {
      expect(request.headers.accept).toBe('application/json');
      expect(request.headers['content-type']).toBe(request.method === 'GET' ? undefined : 'application/json');
    }
  });

  it('removes a source with a DELETE that carries no body and no content-type', async () => {
    const { api, seen } = make({ 'DELETE /sources/jfox%23mock': () => new Response(null, { status: 204 }) });
    expect(await api.removeSource('jfox#mock')).toBeUndefined();
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ method: 'DELETE', url: '/api/v1/jfox/sources/jfox%23mock', body: undefined });
    expect(seen[0]!.headers['content-type']).toBeUndefined();
  });

  it('sends x-csrf-token on every request that is not GET, only when the hook returns a token', async () => {
    const routes = {
      'GET /lock': () => json(lock),
      'POST /lock/lock': () => json(lock),
      'DELETE /sources/s': () => new Response(null, { status: 204 }),
    };
    const run = async (token: string | null) => {
      const { api, seen } = make(routes, { csrfToken: () => token });
      await api.getAppLock();
      await api.lockApp();
      await api.removeSource('s');
      return seen.map((r) => r.headers['x-csrf-token']);
    };
    expect(await run('tok-1')).toEqual([undefined, 'tok-1', 'tok-1']);
    expect(await run(null)).toEqual([undefined, undefined, undefined]);
    expect(await run('')).toEqual([undefined, undefined, undefined]);
    // Without the option, nothing is sent.
    const { api, seen } = make(routes);
    await api.lockApp();
    expect(seen[0]!.headers['x-csrf-token']).toBeUndefined();
  });

  it('answers getTitles([]) itself, and asks for more than 2000 ids in ordered chunks', async () => {
    const all = Array.from({ length: 4500 }, (_, i) => `T-${i}`);
    const known = new Map(all.filter((_, i) => i % 1000 !== 7).map((id) => [id, summary(id)]));
    const { api, seen } = make({ 'POST /titles/summaries': summaries(known) });
    expect(await api.getTitles([])).toEqual([]);
    expect(seen).toEqual([]);
    const titles = await api.getTitles(all);
    expect(seen.map((r) => (r.body as { ids: string[] }).ids)).toEqual([
      all.slice(0, 2000),
      all.slice(2000, 4000),
      all.slice(4000),
    ]);
    expect(titles.map((t) => t.id)).toEqual(all.filter((id) => known.has(id)));
  });

  it('keeps to what the routes take: what goes over a limit is never sent, so the whole call is not refused', async () => {
    const asked: Array<{ ids?: string[]; tokens?: Array<{ value?: string }>; limit?: number }> = [];
    const { api, seen } = make({
      'POST /titles/summaries': (request) => {
        asked.push(request.body as { ids: string[] });
        return summaries(new Map([['MOCK-101', summary('MOCK-101')]]))(request);
      },
      'POST /titles/search': (request) => {
        asked.push(request.body as { tokens: Array<{ value?: string }>; limit?: number });
        return json({ titles: [], total: 0 });
      },
    });
    // Ids of 1 to 512 characters: any other is unknown by definition, and left out.
    const long = 'x'.repeat(513);
    expect((await api.getTitles(['MOCK-101', '', long])).map((t) => t.id)).toEqual(['MOCK-101']);
    expect(asked.shift()?.ids).toEqual(['MOCK-101']);
    expect(await api.getTitles(['', long])).toEqual([]);
    expect(await api.getTitle(long)).toBeNull();
    expect(await api.getTitle('')).toBeNull();
    await expect(api.getStreams({ titleId: long })).rejects.toMatchObject({ code: 'not-found' });
    expect(seen).toHaveLength(1);

    // Values of at most 256 characters (a pair of surrogates is never cut in two), 32 tokens, 2000 results.
    const pasted = `${'あ'.repeat(255)}😀${'い'.repeat(44)}`;
    const many = Array.from({ length: 40 }, (_, i) => ({ type: 'keyword', value: `w${i}` }) as const);
    const shown = Array.from({ length: 2016 }, (_, i) => `MOCK-${i}`);
    await api.searchTitles({
      tokens: [{ type: 'keyword', value: pasted }, ...many],
      limit: 2016,
      offset: 48,
      shown: [long, ...shown],
    });
    const sent = asked.shift()!;
    expect(sent.tokens).toHaveLength(32);
    expect(sent.tokens?.[0]?.value).toBe('あ'.repeat(255));
    expect(sent.tokens?.[1]?.value).toBe('w0');
    expect(sent.limit).toBe(2000);
    expect(sent).toMatchObject({ offset: 48, shown: shown.slice(0, 2000) });
    await api.searchTitles({ tokens: [{ type: 'code', value: 'MOCK-101', variant: 'x'.repeat(300) }] });
    expect(asked.shift()?.tokens).toEqual([{ type: 'code', value: 'MOCK-101', variant: 'x'.repeat(256) }]);
    // Within the limits a query goes as it is.
    const query = {
      tokens: [{ type: 'person', value: '試験 花子', negated: true }],
      limit: 48,
      sort: 'newest',
      shown: ['MOCK-101'],
    } as const;
    await api.searchTitles(query);
    expect(asked.shift()).toEqual(query);
  });

  it('hands the play addresses on untouched', async () => {
    const stream: Stream = {
      id: 'jfoxmock~bTEwMQ~Xw~WyI3MjBQIiw3MjBd',
      sourceId: 'jfoxmock',
      sourceName: 'JFox Mock',
      quality: '720p',
      alignment: { state: 'unknown', offsetMs: 0, confidence: null },
      durationMs: 600_000,
      playback: {
        url: '/api/v1/jfox/play/jfoxmock~bTEwMQ~Xw~WyI3MjBQIiw3MjBd',
        mimeType: 'application/vnd.apple.mpegurl',
      },
    };
    const { api } = make({ 'GET /titles/MOCK-101/streams': () => json({ streams: [stream] }) });
    expect(await api.getStreams({ titleId: 'MOCK-101' })).toEqual([stream]);
  });
});

describe('errors', () => {
  it('rejects with the ApiError of the answer', async () => {
    const { api } = make({
      'POST /sources/nope/enabled': () => envelope(404, 'NOT_FOUND', { causeCategory: 'request' }),
      'POST /sources/jfoxmock/verify': () =>
        envelope(422, 'UNSUPPORTED', { details: { reason: 'verification-window' } }),
      'GET /titles/MOCK-102/streams': () => envelope(409, 'VERIFICATION_REQUIRED'),
      'POST /repositories/install': () => envelope(409, 'CONFLICT'),
      'POST /lock/verify': () => envelope(429, 'THROTTLED', { details: { retryAfterMs: 29_500 } }),
      'GET /sources': () => envelope(423, 'LOCKED', { causeCategory: 'locked' }),
      'GET /lock': () => envelope(500, 'INTERNAL_ERROR'),
    });
    await expect(api.setSourceEnabled('nope', true)).rejects.toMatchObject({
      code: 'not-found',
      message: 'NOT_FOUND r-1',
    });
    await expect(api.verifySource('jfoxmock')).rejects.toMatchObject({ code: 'unavailable' });
    await expect(api.getStreams({ titleId: 'MOCK-102' })).rejects.toMatchObject({ code: 'needs-verification' });
    await expect(api.installPlugins('https://x.example/i.json', ['a'])).rejects.toMatchObject({ code: 'invalid' });
    await expect(api.verifyAppLock('0000')).rejects.toMatchObject({ code: 'throttled', retryAfterMs: 29_500 });
    await expect(api.getSources()).rejects.toMatchObject({ code: 'unavailable', message: 'LOCKED r-1' });
    await expect(api.getAppLock()).rejects.toMatchObject({ code: 'unavailable', message: 'INTERNAL_ERROR r-1' });
    // A route the backend does not have (the shell's own NOT_FOUND).
    await expect(api.getTitles(['x'])).rejects.toMatchObject({ code: 'unavailable' });
  });

  it('rejects unavailable when the request fails, or the answer is not the route’s JSON', async () => {
    const failing = make({}, { fetch: () => Promise.reject(new TypeError('fetch failed')) });
    await expect(failing.api.getSources()).rejects.toMatchObject({ code: 'unavailable', message: 'NETWORK -' });
    const answers: Array<() => Response> = [
      () => new Response('<html>not json</html>', { status: 200 }),
      () => new Response('', { status: 200 }),
      () => json({ items: [] }),
      () => json([]),
      () => json({ sources: 'none' }),
      () => new Response('Bad Gateway', { status: 502 }),
    ];
    for (const answer of answers) {
      const { api } = make({ 'GET /sources': answer });
      const error = await api.getSources().then(
        () => null,
        (e: unknown) => e,
      );
      expect(error).toBeInstanceOf(ApiError);
      expect((error as ApiError).code).toBe('unavailable');
    }
    const { api } = make({
      'GET /catalog': () => json({ ...catalog, capabilities: { subtitles: false } }),
      'GET /lock': () => json({ ...lock, locked: 'no' }),
      'POST /repositories/inspect': () => json({ status: 'ok', repository: {} }),
      'POST /titles/search': () => json({ titles: [], total: -1 }),
      'GET /titles/X': () => json({}),
    });
    for (const call of [
      () => api.getCatalog(),
      () => api.getAppLock(),
      () => api.inspectRepository('https://x.example/i.json'),
      () => api.searchTitles({ tokens: [] }),
      () => api.getTitle('X'),
    ]) {
      await expect(call()).rejects.toMatchObject({ code: 'unavailable', message: 'BAD_RESPONSE -' });
    }
  });

  /** A fetch that answers only when aborted, as a backend that does not answer would. */
  const silent: FetchLike = (_input, init) =>
    new Promise((_resolve, reject) => {
      init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
    });

  it('gives up after 30 s by default, 60 s on a title, a search and streams, 120 s on a repository', async () => {
    vi.useFakeTimers();
    const { api } = make({}, { fetch: silent });
    const cases: Array<[number, () => Promise<unknown>]> = [
      [30_000, () => api.getSources()],
      [30_000, () => api.lockApp()],
      [60_000, () => api.getTitle('MOCK-101')],
      [60_000, () => api.searchTitles({ tokens: [] })],
      [60_000, () => api.getStreams({ titleId: 'MOCK-101' })],
      [120_000, () => api.inspectRepository('https://x.example/i.json')],
      [120_000, () => api.installPlugins('https://x.example/i.json', ['a'])],
    ];
    for (const [ms, call] of cases) {
      let outcome: unknown = 'pending';
      call().then(
        () => (outcome = 'resolved'),
        (error: unknown) => (outcome = error),
      );
      await vi.advanceTimersByTimeAsync(ms - 1);
      expect(outcome).toBe('pending');
      await vi.advanceTimersByTimeAsync(1);
      expect(outcome).toMatchObject({ code: 'unavailable', message: 'TIMEOUT -' });
    }
  });

  it('counts the time to read the body as part of the request', async () => {
    vi.useFakeTimers();
    const slowBody: FetchLike = async (_input, init) =>
      new Response(
        new ReadableStream({
          start(controller) {
            init.signal?.addEventListener('abort', () => controller.error(new DOMException('aborted', 'AbortError')));
          },
        }),
        { status: 200 },
      );
    const { api } = make({}, { fetch: slowBody });
    const answer = api.getSources().catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await answer).toMatchObject({ code: 'unavailable', message: 'TIMEOUT -' });
  });
});

describe('phone access (R37-R41) and what the user keeps (R42, R43)', () => {
  const access = {
    canManage: true,
    enabled: true,
    address: 'http://192.168.1.20:8321/K7PQ4M',
    pairingUrl: 'http://192.168.1.20:8321/K7PQ4M',
    devices: [{ id: 'd 1', name: 'iPhone', kind: 'phone', state: 'pending', lastSeenAt: null }],
  };

  it('asks for the state of phone access and answers with what each change leaves', async () => {
    const { api, seen } = make({
      'GET /phone-access': () => json(access),
      'POST /phone-access/enabled': ({ body }) => json({ ...access, ...(body as object) }),
      'POST /phone-access/devices/d%201/approve': () => json(access),
      'POST /phone-access/devices/d%201/decline': () => json({ ...access, devices: [] }),
      'POST /phone-access/devices/d%201/remove': () => json({ ...access, devices: [] }),
    });
    expect(await api.getPhoneAccess()).toEqual(access);
    expect((await api.setPhoneAccessEnabled(false)).enabled).toBe(false);
    expect((await api.approveDevice('d 1')).devices).toHaveLength(1);
    expect((await api.declineDevice('d 1')).devices).toEqual([]);
    expect((await api.removeDevice('d 1')).devices).toEqual([]);
    expect(seen).toHaveLength(5);
  });

  it('reads the kept document, only when it is newer, and says whether a change was written', async () => {
    const state = { version: 1, favourites: [] };
    const { api, seen } = make({
      'GET /user-state': ({ query }) => json(query.get('since') === '7' ? { revision: 7 } : { revision: 7, state }),
      'POST /user-state': ({ body }) =>
        json(
          (body as { base: number }).base === 7 ? { revision: 8, saved: true } : { revision: 7, state, saved: false },
        ),
    });
    expect(await api.getUserState!()).toEqual({ revision: 7, state });
    expect(await api.getUserState!(7)).toEqual({ revision: 7 });
    expect(await api.saveUserState!(7, state)).toEqual({ revision: 8, saved: true });
    expect(await api.saveUserState!(3, state)).toEqual({ revision: 7, state, saved: false });
    expect(seen.at(-1)!.body).toEqual({ base: 3, state });
  });

  it('refuses answers that are not ones', async () => {
    const { api } = make({
      'GET /phone-access': () => json({ ...access, devices: null }),
      'GET /user-state': () => json({ revision: -1, state: {} }),
      'POST /user-state': () => json({ revision: 1, state: [], saved: false }),
    });
    await expect(api.getPhoneAccess()).rejects.toMatchObject({ code: 'unavailable' });
    await expect(api.getUserState!()).rejects.toMatchObject({ code: 'unavailable' });
    await expect(api.saveUserState!(0, {})).rejects.toMatchObject({ code: 'unavailable' });
  });
});

describe('local subtitle library routes (M9)', () => {
  it('calls every /subtitles/* endpoint and maps its response', async () => {
    const status = {
      state: 'idle',
      progress: null,
      titleCount: 1,
      sizeBytes: 120,
      lastSyncedAt: '2026-12-18T00:00:00.000Z',
      indexRevision: 1,
      failure: null,
      lastSync: { added: 1, updated: 0 },
      recent: [],
      imported: [],
    };
    const pack = {
      schema: 1,
      id: 'local:MOCK-101',
      unit: { titleId: 'MOCK-101', episodeId: null },
      revision: 0,
      kind: 'live-action',
      durationMs: 5000,
      languages: ['zh'],
      cues: [{ start: 1000, end: 3000, text: { zh: '下雨了' } }],
      band: [[1000, 3000]],
    };
    const track = {
      language: 'zh',
      filename: 'a.srt',
      importedAt: '2026-12-18T00:00:00.000Z',
      replacedAt: null,
      cues: [[1000, 3000, '下雨了']],
    } as const;
    const other = { ...track, language: 'ja' };
    const { api, fetch } = make({
      'GET /subtitles/library': () => json(status),
      'POST /subtitles/sync': () => json(status),
      'POST /subtitles/import': () => json({ cueCount: 1, diagnostics: [], replaced: track }),
      'POST /subtitles/remove': () => json({ ok: true, removed: [track, other] }),
      'POST /subtitles/restore': () => json({ ok: true }),
      'GET /subtitles/package': () => json({ package: pack }),
      'POST /subtitles/search': () => json({ hits: [], total: 0 }),
    });
    const target = { titleId: 'MOCK-101' };
    expect(await api.getSubtitleLibrary()).toEqual(status);
    expect(await api.syncSubtitleLibrary()).toEqual(status);
    expect(await api.importSubtitles({ target, filename: 'a.srt', content: '1', language: 'zh' })).toEqual({
      cueCount: 1,
      diagnostics: [],
      replaced: track,
    });
    expect(await api.removeImportedSubtitles(target, 'zh')).toEqual([track, other]);
    expect(await api.getSubtitlePackage(target)).toEqual(pack);
    expect(await api.searchSubtitles({ text: '雨' })).toEqual({ hits: [], total: 0 });
    expect(fetch).toHaveBeenCalledTimes(6);
    // One language a request: the backend takes no more in one than a file of the largest size.
    await api.restoreImportedSubtitles(target, [track, other]);
    const sent = fetch.mock.calls.slice(6).map(([, init]) => JSON.parse(String(init?.body)) as unknown);
    expect(sent).toEqual([
      { target, track },
      { target, track: other },
    ]);
  });
});

describe('home feed (spec §3.8)', () => {
  const POOL = [
    features('A-1', { cast: ['甲'], series: '夜话', director: '导演一', genres: ['剧情'], releaseDate: '2026-01-10' }),
    features('A-2', { cast: ['甲'], series: '夜话', director: '导演一', genres: ['剧情'], releaseDate: '2026-02-10' }),
    features('A-3', { cast: ['甲', '乙'], series: '夜话', genres: ['剧情'], releaseDate: '2026-03-10' }),
    features('B-1', { cast: ['丙'], studio: '片商二', genres: ['喜剧'], releaseDate: '2026-12-01' }),
    features('B-2', { cast: ['丙'], studio: '片商二', genres: ['喜剧'], releaseDate: '2026-06-01' }),
  ];
  const KNOWN = new Map(POOL.map((t) => [t.id, summary(t.id, { cast: [...t.cast], series: t.series })]));

  function homeBackend(
    featureAnswers: FeaturesResponse[],
    home: HomeResponse = { latest: [summary('B-1'), summary('A-3')], chart: [] },
  ) {
    const answers = [...featureAnswers];
    return make({
      'GET /catalog/features': () => json(answers.shift()),
      'GET /home': () => json(home),
      'POST /titles/summaries': summaries(KNOWN),
    });
  }

  it('recommends over the pool, lists follow releases of the last 90 days, and leaves hidden titles out of latest', async () => {
    const { api, seen } = homeBackend([{ revision: 3, kind: 'live-action', mode: 'full', titles: POOL }]);
    const signals: UserSignals = {
      ...nobody,
      favourites: ['A-1'],
      follows: [
        { kind: 'person', name: '丙' },
        { kind: 'studio', name: '片商二', contentKind: 'animation' },
      ],
      hidden: ['A-3'],
    };
    const feed = await api.getHomeFeed({ kind: 'live-action', signals });
    // Never the favourite or a hidden title; a followed person's titles and the favourite's series.
    expect(feed.recommendations.map((r) => [r.title.id, r.reason.kind]).sort()).toEqual([
      ['A-2', 'sameSeriesAsFavourite'],
      ['B-1', 'followedPerson'],
      ['B-2', 'followedPerson'],
    ]);
    expect(feed.recommendations.find((r) => r.title.id === 'A-2')?.reason).toMatchObject({
      ref: { id: 'A-1' },
      series: '夜话',
    });
    expect(feed.fromFollows.map((f) => [f.title.id, f.follow.name])).toEqual([['B-1', '丙']]);
    expect(feed.latest.map((t) => t.id)).toEqual(['B-1']);
    expect(feed.chart).toEqual([]);
    expect(seen.map((r) => `${r.method} ${r.url}`)).toEqual([
      'GET /api/v1/jfox/catalog/features?kind=live-action',
      'GET /api/v1/jfox/home?kind=live-action',
      'GET /api/v1/jfox/catalog/names',
      'POST /api/v1/jfox/titles/summaries',
    ]);
    // One request for every summary: the recommendations, the titles their reasons name, the follow releases.
    expect(new Set((seen[3]!.body as { ids: string[] }).ids)).toEqual(new Set(['A-2', 'A-1', 'B-1', 'B-2']));
  });

  it('asks for the changes since the revision it holds, and merges them', async () => {
    const { api, seen } = homeBackend([
      { revision: 3, kind: 'live-action', mode: 'full', titles: POOL },
      { revision: 3, kind: 'live-action', mode: 'unchanged' },
      { revision: 5, kind: 'live-action', mode: 'changes', upserted: [], removed: ['A-2'] },
    ]);
    const signals = { ...nobody, favourites: ['A-1'] };
    const ids = async () =>
      (await api.getHomeFeed({ kind: 'live-action', signals })).recommendations.map((r) => r.title.id);
    expect(await ids()).toEqual(['A-2', 'A-3']);
    expect(await ids()).toEqual(['A-2', 'A-3']);
    expect(await ids()).toEqual(['A-3']);
    expect(seen.filter((r) => r.path === '/catalog/features').map((r) => r.query.get('since'))).toEqual([
      null,
      '3',
      '3',
    ]);
  });

  it('shows no recommendation that rests on the chart alone, and makes no summary request when there is nothing to name', async () => {
    const { api, seen } = homeBackend([{ revision: 1, kind: 'live-action', mode: 'full', titles: POOL }], {
      latest: [],
      chart: [{ rank: 1, title: summary('B-2') }],
    });
    const feed = await api.getHomeFeed({ kind: 'live-action', signals: nobody });
    expect(feed).toEqual({
      recommendations: [],
      fromFollows: [],
      chart: [{ rank: 1, title: summary('B-2') }],
      latest: [],
    });
    expect(seen.some((r) => r.path === '/titles/summaries')).toBe(false);
  });

  it('asks once for a pool two callers need at the same time', async () => {
    const { api, seen } = homeBackend([{ revision: 1, kind: 'live-action', mode: 'full', titles: POOL }]);
    await Promise.all([
      api.getHomeFeed({ kind: 'live-action', signals: nobody }),
      api.getHomeFeed({ kind: 'live-action', signals: nobody }),
    ]);
    expect(seen.filter((r) => r.path === '/catalog/features')).toHaveLength(1);
  });
});

describe('a title (R6) and its similar titles', () => {
  const POOL = [
    features('MOCK-101', { series: 'テスト', cast: ['花子'] }),
    features('MOCK-102', { series: 'テスト', cast: ['花子'] }),
    features('MOCK-103', { series: 'テスト' }),
  ];
  const detail = {
    ...summary('MOCK-101'),
    studio: null,
    director: null,
    genres: [],
    stills: [{ palette: null, imageUrl: '/api/v1/jfox/stills/MOCK-101/0' }],
    episodes: [],
  };
  const routes = {
    'GET /titles/mock101': () => json({ title: detail }),
    'GET /titles/MOCK-999': () => json({ title: null }),
    'GET /titles/ORPHAN': () => json({ title: { ...detail, id: 'ORPHAN', code: null } }),
    'GET /catalog/features': () => json({ revision: 2, kind: 'live-action', mode: 'full', titles: POOL }),
    'POST /titles/summaries': summaries(new Map(POOL.map((t) => [t.id, summary(t.id)]))),
  };

  it('answers the title under its canonical id with the titles most like it, never a hidden one', async () => {
    const { api } = make(routes);
    const title = await api.getTitle('mock101');
    expect(title?.id).toBe('MOCK-101');
    expect(title?.stills).toEqual(detail.stills);
    expect(title?.similar.map((s) => s.title.id)).toEqual(['MOCK-102', 'MOCK-103']);
    expect(title?.similar[0]!.reason).toEqual({ kind: 'sameSeries', series: 'テスト' });
    const hiding = await api.getTitle('mock101', { hidden: ['MOCK-102'] });
    expect(hiding?.similar.map((s) => s.title.id)).toEqual(['MOCK-103']);
  });

  it('answers null for an unknown title, and no similar titles for one outside the pool', async () => {
    const { api, seen } = make(routes);
    expect(await api.getTitle('MOCK-999')).toBeNull();
    expect(seen).toHaveLength(1);
    expect((await api.getTitle('ORPHAN'))?.similar).toEqual([]);
  });

  it('merges relatedIds with local rank priority, caps similar at 8, and expands via getMoreSimilar', async () => {
    const richPool = [
      features('MOCK-101', { cast: ['花子'], studio: '片商A', genres: ['剧情'] }),
      features('MOCK-102', { cast: ['花子'] }),
      features('MOCK-103', { studio: '片商A' }),
      features('MOCK-104', { studio: '片商A' }),
      features('MOCK-105', { genres: ['剧情'] }),
      features('MOCK-106', {}),
      features('MOCK-107', {}),
      features('MOCK-108', {}),
      features('MOCK-109', { genres: ['剧情'] }),
      features('MOCK-110', {}),
    ];
    const allIds = [...richPool.map((t) => t.id), 'MOCK-111', 'MOCK-112'];
    const { api } = make({
      'GET /titles/MOCK-101': () =>
        json({
          title: {
            ...detail,
            cast: ['花子'],
            studio: '片商A',
            genres: ['剧情'],
            relatedTitles: ['MOCK-106', 'MOCK-107', 'MOCK-108', 'MOCK-109', 'MOCK-110'].map((id) => summary(id)),
          },
        }),
      'GET /catalog/features': () => json({ revision: 3, kind: 'live-action', mode: 'full', titles: richPool }),
      'POST /titles/summaries': summaries(new Map(allIds.map((id) => [id, summary(id)]))),
      'POST /titles/MOCK-101/similar/more': () =>
        json({
          items: [
            { title: summary('MOCK-111'), match: { kind: 'sameCast', name: '花子' } },
            { title: summary('MOCK-112'), match: { kind: 'related' } },
          ],
          nextCursor: 'sim-2',
          hasMore: true,
        }),
    });
    const title = await api.getTitle('MOCK-101');
    expect(title?.hasMoreSimilar).toBe(true);
    // Priority 1: sameCast (MOCK-102); Priority 2: relatedIds MOCK-106..110 (5 items); then the local rest, capped at 8.
    expect(title?.similar.map((s) => [s.title.id, s.reason.kind])).toEqual([
      ['MOCK-102', 'sameCast'],
      ['MOCK-106', 'related'],
      ['MOCK-107', 'related'],
      ['MOCK-108', 'related'],
      ['MOCK-109', 'sameGenres'],
      ['MOCK-110', 'related'],
      ['MOCK-105', 'sameGenres'],
      ['MOCK-103', 'sameStudio'],
    ]);

    const more = await api.getMoreSimilar!({
      id: 'MOCK-101',
      kind: 'live-action',
      exclude: title!.similar.map((s) => s.title.id),
      limit: 6,
    });
    // Local overflow (MOCK-104 sameStudio) + live remote hits.
    expect(more.items.map((i) => [i.title.id, i.reason.kind])).toEqual([
      ['MOCK-104', 'sameStudio'],
      ['MOCK-111', 'sameCast'],
      ['MOCK-112', 'related'],
    ]);
    expect(more.hasMore).toBe(true);
    expect(more.nextCursor).toBe('sim-2');
  });
});

describe('reading a request (R3)', () => {
  it('reads with the names of every kind on offer, and asks for them again only since their revision', async () => {
    const answers: unknown[] = [
      {
        revision: 4,
        unchanged: false,
        people: ['試験 花子'],
        series: [],
        directors: [],
        studios: [],
        genres: [],
        codeLabels: ['MOCK'],
        kinds: ['live-action'],
      },
      { revision: 4, unchanged: true },
      {
        revision: 6,
        unchanged: false,
        people: ['試験 花子', '模擬 太郎'],
        series: [],
        directors: [],
        studios: [],
        genres: [],
        codeLabels: ['MOCK'],
        kinds: ['live-action'],
      },
    ];
    const { api, seen } = make({
      'GET /catalog': () => json(catalog),
      'GET /catalog/vocabulary': () => json(answers.shift()),
    });
    const first = await api.interpretRequest('mock101 模擬 太郎');
    expect(first.text).toBe('mock101 模擬 太郎');
    expect(first.tokens[0]).toEqual({ type: 'code', value: 'MOCK-101' });
    expect(first.tokens.some((t) => t.type === 'person')).toBe(false);
    expect(first.spans).toHaveLength(first.tokens.length);
    expect((await api.interpretRequest('mock101 模擬 太郎')).tokens).toEqual(first.tokens);
    const third = await api.interpretRequest('mock101 模擬 太郎');
    expect(third.tokens).toContainEqual({ type: 'person', value: '模擬 太郎' });
    // The kinds on offer are read once.
    expect(seen.map((r) => r.url)).toEqual([
      '/api/v1/jfox/catalog',
      '/api/v1/jfox/catalog/vocabulary?kind=live-action',
      '/api/v1/jfox/catalog/names',
      '/api/v1/jfox/catalog/vocabulary?kind=live-action&since=4',
      '/api/v1/jfox/catalog/names',
      '/api/v1/jfox/catalog/vocabulary?kind=live-action&since=4',
      '/api/v1/jfox/catalog/names',
    ]);
  });

  it('asks for the kinds on offer again after that failed', async () => {
    let up = false;
    const { api } = make({
      'GET /catalog': () => (up ? json(catalog) : envelope(503, 'UNAVAILABLE')),
      'GET /catalog/vocabulary': () =>
        json({
          revision: 1,
          unchanged: false,
          people: [],
          series: [],
          directors: [],
          studios: [],
          genres: [],
          codeLabels: [],
          kinds: ['live-action'],
        }),
    });
    await expect(api.interpretRequest('x')).rejects.toMatchObject({ code: 'unavailable' });
    up = true;
    expect((await api.interpretRequest('x')).tokens).toEqual([{ type: 'keyword', value: 'x' }]);
  });
});

describe('names that belong together (R3e)', () => {
  const HANAKO: NameGroup = { kind: 'person', names: ['山田花子', 'Hanako Yamada'] };
  const STUDIO: NameGroup = { kind: 'studio', names: ['片商一', 'Studio One'] };
  const groups = (revision: number, ...known: NameGroup[]) => json({ revision, unchanged: false, groups: known });
  const POOL = [
    features('A', { cast: ['山田花子'], releaseDate: '2026-12-01' }),
    features('B', { cast: ['Hanako Yamada'], releaseDate: '2026-12-02' }),
    features('C', { cast: ['佐藤'], releaseDate: '2026-12-03' }),
  ];
  const vocabulary = {
    revision: 1,
    unchanged: false,
    people: ['Hanako Yamada', '山田花子', '佐藤'],
    series: [],
    directors: [],
    studios: [],
    genres: [],
    codeLabels: [],
    kinds: ['live-action'],
  };
  const routes = {
    'GET /catalog': () => json(catalog),
    'GET /catalog/features': () => json({ revision: 2, kind: 'live-action', mode: 'full', titles: POOL }),
    'GET /catalog/vocabulary': () => json(vocabulary),
    'GET /catalog/names': () => groups(4, HANAKO),
    'GET /home': () => json({ latest: [], chart: [] }),
    'GET /titles/A': () =>
      json({ title: { ...summary('A'), studio: null, director: null, genres: [], stills: [], episodes: [] } }),
    'POST /titles/summaries': summaries(new Map(POOL.map((t) => [t.id, summary(t.id, { cast: [...t.cast] })]))),
    'POST /titles/A/similar/more': () => json({ items: [], hasMore: false }),
  };

  beforeEach(() => setLocale('zh-CN'));
  afterEach(() => setLocale(DEFAULT_LOCALE));

  it('asks since the revision it holds, keeps that when nothing is newer, and tells the screens', async () => {
    const answers = [
      groups(4, HANAKO),
      json({ revision: 4, unchanged: true }),
      groups(6, HANAKO, STUDIO),
      // The backend has started over.
      groups(1, STUDIO),
    ];
    const { api, seen } = make({ 'GET /catalog/names': () => answers.shift()! });
    expect(await api.getNames()).toEqual({ revision: 4, groups: [HANAKO] });
    expect(sameName('person', '山田花子', 'Hanako Yamada')).toBe(true);
    expect(await api.getNames()).toEqual({ revision: 4, groups: [HANAKO] });
    expect(await api.getNames()).toEqual({ revision: 6, groups: [HANAKO, STUDIO] });
    expect(sameName('studio', '片商一', 'Studio One')).toBe(true);
    expect(await api.getNames()).toEqual({ revision: 1, groups: [STUDIO] });
    expect(sameName('person', '山田花子', 'Hanako Yamada')).toBe(false);
    expect(seen.map((r) => r.query.get('since'))).toEqual([null, '4', '4', '6']);
  });

  it('knows of none with a backend from before the route, and works without', async () => {
    const { 'GET /catalog/names': _, ...older } = routes;
    const { api } = make(older);
    expect(await api.getNames()).toEqual({ revision: 0, groups: [] });
    const signals: UserSignals = { ...nobody, follows: [{ kind: 'person', name: '山田花子' }] };
    const feed = await api.getHomeFeed({ kind: 'live-action', signals });
    expect(feed.fromFollows.map((entry) => entry.title.id)).toEqual(['A']);
    expect((await api.getTitle('A'))?.similar).toEqual([]);
    expect((await api.interpretRequest('山田花子')).tokens).toEqual([{ type: 'person', value: '山田花子' }]);
  });

  it('says so when it could not ask, and Home goes on with what is held', async () => {
    let up = true;
    const { api } = make({
      ...routes,
      'GET /catalog/names': () => (up ? groups(4, HANAKO) : envelope(503, 'UNAVAILABLE')),
    });
    await api.getNames();
    up = false;
    await expect(api.getNames()).rejects.toMatchObject({ code: 'unavailable' });
    const signals: UserSignals = { ...nobody, follows: [{ kind: 'person', name: '山田花子' }] };
    const feed = await api.getHomeFeed({ kind: 'live-action', signals });
    expect(feed.fromFollows.map((entry) => entry.title.id)).toEqual(['B', 'A']);
  });

  it('refuses an answer that is not one', async () => {
    const answers: unknown[] = [
      {},
      { revision: -1, unchanged: true },
      { revision: 1, unchanged: false },
      { revision: 1, unchanged: false, groups: ['山田花子'] },
      { revision: 1, unchanged: false, groups: [{ kind: 'person' }] },
      { revision: 1, unchanged: false, groups: [{ kind: 'person', names: ['山田花子', 1] }] },
      { revision: 1, unchanged: false, groups: [{ kind: 'somebody', names: ['山田花子', 'Hanako Yamada'] }] },
    ];
    const { api } = make({ 'GET /catalog/names': () => json(answers.shift()) });
    while (answers.length > 0) await expect(api.getNames()).rejects.toMatchObject({ code: 'unavailable' });
    expect(sameName('person', '山田花子', 'Hanako Yamada')).toBe(false);
  });

  it('is asked for once by callers at the same time, along with what they wait for anyway', async () => {
    let answer = () => {};
    const open = new Promise<void>((resolve) => (answer = resolve));
    const held = Object.fromEntries(
      Object.entries(routes).map(([route, handler]) => [route, (r: Seen) => open.then(() => handler(r))]),
    );
    const { api, seen } = make(held);
    const both = Promise.all([api.getNames(), api.getHomeFeed({ kind: 'live-action', signals: nobody })]);
    await vi.waitFor(() => expect(seen.length).toBeGreaterThanOrEqual(3));
    // Nothing has answered: no request waits for another one.
    expect(seen.map((r) => r.path).sort()).toEqual(['/catalog/features', '/catalog/names', '/home']);
    answer();
    await both;
    expect(seen.filter((r) => r.path === '/catalog/names')).toHaveLength(1);
  });

  it('asks once more after an answer that was on its way when somebody asked because of a change', async () => {
    const answers: Array<(answer: Response) => void> = [];
    const { api, seen, events } = make({
      'GET /catalog/names': () => new Promise<Response>((resolve) => answers.push(resolve)),
    });
    const heard: Array<Promise<unknown>> = [];
    api.watch('names', () => heard.push(api.getNames()));
    const change = () => events.streams[0]!.handlers.onMessage('{"topic":"names"}');
    change();
    await vi.waitFor(() => expect(answers).toHaveLength(1));
    // Two more changes while the first answer is on its way: one more request tells of both.
    change();
    change();
    answers[0]!(groups(4, HANAKO));
    await vi.waitFor(() => expect(answers).toHaveLength(2));
    answers[1]!(groups(6, HANAKO, STUDIO));
    await Promise.all(heard);
    expect(sameName('studio', '片商一', 'Studio One')).toBe(true);
    expect(seen.map((r) => r.query.get('since'))).toEqual([null, '4']);
  });

  it('is waited for two seconds, however many need it meanwhile, and used when it comes at last', async () => {
    vi.useFakeTimers();
    let answer: (answer: Response) => void = () => {};
    const { api, seen } = make({
      ...routes,
      'GET /catalog/names': () => new Promise<Response>((resolve) => (answer = resolve)),
    });
    const done = vi.fn();
    const signals: UserSignals = { ...nobody, follows: [{ kind: 'person', name: '山田花子' }] };
    const home = api.getHomeFeed({ kind: 'live-action', signals });
    void home.then(done);
    await vi.advanceTimersByTimeAsync(1500);
    // Asked for half a second before the first has waited long enough: that half second is left to wait.
    void api.interpretRequest('山田花子').then(done);
    expect(done).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(500);
    expect(done).toHaveBeenCalledTimes(2);
    expect((await home).fromFollows.map((entry) => entry.title.id)).toEqual(['A']);
    // The request is still under way: nobody waits for it again.
    void api.getTitle('A').then(done);
    void api.getMoreSimilar({ id: 'A', kind: 'live-action', exclude: [] }).then(done);
    await vi.advanceTimersByTimeAsync(0);
    expect(done).toHaveBeenCalledTimes(4);
    expect(seen.filter((r) => r.path === '/catalog/names')).toHaveLength(1);
    answer(groups(4, HANAKO));
    await vi.advanceTimersByTimeAsync(0);
    expect(sameName('person', '山田花子', 'Hanako Yamada')).toBe(true);
  });

  it('makes Home the same for either name, with each release once', async () => {
    const { api } = make(routes);
    const names = ['Hanako Yamada', '山田花子'];
    const homes = await Promise.all(
      [names, names.slice(0, 1), names.slice(1)].map((followed) =>
        api.getHomeFeed({
          kind: 'live-action',
          signals: { ...nobody, follows: followed.map((name) => ({ kind: 'person', name })) },
        }),
      ),
    );
    for (const home of homes) {
      expect(home.fromFollows.map((entry) => entry.title.id)).toEqual(['B', 'A']);
      expect(home.recommendations.map((entry) => entry.title.id).sort()).toEqual(['A', 'B']);
      for (const { reason } of home.recommendations) expect(reason).toMatchObject({ name: '山田花子' });
    }
    // Under the first of the two follows.
    expect(homes[0]!.fromFollows.map((entry) => entry.follow.name)).toEqual(['Hanako Yamada', 'Hanako Yamada']);
  });

  it('finds titles with somebody under another name similar', async () => {
    const { api } = make(routes);
    const shared = { kind: 'sameCast', name: '山田花子' };
    const title = await api.getTitle('A');
    expect(title?.similar.map((entry) => [entry.title.id, entry.reason])).toEqual([['B', shared]]);
    // As the first call of a page, with nothing known yet.
    setNames([]);
    const more = await make(routes).api.getMoreSimilar({ id: 'A', kind: 'live-action', exclude: [] });
    expect(more.items.map((entry) => [entry.title.id, entry.reason])).toEqual([['B', shared]]);
  });

  it('reads a request with what is known at the moment, in the language of the moment', async () => {
    const known = [groups(4), groups(5, HANAKO)];
    const { api } = make({
      ...routes,
      'GET /catalog/vocabulary': ({ query }) =>
        json(query.has('since') ? { revision: vocabulary.revision, unchanged: true } : vocabulary),
      'GET /catalog/names': () => known.shift() ?? json({ revision: 5, unchanged: true }),
    });
    const read = async () => (await api.interpretRequest('Hanako Yamada、山田花子')).tokens;
    expect(await read()).toHaveLength(2);
    // Only which names belong together has changed.
    expect(await read()).toEqual([{ type: 'person', value: '山田花子' }]);
    setLocale('en');
    expect(await read()).toEqual([{ type: 'person', value: 'Hanako Yamada' }]);
  });
});

describe('watch (R24)', () => {
  it('opens one event stream on the backend for all listeners and closes it after the last', () => {
    const { api, events, fetch } = make({});
    const sources = vi.fn();
    const stopSources = api.watch('sources', sources);
    const stopLock = api.watch('app-lock', () => undefined);
    expect(events.streams.map((s) => s.url)).toEqual([`${BASE}/api/v1/jfox/events`]);
    events.streams[0]!.handlers.onMessage('{"topic":"sources"}');
    expect(sources).toHaveBeenCalledTimes(1);
    stopSources();
    expect(events.streams[0]!.closed).toBe(false);
    stopLock();
    expect(events.streams[0]!.closed).toBe(true);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('fires every watched topic again after the stream reconnects', () => {
    const { api, events } = make({});
    const sources = vi.fn();
    const lock = vi.fn();
    api.watch('sources', sources);
    api.watch('app-lock', lock);
    const { handlers } = events.streams[0]!;
    handlers.onOpen();
    handlers.onError();
    handlers.onOpen();
    expect([sources.mock.calls.length, lock.mock.calls.length]).toEqual([2, 2]);
  });
});

describe('updates (R34-R36)', () => {
  it('reads what is known, asks now and switches the daily check', async () => {
    const known = { current: '0.1.0', latest: null, checkedAt: null, automatic: true };
    const found = {
      ...known,
      latest: { version: '0.2.0', url: 'https://github.com/arniar-mk/JFox/releases/tag/v0.2.0', publishedAt: null },
      checkedAt: '2026-12-22T00:00:00.000Z',
    };
    const { api, seen } = make({
      'GET /update': () => json(known),
      'POST /update/check': () => json(found),
      'POST /update/automatic': ({ body }) => json({ ...known, ...(body as object) }),
    });
    expect(await api.getUpdate!()).toEqual(known);
    expect(await api.checkUpdate!()).toEqual(found);
    expect((await api.setUpdateChecks!(false)).automatic).toBe(false);
    expect(seen.map((r) => `${r.method} ${r.path}`)).toEqual([
      'GET /update',
      'POST /update/check',
      'POST /update/automatic',
    ]);
  });

  it('refuses an answer that is not one', async () => {
    const { api } = make({
      'GET /update': () => json({ current: '0.1.0', latest: {}, checkedAt: null, automatic: true }),
    });
    await expect(api.getUpdate!()).rejects.toMatchObject({ code: 'unavailable' });
  });
});

describe('network proxy (R25-R27)', () => {
  it('reads, updates, clears proxy settings, and calls restartApp', async () => {
    const config = {
      proxyUrl: 'http://127.0.0.1:7890',
      activeProxyUrl: null,
      restartRequired: true,
      canRestart: true,
    };
    const { api, seen } = make({
      'GET /network': () => json(config),
      'POST /network': ({ body }) =>
        json({
          proxyUrl: (body as { proxyUrl: string | null }).proxyUrl,
          activeProxyUrl: null,
          restartRequired: (body as { proxyUrl: string | null }).proxyUrl !== null,
          canRestart: true,
        }),
      'POST /app/restart': () => json({ restarting: true }),
    });
    expect(await api.getNetworkConfig!()).toEqual(config);
    expect(await api.setNetworkConfig!('http://127.0.0.1:7890')).toEqual(config);
    expect(await api.setNetworkConfig!(null)).toEqual({
      proxyUrl: null,
      activeProxyUrl: null,
      restartRequired: false,
      canRestart: true,
    });
    expect(await api.restartApp!()).toBe(true);
    expect(seen.map((r) => `${r.method} ${r.path}`)).toEqual([
      'GET /network',
      'POST /network',
      'POST /network',
      'POST /app/restart',
    ]);
  });
});

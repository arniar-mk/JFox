// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// Streams and the stable play address (spec M8 4):
//
//   R8  GET      /api/v1/jfox/titles/:id/streams     upstream media-choices per playable work
//   R9  GET|HEAD /api/v1/jfox/play/:streamId         307 to /api/v1/media/<token> for this session
//
// A stream id says which choice of which chapter of which work it is, and nothing else:
// `<source>~<b64u(workId)>~<b64u(chapterId)>~<b64u(choiceKey)>`, with upstream's own
// grouping key of a choice, `JSON.stringify([label, quality ?? null])`. It is the same in
// every session and after a restart. No token or authorisation ever reaches the UI: the
// play address is resolved for the caller's session when it is hit (spec M8 4.2).
//
// This module does not import 'electron'.
import { isSourceKey } from '@hentai-park/source-contract';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { InnerCall, ShellHooks } from '../shell-hooks.js';
import { list, nothingSucceeded, params, query, record, searchCall, segment, sourceCall, textParam, until, type Value } from './calls.js';
import { conflict, notFound, outcomeOf, unavailable, upstreamFailure, verificationRequired, type Outcome } from './errors.js';
import type { SourceInfo } from './permissions.js';
import { STREAMS_TTL_MS, type Authorization, type PlayState, type SessionState } from './sessions.js';
import { WORD_TTL_MS } from './lists.js';
import type { Jfox, Stamp } from './service.js';
import { b64u, fromB64u, type WorkRef } from './titles.js';
import type { Stream, StreamsResponse } from './types.js';

export const MAX_STREAM_WORKS = 6;
export const MAX_STREAM_ID = 1024;
/** An authorisation older than this gets two tokens when it has given none yet (spec M8 4.2 step 3). */
export const FRESH_AUTHORIZATION_MS = 30_000;
const HLS = 'application/vnd.apple.mpegurl';
const MP4 = 'video/mp4';

/** Derives a short human-readable edition label from a source work id when present. */
export function editionOfWork(workId: string): string | undefined {
  if (/uncensored-leaked|uncensored-leak/i.test(workId)) return '无码流出';
  if (/uncensored/i.test(workId)) return '无码';
  if (/chinese-subtitle|-c$/i.test(workId)) return '中字';
  if (/english-subtitle/i.test(workId)) return '英字';
  return undefined;
}

function editionRank(edition: string | undefined): number {
  if (edition === '中字') return 0;
  if (!edition) return 1;
  if (edition === '无码流出') return 2;
  return 3;
}

export const choiceKey = (label: unknown, quality: unknown) => JSON.stringify([label ?? null, quality ?? null]);

export function streamId(source: string, workId: string, chapterId: string, key: string): string {
  return [source, b64u(workId), b64u(chapterId), b64u(key)].join('~');
}

export function parseStreamId(id: string): { source: string; workId: string; chapterId: string; choice: string } | null {
  if (id.length > MAX_STREAM_ID) return null;
  const parts = id.split('~');
  if (parts.length !== 4) return null;
  const [source, work, chapter, choice] = parts.map((part, index) => (index === 0 ? part : fromB64u(part ?? '')));
  if (!isSourceKey(source) || !work || !chapter || !choice) return null;
  return { source, workId: work, chapterId: chapter, choice };
}

/** `720P` is written `720p`; a long label is cut at 40 characters; no label: `<quality>p`. */
export function qualityLabel(label: unknown, quality: unknown): string {
  const given = typeof label === 'string' ? label.trim() : '';
  if (!given) return typeof quality === 'number' ? quality + 'p' : '';
  if (/^\d{3,4}p$/i.test(given)) return given.toLowerCase();
  return given.slice(0, 40);
}

interface Choice {
  readonly stream: Stream;
  readonly preferred: boolean;
  readonly quality: number;
  readonly hls: boolean;
  readonly order: number;
  readonly label: string;
  readonly authorization: Authorization | null;
}

function authorizationOf(value: unknown): Authorization | null {
  const given = record(value);
  return typeof given.source === 'string' && typeof given.resourceKey === 'string' && typeof given.authorizationId === 'string'
    ? { source: given.source, resourceKey: given.resourceKey, authorizationId: given.authorizationId }
    : null;
}

function choicesOf(items: unknown[], work: WorkRef, chapterId: string, source: SourceInfo): Choice[] {
  const edition = editionOfWork(work.workId);
  return items.map((raw) => {
    const item = record(raw);
    const id = streamId(work.source, work.workId, chapterId, choiceKey(item.label, item.quality));
    const hls = item.format === 'hls';
    return {
      stream: {
        id,
        sourceId: source.key,
        sourceName: source.name,
        quality: qualityLabel(item.label, item.quality),
        ...(edition ? { edition } : {}),
        alignment: { state: 'unknown', offsetMs: 0, confidence: null },
        durationMs: work.durationSeconds === null ? null : work.durationSeconds * 1000,
        playback: { url: '/api/v1/jfox/play/' + id, mimeType: hls ? HLS : MP4 },
      },
      preferred: item.preferred === true,
      quality: typeof item.quality === 'number' ? item.quality : 0,
      hls,
      order: source.order,
      label: typeof item.label === 'string' ? item.label : '',
      authorization: authorizationOf(item.mediaAuthorization),
    };
  });
}

/** Preferred first, then quality, HLS before MP4, source order, label. */
const byRank = (a: Choice, b: Choice) =>
  Number(b.preferred) - Number(a.preferred) || b.quality - a.quality || Number(b.hls) - Number(a.hls) || a.order - b.order || a.label.localeCompare(b.label);

/** Keeps the authorisation of a choice for this session's play address. */
function remember(jfox: Jfox, state: SessionState, choice: Choice, source: string): void {
  const previous = state.plays.get(choice.stream.id);
  const play: PlayState = previous ?? { source, authorization: null, issuedAt: 0, tokensIssued: 0, token: null, stale: false };
  play.authorization = choice.authorization;
  play.issuedAt = jfox.now();
  play.tokensIssued = 0;
  state.plays.set(choice.stream.id, play);
}

/** The first chapter of a work: stored, or asked once (upstream loads the detail when it has none). */
async function chapterOf(jfox: Jfox, call: InnerCall, work: WorkRef, source: SourceInfo, session: string): Promise<{ chapterId: string } | { outcome: Outcome }> {
  if (work.chapterId) return { chapterId: work.chapterId };
  const answer = await sourceCall(jfox, source, call('GET', '/api/v1/works/' + segment(work.source) + '/' + segment(work.workId) + '/chapters'), session);
  if (!answer.ok) return { outcome: answer.outcome };
  const chapters = list(answer.json.items).map((item) => record(item).chapterId).filter((id): id is string => typeof id === 'string' && id !== '');
  const first = chapters[0];
  if (!first) return { outcome: { kind: 'skip' } };
  jfox.titles.setChapters(work.source, work.workId, first, chapters.length);
  return { chapterId: first };
}

async function choicesFor(jfox: Jfox, call: InnerCall, work: WorkRef, source: SourceInfo, session: string): Promise<{ choices: Choice[] } | { outcome: Outcome }> {
  const chapter = await chapterOf(jfox, call, work, source, session);
  if ('outcome' in chapter) return chapter;
  const answer = await sourceCall(jfox, source, call('GET', '/api/v1/works/' + segment(work.source) + '/' + segment(work.workId) + '/media-choices/' + segment(chapter.chapterId)), session);
  if (!answer.ok) return { outcome: answer.outcome };
  return { choices: choicesOf(list(answer.json.items), work, chapter.chapterId, source) };
}

export function registerStreamRoutes(app: FastifyInstance, hooks: ShellHooks, jfox: Jfox): void {
  const base = '/api/v1/jfox';
  /** A source whose streams R8 offers now: installed, enabled, a transport JFox has, with videos. */
  const plays = (source: SourceInfo | undefined): source is SourceInfo =>
    source !== undefined && source.enabled && (jfox.capabilities.browserSources || !source.browserMode) && source.capabilities.has('videos');

  // R8
  hooks.route(
    app,
    'GET',
    base + '/titles/:id/streams',
    async (request, reply): Promise<StreamsResponse> => {
      await jfox.syncLocale(request.headers['x-jfox-locale']);
      const row = jfox.titles.resolve(textParam(params(request).id, 'id'));
      if (!row) throw notFound('unknown title');
      // Films only in M8: no episode id belongs to a title.
      if (query(request).episode !== undefined) throw notFound('unknown episode');
      const titleId = String(row.id);
      const session = hooks.sessionOf(request, reply);
      const state = jfox.sessions.of(session);
      reply.header('cache-control', 'no-store');
      const cached = state.streams.get(titleId);
      if (cached && jfox.now() - cached.at < STREAMS_TTL_MS) {
        const sources = jfox.sources();
        return { streams: cached.streams.filter((stream) => plays(sources.get(stream.sourceId))) };
      }

      const deadline = jfox.now() + jfox.deadlines.streams;
      const call = hooks.inner(app, request, reply, { budget: 16 });
      const sources = jfox.sources();
      let works = jfox.titles.works(titleId);
      // Automatic cross-source lookup by canonical code so opening a title from Home discovers other sources' lines.
      const code = typeof row.code === 'string' && row.code.trim() ? row.code.trim() : null;
      if (code) {
        const presentSources = new Set(works.filter((work) => work.role === 'video').map((work) => work.source));
        const missingSources = [...sources.values()].filter(
          (source) => plays(source) && !presentSources.has(source.key) && source.capabilities.has('search'),
        );
        if (presentSources.size > 0 && missingSources.length > 0) {
          const now = jfox.now();
          if (jfox.streamLookupCache.size > 512) {
            for (const [key, at] of jfox.streamLookupCache) {
              if (now - at >= WORD_TTL_MS) jfox.streamLookupCache.delete(key);
            }
          }
          const lookupKey = titleId + '|' + missingSources.map((source) => source.key).sort().join(',');
          const lastAt = jfox.streamLookupCache.get(lookupKey);
          if (lastAt === undefined || now - lastAt >= WORD_TTL_MS) {
            const lookupDeadline = Math.min(deadline, now + 5_000);
            const found = await until(
              searchCall(
                jfox,
                call,
                {
                  query: code,
                  scope: 'all',
                  limit: 5,
                  sources: missingSources.map((source) => source.key),
                },
                session,
              ),
              lookupDeadline,
              jfox.now,
            );
            if (found !== undefined) {
              jfox.streamLookupCache.set(lookupKey, jfox.now());
              if (found.items && found.items.length > 0) {
                jfox.titles.absorb(found.items, 1);
                works = jfox.titles.works(titleId);
              }
            }
          }
        }
      }
      // What happens meanwhile to the caches of every source of the title (see Jfox.stamp).
      const before = new Map(works.map((work) => [work.source, jfox.stamp(work.source)]));
      const bySource = new Map<string, Array<{ work: WorkRef; source: SourceInfo }>>();
      for (const work of works) {
        const source = sources.get(work.source);
        if (work.role !== 'video' || !plays(source)) continue;
        const bucket = bySource.get(source.key);
        if (bucket) bucket.push({ work, source });
        else bySource.set(source.key, [{ work, source }]);
      }
      for (const bucket of bySource.values()) {
        bucket.sort((a, b) => editionRank(editionOfWork(a.work.workId)) - editionRank(editionOfWork(b.work.workId)));
      }
      const buckets = [...bySource.values()].sort((a, b) => a[0]!.source.order - b[0]!.source.order);
      const playable: Array<{ work: WorkRef; source: SourceInfo }> = [];
      for (let round = 0; playable.length < MAX_STREAM_WORKS; round++) {
        let added = false;
        for (const bucket of buckets) {
          const entry = bucket[round];
          if (!entry) continue;
          playable.push(entry);
          added = true;
          if (playable.length >= MAX_STREAM_WORKS) break;
        }
        if (!added) break;
      }
      const answers = await Promise.all(playable.map(({ work, source }) => until(choicesFor(jfox, call, work, source, session), deadline, jfox.now)));
      const after = jfox.sources();
      const changed = (source: string, part: keyof Stamp) => jfox.stamp(source)[part] !== before.get(source)?.[part];
      const choices: Choice[] = [];
      const outcomes: Outcome[] = [];
      let succeeded = 0;
      // A list that lacks what a source would give is not kept.
      let complete = true;
      answers.forEach((answer, index) => {
        const source = playable[index]?.source.key ?? '';
        if (!answer) {
          // Not back by the deadline: neither an answer nor a health observation.
          complete = false;
        } else if ('outcome' in answer) {
          outcomes.push(answer.outcome);
        } else {
          succeeded++;
          // Disabled, removed or invalidated (an update, its health turning bad) while the
          // call ran: these choices carry authorisations upstream may have revoked.
          if (!plays(after.get(source)) || changed(source, 'invalidated')) {
            complete = false;
            return;
          }
          for (const choice of answer.choices) {
            choices.push(choice);
            remember(jfox, state, choice, source);
          }
        }
      });
      if (playable.length && !succeeded) throw nothingSucceeded(outcomes);
      const seenStreams = new Set<string>();
      const streams: Stream[] = [];
      for (const choice of choices.sort(byRank)) {
        const dedupeKey = choice.stream.sourceId + '\0' + (choice.stream.edition ?? '') + '\0' + choice.stream.quality.toLowerCase();
        if (seenStreams.has(dedupeKey)) continue;
        seenStreams.add(dedupeKey);
        streams.push(choice.stream);
      }
      // A source enabled, invalidated or recovered meanwhile: the list may lack its streams.
      if (complete && ![...before.keys()].some((source) => changed(source, 'invalidated') || changed(source, 'recovered'))) state.streams.set(titleId, { at: jfox.now(), streams });
      return { streams };
    },
    { audience: 'any' },
  );

  // R9
  const play = async (request: FastifyRequest, reply: FastifyReply) => {
    const id = textParam(params(request).streamId, 'streamId', MAX_STREAM_ID);
    const parsed = parseStreamId(id);
    if (!parsed) throw notFound('unknown stream');
    const source = jfox.sources().get(parsed.source);
    const work = source && (jfox.capabilities.browserSources || !source.browserMode) ? jfox.titles.work(parsed.source, parsed.workId) : undefined;
    // A crafted id never makes a plugin look up a work JFox has not seen.
    if (!source || !work || (parsed.chapterId !== '_' && parsed.chapterId !== work.chapterId)) throw notFound('unknown stream');
    if (!source.enabled) throw conflict('the source is disabled', { reason: 'source-disabled' });
    const session = hooks.sessionOf(request, reply);
    const state = jfox.sessions.of(session);
    // Single flight: Chromium may ask the play address several times at once.
    let resolution = state.resolving.get(id);
    if (!resolution) {
      resolution = resolve(hooks.inner(app, request, reply, { budget: 5 }), state, session, id, parsed, work, source).finally(() => state.resolving.delete(id));
      state.resolving.set(id, resolution);
    }
    const token = await resolution;
    return reply.code(307).header('location', '/api/v1/media/' + token).header('cache-control', 'no-store').send();
  };

  /** Spec M8 4.2 steps 2 to 4. */
  async function resolve(call: InnerCall, state: SessionState, session: string, id: string, parsed: { chapterId: string; choice: string }, work: WorkRef, source: SourceInfo): Promise<string> {
    const play = state.plays.get(id) ?? { source: source.key, authorization: null, issuedAt: 0, tokensIssued: 0, token: null, stale: false };
    // Written again on every hit: the stream being played is the last one a full map lets go.
    state.plays.set(id, play);
    // Step 2: a token that has not failed is renewed; renewal never asks the plugin.
    if (play.token && !play.stale) {
      const renewed = await call('POST', '/api/v1/media/' + segment(play.token) + '/renew', {});
      if (renewed.status === 200) return play.token;
      play.token = null;
    }
    // Step 3, and once more after step 4.
    const tokenFromAuthorization = async (): Promise<string | null> => {
      const authorization = play.authorization;
      if (!authorization) return null;
      // The first token plays the address the plugin gave when the authorisation was made;
      // after 30 s that address may already have expired at the site, so ask for a second.
      const count = play.tokensIssued === 0 && jfox.now() - play.issuedAt > FRESH_AUTHORIZATION_MS ? 2 : 1;
      let token: string | null = null;
      for (let made = 0; made < count; made++) {
        // A token after the first asks the plugin again (videos()): a source call.
        const asking = play.tokensIssued > 0;
        const answer = await call('POST', '/api/v1/media/tokens', authorization);
        const failure = upstreamFailure(answer);
        if (failure?.status === 404) {
          play.authorization = null;
          return null;
        }
        if (failure) {
          const outcome = outcomeOf(failure, source.browserMode && !jfox.capabilities.browserSources);
          if (asking) jfox.health.failed(source.key, outcome);
          if (failure.verificationId) jfox.sessions.setVerificationId(session, source.key, failure.verificationId, jfox.now());
          throw outcome.kind === 'verification' ? verificationRequired('the source asks for verification') : unavailable('no media token');
        }
        if (asking) jfox.health.ok(source.key);
        const given = record(answer.json).token;
        if (typeof given !== 'string' || !/^[\w-]+$/.test(given)) throw unavailable('no media token');
        play.tokensIssued++;
        token = given;
      }
      if (token) {
        jfox.sessions.rememberToken(token, session, id, play.token);
        play.token = token;
        play.stale = false;
      }
      return token;
    };
    const fromCache = await tokenFromAuthorization();
    if (fromCache) return fromCache;
    // Step 4: the choices again, fresh from the plugin.
    const answer = await sourceCall(jfox, source, call('GET', '/api/v1/works/' + segment(work.source) + '/' + segment(work.workId) + '/media-choices/' + segment(parsed.chapterId)), session);
    if (!answer.ok) throw nothingSucceeded([answer.outcome]);
    const items = list(answer.json.items).map((item) => record(item) as Value);
    const chosen = items.find((item) => choiceKey(item.label, item.quality) === parsed.choice);
    const authorization = chosen ? authorizationOf(chosen.mediaAuthorization) : null;
    if (!authorization) throw notFound('the stream is no longer offered');
    play.authorization = authorization;
    play.issuedAt = jfox.now();
    play.tokensIssued = 0;
    const token = await tokenFromAuthorization();
    if (!token) throw unavailable('no media token');
    return token;
  }

  hooks.route(app, 'GET', base + '/play/:streamId', play, { audience: 'any' });
}

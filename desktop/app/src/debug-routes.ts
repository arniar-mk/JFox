// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// Routes of the developer debug page (development builds only; a packaged build does
// not register them). They are JFox routes in the sense of the plan: each one answers by
// calling upstream's own routes in-process (ShellHooks.inner), so what the page shows is
// exactly what upstream's handlers and error handler produced, including the
// verificationId of a refused source request.
//
//   GET  /api/v1/jfox/debug/overview                              shell facts; 3 inner calls (session, sources, known works)
//   GET  /api/v1/jfox/debug/feed?source=&feed=&cursor=            1 inner call   GET /works?source=...
//   POST /api/v1/jfox/debug/search    {query, source?, scope?}    1 inner call   POST /search
//   GET  /api/v1/jfox/debug/detail/:source/:workId                2 inner calls  GET /works/:source/:workId, .../chapters
//   GET  /api/v1/jfox/debug/streams/:source/:workId/:chapterId    2 inner calls  GET /reader/..., GET .../media-choices/...
//   POST /api/v1/jfox/debug/play      {source, resourceKey, authorizationId}   1 inner call  POST /media/tokens
//   GET  /api/v1/jfox/debug/runtime[?reset=1]                     event-loop delay of the main process
//
// Adding a repository, previewing, installing, enabling and uninstalling need no route
// here: the page calls upstream's source routes, which are open to the UI's window.
//
// This module does not import 'electron'.
import { monitorEventLoopDelay } from 'node:perf_hooks';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { InnerResponse, ShellHooks } from './shell-hooks.js';

/** Facts about the shell that the page shows; collected by whoever starts the backend. */
export type DebugInfo = () => Record<string, unknown> | Promise<Record<string, unknown>>;

export interface EventLoopStats {
  /** Milliseconds since the measurement was started or last reset. */
  windowMs: number;
  samples: number;
  /**
   * Event-loop delay in milliseconds: how late a 10 ms timer fired. Node's histogram
   * records the whole interval between two firings (about 10 to 12 ms on an idle loop),
   * so the delay is that interval minus the 10 ms it was asked for.
   */
  meanMs: number;
  p50Ms: number;
  p99Ms: number;
  maxMs: number;
}

/** Event-loop delay of this process, sampled every 10 ms. One per process. */
export class EventLoopMonitor {
  private readonly histogram: ReturnType<typeof monitorEventLoopDelay> = monitorEventLoopDelay({ resolution: 10 });
  private since = performance.now();

  constructor() {
    this.histogram.enable();
  }
  reset(): void {
    this.histogram.reset();
    this.since = performance.now();
  }
  stats(): EventLoopStats {
    const delay = (nanoseconds: number) => (Number.isFinite(nanoseconds) ? Math.max(0, Math.round((nanoseconds / 1_000_000 - 10) * 100) / 100) : 0);
    const samples = this.histogram.count;
    return {
      windowMs: Math.round(performance.now() - this.since),
      samples,
      meanMs: samples ? delay(this.histogram.mean) : 0,
      p50Ms: samples ? delay(this.histogram.percentile(50)) : 0,
      p99Ms: samples ? delay(this.histogram.percentile(99)) : 0,
      maxMs: samples ? delay(this.histogram.max) : 0,
    };
  }
  stop(): void {
    this.histogram.disable();
  }
}

/** An error upstream's own error handler turns into its usual {error: {code, ...}} answer. */
const bad = (message: string) => Object.assign(new Error(message), { statusCode: 400, code: 'BAD_REQUEST', publicError: true, retryable: false, causeCategory: 'validation' });

function text(value: unknown, name: string, max = 512): string {
  if (typeof value !== 'string' || value.length < 1 || value.length > max) throw bad(name + ' is required');
  return value;
}
const optionalText = (value: unknown, name: string, max = 512) => (value === undefined || value === '' ? undefined : text(value, name, max));
/** One path segment of an inner address. Encoded, so that no value can name another route. */
const segment = (value: unknown, name: string) => encodeURIComponent(text(value, name));
const record = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
const params = (request: FastifyRequest) => record(request.params);
const query = (request: FastifyRequest) => record(request.query);

export function registerDebugRoutes(app: FastifyInstance, hooks: ShellHooks, info: DebugInfo, eventLoop: EventLoopMonitor): void {
  const base = '/api/v1/jfox/debug';
  const ok = (response: InnerResponse) => response.status >= 200 && response.status < 300;
  // A development tool of the computer's own window.
  const computer = { audience: 'computer' } as const;

  hooks.route(app, 'GET', base + '/overview', async (request, reply) => {
    const call = hooks.inner(app, request, reply, { budget: 3 });
    const [session, sources, works] = await Promise.all([call('GET', '/api/v1/session'), call('GET', '/api/v1/sources'), call('GET', '/api/v1/works?limit=1')]);
    const failed = [session, sources, works].find((response) => !ok(response));
    if (failed) return reply.code(failed.status).send(failed.json ?? {});
    const items = Array.isArray(record(sources.json).items) ? (record(sources.json).items as Record<string, unknown>[]) : [];
    return {
      shell: await info(),
      session: { mode: record(session.json).mode, authenticated: record(session.json).authenticated, locked: record(session.json).locked },
      sources: { installed: items.length, enabled: items.filter((item) => item.enabled === true).length },
      knownWorks: Array.isArray(record(works.json).items) ? (record(works.json).items as unknown[]).length : 0,
      innerCalls: hooks.innerCalls(),
      requestId: request.id,
    };
  }, computer);

  hooks.route(app, 'GET', base + '/feed', async (request, reply) => {
    const given = query(request);
    const search = new URLSearchParams({ source: text(given.source, 'source') });
    const feed = optionalText(given.feed, 'feed', 128);
    const cursor = optionalText(given.cursor, 'cursor', 256);
    if (feed) search.set('feed', feed);
    if (cursor) search.set('cursor', cursor);
    const response = await hooks.inner(app, request, reply, { budget: 1 })('GET', '/api/v1/works?' + search.toString());
    return reply.code(response.status).send(response.json ?? {});
  }, computer);

  hooks.route(app, 'POST', base + '/search', async (request, reply) => {
    const given = record(request.body);
    const body: Record<string, unknown> = { query: text(given.query, 'query') };
    const source = optionalText(given.source, 'source');
    const scope = optionalText(given.scope, 'scope', 32);
    if (source) body.source = source;
    if (scope) body.scope = scope;
    const response = await hooks.inner(app, request, reply, { budget: 1 })('POST', '/api/v1/search', body);
    return reply.code(response.status).send(response.json ?? {});
  }, computer);

  hooks.route(app, 'GET', base + '/detail/:source/:workId', async (request, reply) => {
    const given = params(request);
    const address = '/api/v1/works/' + segment(given.source, 'source') + '/' + segment(given.workId, 'workId');
    const call = hooks.inner(app, request, reply, { budget: 2 });
    const work = await call('GET', address);
    if (!ok(work)) return reply.code(work.status).send(work.json ?? {});
    const chapters = await call('GET', address + '/chapters');
    if (!ok(chapters)) return reply.code(chapters.status).send(chapters.json ?? {});
    return { work: work.json, chapters: record(chapters.json).items ?? [], requestId: request.id };
  }, computer);

  hooks.route(app, 'GET', base + '/streams/:source/:workId/:chapterId', async (request, reply) => {
    const given = params(request);
    const source = segment(given.source, 'source');
    const workId = segment(given.workId, 'workId');
    const chapterId = segment(given.chapterId, 'chapterId');
    const call = hooks.inner(app, request, reply, { budget: 2 });
    const reader = await call('GET', '/api/v1/reader/' + source + '/' + workId + '/' + chapterId);
    if (!ok(reader)) return reply.code(reader.status).send(reader.json ?? {});
    // The choices are the streams a user can pick from. They are optional here: a
    // source may answer the reader and still fail to list choices.
    const choices = await call('GET', '/api/v1/works/' + source + '/' + workId + '/media-choices/' + chapterId);
    return { reader: reader.json, choices: ok(choices) ? (record(choices.json).items ?? []) : [], choicesError: ok(choices) ? undefined : record(choices.json).error, requestId: request.id };
  }, computer);

  hooks.route(app, 'POST', base + '/play', async (request, reply) => {
    const given = record(request.body);
    const authorization = { source: text(given.source, 'source'), resourceKey: text(given.resourceKey, 'resourceKey', 4096), authorizationId: text(given.authorizationId, 'authorizationId') };
    const response = await hooks.inner(app, request, reply, { budget: 1 })('POST', '/api/v1/media/tokens', authorization);
    if (!ok(response)) return reply.code(response.status).send(response.json ?? {});
    const token = record(response.json).token;
    if (typeof token !== 'string' || !/^[\w-]+$/.test(token)) throw bad('no media token');
    // A same-origin address. The token is bound to the caller's session cookie.
    return { url: '/api/v1/media/' + token, expiresAt: record(response.json).expiresAt, requestId: request.id };
  }, computer);

  hooks.route(app, 'GET', base + '/runtime', async (request) => {
    const stats = eventLoop.stats();
    if (query(request).reset === '1') eventLoop.reset();
    const memory = process.memoryUsage();
    return { eventLoop: stats, memoryMb: { rss: Math.round(memory.rss / 1048576), heapUsed: Math.round(memory.heapUsed / 1048576) }, innerCalls: hooks.innerCalls(), requestId: request.id };
  }, computer);
}

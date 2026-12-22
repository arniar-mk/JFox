// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// Sources (spec M8 5.4-5.6):
//
//   R12  GET    /api/v1/jfox/sources                 upstream's list mapped to Source
//   R13  POST   /api/v1/jfox/sources/:id/enabled     enable or disable
//   R14  POST   /api/v1/jfox/sources/:id/check       one probe request; health updated
//   R15  POST   /api/v1/jfox/sources/:id/verify      422 UNSUPPORTED until M7
//   R16  DELETE /api/v1/jfox/sources/:id             uninstall; its works leave the index
//
// R13-R16 change what the app is: audience `computer`.
//
// This module does not import 'electron'.
import { isSourceKey } from '@hentai-park/source-contract';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { InnerCall, ShellHooks } from '../shell-hooks.js';
import { body, list, ok, params, record, searchCall, segment, sourceCall, type Value } from './calls.js';
import { badRequest, conflict, jfoxError, notFound, unavailable, upstreamFailure } from './errors.js';
import { browserMode, provides, type SourceInfo } from './permissions.js';
import { requestKey, type Jfox } from './service.js';
import type { Source, SourceResponse, SourcesResponse } from './types.js';

/** Upstream's GET /sources item mapped to the UI's Source (spec M8 5.4). */
export function toSource(jfox: Jfox, item: Value): Source {
  const key = String(item.source);
  const manifest = record(item.manifest);
  const health = jfox.health.get(key);
  // A browser-mode plugin cannot work before M6, whatever was observed.
  const unsupported = !jfox.capabilities.browserSources && browserMode(manifest);
  return {
    id: key,
    name: typeof manifest.name === 'string' ? manifest.name : key,
    role: manifest.metadataOnly === true ? 'metadata' : 'video',
    enabled: item.enabled === true,
    health: unsupported ? 'error' : (health?.health ?? 'unknown'),
    problem: unsupported ? 'unsupported' : (health?.problem ?? null),
    checkedAt: health?.checkedAt ?? null,
    provides: provides(manifest),
    address: jfox.sources().get(key)?.address ?? null,
    version: typeof item.version === 'string' ? item.version : typeof manifest.version === 'string' ? manifest.version : null,
  };
}

/** Upstream's list of installed sources (inner GET /sources). */
export async function upstreamSources(call: InnerCall): Promise<Value[]> {
  const answer = await call('GET', '/api/v1/sources?limit=200');
  if (!ok(answer)) throw unavailable('the source list is not available');
  return list(record(answer.json).items).map(record);
}

/** One installed source by the id in the path, or 404. */
function installed(jfox: Jfox, request: FastifyRequest): SourceInfo {
  const id = params(request).id;
  const source = isSourceKey(id) ? jfox.sources().get(id) : undefined;
  if (!source) throw notFound('unknown source');
  return source;
}

/**
 * A source write upstream refused. The source gone meanwhile (another window removed it):
 * 404, as for an unknown id. Otherwise a conflict stays a conflict and anything else is
 * unavailable; no upstream code passes through (spec M8 2.1).
 */
function writeFailed(jfox: Jfox, key: string, answer: { status: number; json: unknown }): Error {
  if (!jfox.sources().has(key)) return notFound('unknown source');
  return upstreamFailure(answer)?.code === 'CONFLICT' ? conflict('upstream refused the change') : unavailable('upstream refused the change');
}

/**
 * One probe request for a source's health (spec M8 5.5), never with an invented query: a
 * feed page of an enabled video source with a feed, or for an enabled metadata source a
 * search for the newest code of its works in the index. False when no probe can be made.
 */
export async function probe(jfox: Jfox, call: InnerCall, source: SourceInfo, session?: string): Promise<boolean> {
  if (!source.enabled) return false;
  if (source.role === 'video' && source.capabilities.has('feed') && source.defaultFeed) {
    const feed = await sourceCall(jfox, source, call('GET', '/api/v1/works?' + new URLSearchParams({ source: source.key, feed: source.defaultFeed, limit: '1' }).toString()), session);
    if (feed.ok) jfox.titles.absorb(list(feed.json.items), 1);
    return true;
  }
  const code = source.role === 'metadata' && (source.capabilities.has('search') || source.capabilities.has('metadataSearch')) ? jfox.titles.newestCodeOf(source.key) : null;
  if (!code) return false;
  const found = await searchCall(jfox, call, { query: code, source: source.key, scope: 'metadata', limit: 1 }, session);
  if (found.items) jfox.titles.absorb(found.items, 1);
  return true;
}

async function one(jfox: Jfox, call: InnerCall, key: string): Promise<Source> {
  const answer = await call('GET', '/api/v1/sources/' + segment(key));
  if (!ok(answer)) throw unavailable('the source is not available');
  return toSource(jfox, record(answer.json));
}

export function registerSourceRoutes(app: FastifyInstance, hooks: ShellHooks, jfox: Jfox): void {
  const base = '/api/v1/jfox/sources';
  const computer = { audience: 'computer' } as const;
  const noStore = (reply: FastifyReply) => reply.header('cache-control', 'no-store');

  // R12
  hooks.route(
    app,
    'GET',
    base,
    async (request, reply): Promise<SourcesResponse> => {
      const items = await upstreamSources(hooks.inner(app, request, reply, { budget: 1 }));
      noStore(reply);
      return { sources: items.map((item) => toSource(jfox, item)) };
    },
    { audience: 'any' },
  );

  // R13
  hooks.route(
    app,
    'POST',
    base + '/:id/enabled',
    async (request, reply): Promise<SourceResponse> => {
      const source = installed(jfox, request);
      const enabled = body(request).enabled;
      if (typeof enabled !== 'boolean') throw badRequest('enabled must be true or false');
      const call = hooks.inner(app, request, reply, { budget: 2 });
      const answer = await call('POST', '/api/v1/sources/' + segment(source.key) + '/enable', { enabled, requestKey: requestKey() });
      // Upstream revoked the source's media grants and authorisations: so do JFox's caches.
      jfox.invalidate(source.key);
      if (!ok(answer)) throw writeFailed(jfox, source.key, answer);
      jfox.events.emit('sources');
      noStore(reply);
      return { source: await one(jfox, call, source.key) };
    },
    computer,
  );

  // R14 (spec M8 5.5): one probe, never with an invented query.
  hooks.route(
    app,
    'POST',
    base + '/:id/check',
    async (request, reply): Promise<SourceResponse> => {
      const source = installed(jfox, request);
      body(request);
      const session = hooks.sessionOf(request, reply);
      const call = hooks.inner(app, request, reply, { budget: 2 });
      const current = await call('GET', '/api/v1/sources/' + segment(source.key));
      if (!ok(current)) throw unavailable('the source is not available');
      if (!(await probe(jfox, call, source, session))) jfox.health.checkedWithoutProbe(source.key);
      noStore(reply);
      return { source: toSource(jfox, record(current.json)) };
    },
    computer,
  );

  // R15: human-only visible verification window (milestone M7).
  hooks.route(
    app,
    'POST',
    base + '/:id/verify',
    async (request, reply): Promise<SourceResponse> => {
      const source = installed(jfox, request);
      body(request);
      if (!jfox.capabilities.verificationWindow || !jfox.verifier) {
        throw jfoxError(422, 'UNSUPPORTED', 'no verification window before M7', { details: { reason: 'verification-window' } });
      }
      const session = hooks.sessionOf(request, reply);
      const call = hooks.inner(app, request, reply, { budget: 20 });
      const verificationId = jfox.sessions.getVerificationId(session, source.key, jfox.now());
      const network = record(source.manifest.network);
      const hasConfirmation = network.confirmation !== undefined && network.confirmation !== null;
      const locale = request.headers['x-jfox-locale'];
      const controller = new AbortController();
      const onClose = () => {
        if (!reply.raw.writableEnded) controller.abort();
      };
      reply.raw.once('close', onClose);
      try {
        await jfox.verifier.verify({
          sourceKey: source.key,
          verificationId,
          hasConfirmation,
          language: typeof locale === 'string' ? locale : undefined,
          call,
          signal: controller.signal,
          onVerified: (key) => {
            jfox.recordVerification(key);
            jfox.sessions.clearVerificationId(session, key);
            jfox.invalidate(key);
            jfox.health.ok(key);
          },
        });
      } finally {
        reply.raw.off('close', onClose);
      }
      noStore(reply);
      return { source: await one(jfox, call, source.key) };
    },
    computer,
  );

  // R16: no body.
  hooks.route(
    app,
    'DELETE',
    base + '/:id',
    async (request, reply) => {
      const source = installed(jfox, request);
      const call = hooks.inner(app, request, reply, { budget: 1 });
      const answer = await call('DELETE', '/api/v1/sources/' + segment(source.key), { requestKey: requestKey() });
      jfox.invalidate(source.key);
      if (!ok(answer)) throw writeFailed(jfox, source.key, answer);
      jfox.titles.removeSource(source.key);
      jfox.health.forget(source.key);
      jfox.clearVerification(source.key);
      jfox.reconcile();
      jfox.events.emit('sources');
      return reply.code(204).header('cache-control', 'no-store').send();
    },
    computer,
  );
}

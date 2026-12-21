// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// Covers and stills (spec M8 3.6): stable same-origin addresses in every TitleSummary,
// resolved per session when they are hit, and redirected to upstream's
// /api/v1/media/direct/:authorizationId, which checks the session and fetches the image
// with the plugin's image headers and no cookies.
//
//   R10  GET /api/v1/jfox/covers/:titleId            in-process catalog.presentWork (the one
//                                                    in-process call that creates state)
//   R11  GET /api/v1/jfox/stills/:titleId/:index     one `content` answer per (session, work)
//
// Covers are resolved only for a stored work that has a cover address, so a page of
// covers never turns into a burst of plugin detail calls.
//
// This module does not import 'electron'.
import type { FastifyInstance, FastifyReply } from 'fastify';
import type { ShellHooks } from '../shell-hooks.js';
import { params, query, record, searchCall, segment, textParam, until } from './calls.js';
import { loadDetail, storeContent } from './catalog.js';
import { notFound } from './errors.js';
import type { SourceInfo } from './permissions.js';
import { contentKey, IMAGES_TTL_MS } from './sessions.js';
import type { Jfox } from './service.js';
import { MAX_STILLS } from './titles.js';

const COVER_BACKFILL_TTL_MS = 10 * 60_000;
const COVER_BACKFILL_WAIT_MS = 1_500;

interface CoverCandidate {
  readonly source: string;
  readonly workId: string;
  readonly quality: number;
  readonly rank: number;
  readonly work: Record<string, unknown>;
}

/** Scores a cover URL for resolution and CDN reliability (higher is better). */
export function coverQuality(source: SourceInfo | undefined, coverUrl: string): number {
  if (source?.role === 'metadata') return 5;
  if (/^https?:\/\/fourhoi\.com\//i.test(coverUrl)) return 1;
  if (/\/320x180\//i.test(coverUrl)) return 2;
  if (/\/cover-t\.jpg(?:[?#]|$)/i.test(coverUrl) || /\/s360\//i.test(coverUrl)) return 3;
  return 4;
}

function resolveCandidates(
  titleId: string,
  row: Record<string, unknown>,
  sources: ReadonlyMap<string, SourceInfo>,
  core: Jfox['core'],
  coverWorks: ReadonlyArray<{ readonly source: string; readonly workId: string }>,
): { primary: CoverCandidate[]; candidates: CoverCandidate[]; seenSource: Set<string> } {
  const bestBySource = new Map<string, CoverCandidate>();
  const secondary: CoverCandidate[] = [];
  const seenWork = new Set<string>();
  const seenSource = new Set<string>();
  let nextRank = 0;

  const add = (sourceKey: string, workId: string) => {
    const source = sources.get(sourceKey);
    if (!source?.enabled) return;
    const dedupeKey = sourceKey + '\0' + workId;
    if (seenWork.has(dedupeKey)) return;
    seenWork.add(dedupeKey);
    const work = core.catalog.work(sourceKey, workId) as Record<string, unknown> | undefined;
    if (!work || typeof work.cover !== 'string' || work.cover === '') return;
    seenSource.add(sourceKey);
    const candidate: CoverCandidate = {
      source: sourceKey,
      workId,
      quality: coverQuality(source, work.cover),
      rank: nextRank++,
      work,
    };
    const prev = bestBySource.get(sourceKey);
    if (!prev) {
      bestBySource.set(sourceKey, candidate);
    } else if (candidate.quality > prev.quality) {
      bestBySource.set(sourceKey, candidate);
      secondary.push(prev);
    } else {
      secondary.push(candidate);
    }
  };

  if (typeof row.cover_source === 'string' && typeof row.cover_work_id === 'string') {
    add(row.cover_source, row.cover_work_id);
  }
  for (const ref of coverWorks) add(ref.source, ref.workId);
  void titleId;
  const byQuality = (a: CoverCandidate, b: CoverCandidate) => b.quality - a.quality || a.rank - b.rank;
  const primary = [...bestBySource.values()].sort(byQuality);
  secondary.sort(byQuality);
  return { primary, candidates: [...primary, ...secondary], seenSource };
}

const redirect = (reply: FastifyReply, url: string) => reply.code(307).header('location', url).header('cache-control', 'no-store').send();

export function registerImageRoutes(app: FastifyInstance, hooks: ShellHooks, jfox: Jfox): void {
  const base = '/api/v1/jfox';

  // R10
  hooks.route(
    app,
    'GET',
    base + '/covers/:titleId',
    async (request, reply) => {
      const row = jfox.titles.resolve(textParam(params(request).titleId, 'titleId'));
      if (!row) throw notFound('no cover');
      const rawAttempt = Number(query(request).attempt);
      const attempt = Number.isInteger(rawAttempt) && rawAttempt > 0 ? Math.min(rawAttempt, 10) : 0;
      const sources = jfox.sources();
      const titleId = String(row.id);
      const core = jfox.core;
      let resolved = resolveCandidates(titleId, row, sources, core, jfox.titles.coverWorks(titleId));
      const session = hooks.sessionOf(request, reply);
      const state = jfox.sessions.of(session);

      if (attempt === 0) {
        if (!resolved.candidates.length) throw notFound('no cover');
        const best = resolved.candidates[0]!;
        const cached = state.covers.get(titleId);
        if (cached && jfox.now() - cached.at < IMAGES_TTL_MS && sources.get(cached.source)?.enabled && cached.source === best.source) {
          return redirect(reply, cached.url);
        }
      } else if (resolved.primary.length <= 1 && typeof row.code === 'string' && row.code !== '') {
        const prevSources = new Set(resolved.seenSource);
        const videoMissing = [...sources.values()]
          .filter(
            (source) =>
              source.enabled &&
              source.liveAction &&
              source.role !== 'metadata' &&
              !prevSources.has(source.key) &&
              source.capabilities.has('search') &&
              (jfox.capabilities.browserSources || !source.browserMode),
          )
          .map((source) => source.key);
        const metadataMissing = [...sources.values()]
          .filter(
            (source) =>
              source.enabled &&
              source.liveAction &&
              source.role === 'metadata' &&
              !prevSources.has(source.key) &&
              source.capabilities.has('metadataSearch') &&
              (jfox.capabilities.browserSources || !source.browserMode),
          )
          .map((source) => source.key);
        const lastAttempt = jfox.coverBackfillAt.get(titleId) ?? 0;
        if ((videoMissing.length > 0 || metadataMissing.length > 0) && jfox.now() - lastAttempt >= COVER_BACKFILL_TTL_MS) {
          if (jfox.coverBackfillAt.size > 2048) {
            const oldest = jfox.coverBackfillAt.keys().next().value;
            if (oldest !== undefined) jfox.coverBackfillAt.delete(oldest);
          }
          jfox.coverBackfillAt.set(titleId, jfox.now());
          const code = row.code;
          const backfillTask = (async () => {
            const call = hooks.inner(app, request, reply, { budget: 2 });
            const tasks: Array<Promise<{ items: unknown[] | null }>> = [];
            if (videoMissing.length > 0) {
              tasks.push(searchCall(jfox, call, { query: code, scope: 'all', sources: videoMissing, limit: 5 }, session));
            }
            if (metadataMissing.length > 0) {
              tasks.push(searchCall(jfox, call, { query: code, scope: 'metadata', sources: metadataMissing, limit: 5 }, session));
            }
            const results = await Promise.all(tasks);
            const items = results.flatMap((res) => res.items ?? []);
            if (items.length) jfox.titles.absorb(items, 1);
          })().catch(() => {});
          await until(backfillTask, jfox.now() + COVER_BACKFILL_WAIT_MS, jfox.now);
          const refreshedRow = jfox.titles.resolve(titleId) ?? row;
          resolved = resolveCandidates(titleId, refreshedRow, sources, core, jfox.titles.coverWorks(titleId));
          const discovered = resolved.primary.find((candidate) => !prevSources.has(candidate.source));
          if (discovered) {
            const url = record(record(core.catalog.presentWork(discovered.work, session)).coverAuthorization).directUrl;
            if (typeof url === 'string' && url.startsWith('/api/v1/media/direct/')) {
              return redirect(reply, url + '?attempt=' + attempt);
            }
          }
        }
      }

      const { candidates } = resolved;
      if (!candidates.length) throw notFound('no cover');
      // Only a stored work with a cover address: JFox does not ask the plugin for one on attempt=0.
      const start = attempt % candidates.length;
      for (let offset = 0; offset < candidates.length; offset++) {
        const candidate = candidates[(start + offset) % candidates.length]!;
        const url = record(record(core.catalog.presentWork(candidate.work, session)).coverAuthorization).directUrl;
        if (typeof url !== 'string' || !url.startsWith('/api/v1/media/direct/')) continue;
        if (attempt === 0) {
          state.covers.set(titleId, { at: jfox.now(), source: candidate.source, url });
          return redirect(reply, url);
        }
        return redirect(reply, url + '?attempt=' + attempt);
      }
      throw notFound('no cover address');
    },
    { audience: 'any' },
  );

  // R11
  hooks.route(
    app,
    'GET',
    base + '/stills/:titleId/:index',
    async (request, reply) => {
      const given = params(request);
      const index = Number(textParam(given.index, 'index', 2));
      if (!/^\d{1,2}$/.test(String(given.index)) || index >= MAX_STILLS) throw notFound('no such still');
      const row = jfox.titles.resolve(textParam(given.titleId, 'titleId'));
      const sourceKey = typeof row?.still_source === 'string' ? row.still_source : null;
      const workId = typeof row?.still_work_id === 'string' ? row.still_work_id : null;
      if (!row || !sourceKey || !workId || index >= Number(row.still_count)) throw notFound('no such still');
      const source = jfox.sources().get(sourceKey);
      if (!source?.enabled) throw notFound('the still source is disabled or removed');
      const session = hooks.sessionOf(request, reply);
      const state = jfox.sessions.of(session);
      const key = contentKey(sourceKey, workId);
      let content: { images: readonly string[]; thumbnails: readonly string[] } | undefined = state.contents.get(key);
      if (!content || jfox.now() - (state.contents.get(key)?.at ?? 0) >= IMAGES_TTL_MS) {
        const call = hooks.inner(app, request, reply, { budget: 3 });
        const address = '/api/v1/works/' + segment(sourceKey) + '/' + segment(workId) + '/content';
        const answer = await call('GET', address);
        content = answer.status === 200 ? storeContent(jfox, session, { source: sourceKey, workId }, answer.json) : { images: [], thumbnails: [] };
        // Upstream keeps the images of a detail in memory only: after a restart they are
        // gone until the detail is loaded again.
        const work = jfox.titles.work(sourceKey, workId);
        const capability = source.role === 'metadata' ? 'metadataDetail' : 'detail';
        if (!content.images.length && !content.thumbnails.length && work && (jfox.capabilities.browserSources || !source.browserMode) && source.capabilities.has(capability) && (await loadDetail(jfox, call, session, work, source))) {
          content = state.contents.get(key) ?? content;
        }
      }
      const url = (content.images.length ? content.images : content.thumbnails)[index];
      if (!url) throw notFound('no such still');
      return redirect(reply, url);
    },
    { audience: 'any' },
  );
}

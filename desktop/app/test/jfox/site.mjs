// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// The real backend with three sources of a test's own: a, b and c. What they have is written
// down in `site`, and `upstream` answers for them.
import assert from 'node:assert/strict';
import { sourceInfo } from '../../dist/jfox/permissions.js';
import { jfoxClient } from './client.mjs';
import { startTestBackend } from './harness.mjs';

export const KEYS = ['a', 'b', 'c'];
const MANIFEST = {
  type: 'video',
  category: 'jav',
  capabilities: { search: true, detail: true, feed: true },
  searchFilters: [{ key: 'category' }, { key: 'sort', values: ['recent', 'saved'], default: 'recent' }],
  feeds: [{ key: 'tags', options: [{ key: 'tag', dynamic: true }] }, { key: 'new' }],
};

/** Films are known by their numbers: 101 is JFX-101. */
export const films = (from, to) => Array.from({ length: to - from + 1 }, (_, index) => from + index);
export const codes = (numbers) => numbers.map((n) => 'JFX-' + n);
export const same = (actual, expected, message) => assert.deepEqual([...actual].sort(), [...expected].sort(), message);

/** `now`: the clock of the backend. */
export async function startSite({ mock, now }) {
  /** What the sources were asked for, except their lists of genres. A test empties it between its requests. */
  const asked = [];
  const site = {
    finds: {}, // word → source → the films a search for it finds
    pages: {}, // 'source address' → the films on a page about somebody or something, or in a feed
    genres: {}, // source → its pages of genres: [address, label]
    details: {}, // 'source work' → what the details of a film say beyond its place in a list
    titles: {}, // film → its name
    fails: {}, // 'source address' → the code of the error instead of the page
    holds: {}, // 'source address' or 'source genres' → a promise the answer waits for
    cursors: new Map(),
  };
  const t = await startTestBackend({ mock, jfox: { now } });
  const { jfox } = t.backend;
  const sources = new Map(KEYS.map((source, order) => [source, sourceInfo({ source, version: '1.0.0', enabled: true, manifest: MANIFEST }, order)]));
  jfox.sources = () => sources;
  const { app } = t.backend.core;
  const inject = app.inject.bind(app);
  app.inject = async (options) => (/^\/api\/v1\/(search|works|sources)\b/.test(options.url) ? upstream(options) : inject(options));

  const answer = (statusCode, json) => ({ statusCode, payload: JSON.stringify(json) });
  const failure = (statusCode, code) => answer(statusCode, { error: { code, causeCategory: 'source', message: code } });
  const item = (source, n) => ({ source, workId: 'w' + n, workCode: 'JFX-' + n, title: site.titles[n] ?? 'Film ' + n, mediaKind: 'video' });

  /** A page of `items`. As upstream has it, a cursor goes on with the request it was given for and with no other. */
  function paged({ cursor, limit, ...rest }, items) {
    const request = JSON.stringify([rest, limit]);
    const kept = cursor === undefined ? { request, items: items() } : site.cursors.get(cursor);
    if (kept?.request !== request) return failure(400, 'BAD_REQUEST');
    const later = kept.items.slice(Number(limit));
    const nextCursor = later.length ? 'cursor-' + site.cursors.size : null;
    if (nextCursor) site.cursors.set(nextCursor, { request, items: later });
    return answer(200, { items: kept.items.slice(0, Number(limit)), page: { limit: Number(limit), nextCursor }, sources: [] });
  }

  /** Answers an inner call of the backend, and notes in `asked` whom it asks for what. */
  async function upstream({ method, url, payload }) {
    const { pathname, searchParams } = new URL(url, 'http://upstream.test');
    const note = (...parts) => asked.push(parts.filter(Boolean).join(' '));
    const pageOf = async (source, address, request) => {
      const at = source + ' ' + address;
      await site.holds[at];
      if (site.fails[at]) return failure(502, site.fails[at]);
      return site.pages[at] ? paged(request, () => site.pages[at].map((n) => item(source, n))) : failure(404, 'NOT_FOUND');
    };
    if (pathname === '/api/v1/search') {
      const request = JSON.parse(payload);
      const { query, keywords = [query], source, sources = [source], filters = {}, cursor } = request;
      note(sources.join(), filters.category ?? keywords.join(' | '), filters.sort, cursor && 'more');
      if (filters.category) return pageOf(source, filters.category, request);
      const found = (key) => [...new Set(keywords.flatMap((word) => site.finds[word]?.[key] ?? []))];
      return paged(request, () => sources.flatMap((key) => found(key).map((n) => item(key, n))));
    }
    if (pathname === '/api/v1/works') {
      const request = Object.fromEntries(searchParams);
      const address = request.filters ? JSON.parse(request.filters).tag : request.feed;
      note(request.source, address, request.cursor && 'more');
      return pageOf(request.source, address, request);
    }
    const [, source, work] = pathname.match(/^\/api\/v1\/(?:works|sources)\/([^/]+)\/([^/]+)$/) ?? [];
    if (work === 'filter-options') {
      await site.holds[source + ' genres'];
      return answer(200, { items: (site.genres[source] ?? []).map(([value, label]) => ({ value, label })) });
    }
    assert.ok(method === 'GET' && work, 'an unexpected call: ' + method + ' ' + url);
    note(source, 'details of', work);
    return answer(200, { ...item(source, Number(work.slice(1))), ...site.details[source + ' ' + work] });
  }

  return {
    api: jfoxClient(t.origin, t.gate),
    jfox,
    site,
    asked,
    item,
    /** The store learns that a source shows a page under these names. */
    page: (kind, source, category, ...labels) => jfox.entities.recordTaxonomyBatch(labels.map((label) => ({ kind, label, source, category }))),
    stop: () => t.stop(),
  };
}

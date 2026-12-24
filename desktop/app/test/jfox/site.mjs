// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// The real backend with three sources of a test's own: a, b and c. What they have is written
// down in `site`, and `upstream` answers for them.
import assert from 'node:assert/strict';
import { sourceInfo } from '../../dist/jfox/permissions.js';
import { jfoxClient } from './client.mjs';
import { startTestBackend } from './harness.mjs';

export const KEYS = ['a', 'b', 'c'];
/** What a request for these at each source looks like in `asked`. */
export const atEach = (...words) => words.flatMap((word) => KEYS.map((source) => source + ' ' + word));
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

/** `now`: the clock of the backend. `translated`: the sources that have everything in the language of the interface. */
export async function startSite({ mock, now, translated = [] }) {
  /** What the sources were asked for, except their lists of genres. A test empties it between its requests. */
  const asked = [];
  const site = {
    finds: {}, // word → source → the films a search for it finds
    pages: {}, // 'source address' → the films on a page about somebody or something, or in a feed
    genres: {}, // source, or 'source language' → its pages of genres: [address, label]
    details: {}, // 'source work' → what the details of a film say beyond its place in a list
    titles: {}, // film → its name
    facts: {}, // film → what a list says of it beyond its name
    fails: {}, // 'source address' or 'source word' → the code of the error instead of an answer
    cuts: {}, // the same → the code of the error after half of a page
    holds: {}, // the same, or 'source genres' → a promise the answer waits for
    language: undefined,
    cursors: new Map(),
  };
  const t = await startTestBackend({ mock, jfox: { now } });
  const { jfox } = t.backend;
  const manifestOf = (source) => (translated.includes(source) ? { ...MANIFEST, settings: [{ key: 'language' }] } : MANIFEST);
  const sources = new Map(KEYS.map((source, order) => [source, sourceInfo({ source, version: '1.0.0', enabled: true, manifest: manifestOf(source) }, order)]));
  jfox.sources = () => sources;
  if (translated.length) {
    // As upstream does it: when the language of a source changes, no cursor is known any more.
    jfox.syncLocale = async (language) => {
      if (!language || language === site.language) return;
      site.language = language;
      site.cursors.clear();
    };
  }
  const { app } = t.backend.core;
  const inject = app.inject.bind(app);
  app.inject = async (options) => (/^\/api\/v1\/(search|works|sources)\b/.test(options.url) ? upstream(options) : inject(options));

  const answer = (statusCode, json) => ({ statusCode, payload: JSON.stringify(json) });
  const failure = (statusCode, code) => answer(statusCode, { error: { code, causeCategory: 'source', message: code } });
  const item = (source, n) => ({ source, workId: 'w' + n, workCode: 'JFX-' + n, title: site.titles[n] ?? 'Film ' + n, mediaKind: 'video', ...site.facts[n] });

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
    const listOf = async (source, what, request, numbers) => {
      const at = source + ' ' + what;
      const { language } = site;
      await site.holds[at];
      // Whoever sets a source up anew cuts off what it is doing.
      if (translated.includes(source) && site.language !== language) return failure(499, 'CANCELLED');
      if (site.fails[at]) return failure(502, site.fails[at]);
      if (!numbers) return failure(404, 'NOT_FOUND');
      if (!site.cuts[at]) return paged(request, () => numbers.map((n) => item(source, n)));
      const half = numbers.slice(0, Number(request.limit) / 2).map((n) => item(source, n));
      return answer(200, { items: half, page: { limit: Number(request.limit), nextCursor: null }, sources: [{ source, status: 'error', code: site.cuts[at] }] });
    };
    if (pathname === '/api/v1/search') {
      const request = JSON.parse(payload);
      const { query, source, filters = {}, cursor } = request;
      const what = filters.category ?? query;
      note(source, what, filters.sort, cursor && 'more');
      return listOf(source, what, request, filters.category ? site.pages[source + ' ' + what] : (site.finds[what]?.[source] ?? []));
    }
    if (pathname === '/api/v1/works') {
      const request = Object.fromEntries(searchParams);
      const address = request.filters ? JSON.parse(request.filters).tag : request.feed;
      note(request.source, address, request.cursor && 'more');
      return listOf(request.source, address, request, site.pages[request.source + ' ' + address]);
    }
    const [, source, work] = pathname.match(/^\/api\/v1\/(?:works|sources)\/([^/]+)\/([^/]+)$/) ?? [];
    if (work === 'filter-options') {
      await site.holds[source + ' genres'];
      if (site.fails[source + ' genres']) return failure(502, site.fails[source + ' genres']);
      return answer(200, { items: (site.genres[source + ' ' + site.language] ?? site.genres[source] ?? []).map(([value, label]) => ({ value, label })) });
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

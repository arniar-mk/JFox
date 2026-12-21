// Milestone M8, day 1: how upstream classifies a site's human check met on a JSON call.
//
// The mock's flag challengeApi makes every /api/* request on the mock site answer the
// recognised challenge page (403, cf-mitigated: challenge, "Just a moment..."), which is
// what a JSON API behind such a check sends. JFox's routes map upstream's answer to
// needs-verification (spec M8 2.2, R14); this file proves what that answer is, through
// the core's own HTTP API on route P: 409 CLOUDFLARE for a feed and for media choices,
// and 200 again once the site lets the visitor through.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { apiClient, createCore, installFromRepository, makeDirs, mockRequests, routeP, runtimeLabel, startMock } from './helpers.mjs';

describe(`a site's human check on the JSON API is CLOUDFLARE (${runtimeLabel})`, () => {
  let mock, dirs, core, api;

  before(async () => {
    mock = await startMock();
    dirs = makeDirs('challenge-api');
    core = await createCore({ dataDir: dirs.dataDir, keyDir: dirs.keyDir, network: routeP(mock) });
    api = apiClient((await core.listen()).origin);
    await installFromRepository(api, mock, 'jfoxmock');
  });
  after(async () => {
    await core?.close();
    await mock?.close();
    dirs?.remove();
  });

  test('without the flag the feed and the media choices answer', async () => {
    const feed = await api.get('/api/v1/works?source=jfoxmock&feed=latest');
    assert.equal(feed.status, 200);
    assert.equal(feed.json.items[0].workCode, 'MOCK-101');
    const chapters = await api.get('/api/v1/works/jfoxmock/m101/chapters');
    assert.deepEqual(chapters.json.items.map((item) => item.chapterId), ['_']);
    assert.equal((await api.get('/api/v1/works/jfoxmock/m101/media-choices/_')).status, 200);
  });

  test('with challengeApi on: GET /works?source=jfoxmock&feed=latest and media-choices answer 409 CLOUDFLARE', async () => {
    await mock.control('POST', '/state', { challengeApi: true });
    const since = (await mock.control('GET', '/log?since=999999999')).lastSeq;
    const feed = await api.get('/api/v1/works?source=jfoxmock&feed=latest');
    assert.deepEqual([feed.status, feed.error?.code, feed.error?.causeCategory], [409, 'CLOUDFLARE', 'source']);
    assert.equal(feed.error.details.status, 403);
    const choices = await api.get('/api/v1/works/jfoxmock/m101/media-choices/_');
    assert.deepEqual([choices.status, choices.error?.code, choices.error?.causeCategory], [409, 'CLOUDFLARE', 'source']);
    // What the mock saw: the challenge page, on its API, nothing else.
    const seen = (await mockRequests(mock, '&since=' + since)).filter((row) => row.host === 'site.jfox-mock.test');
    assert.ok(seen.length >= 2);
    assert.ok(seen.every((row) => row.status === 403 && row.case === '9-challenge-api'), JSON.stringify(seen.map((row) => [row.path, row.status, row.case])));
  });

  test('a search that meets it reports CLOUDFLARE for the source in details.sources', async () => {
    const search = await api.post('/api/v1/search', { query: 'MOCK-102', scope: 'all', limit: 20, sources: ['jfoxmock'] });
    assert.deepEqual([search.status, search.error?.code], [409, 'CLOUDFLARE']);
    assert.deepEqual(search.error.details.sources.map((row) => [row.source, row.status, row.code]), [['jfoxmock', 'error', 'CLOUDFLARE']]);
  });

  test('the site lets the visitor through again: both answer 200', async () => {
    await mock.control('POST', '/state', { challengeApi: false });
    assert.equal((await api.get('/api/v1/works?source=jfoxmock&feed=latest')).status, 200);
    assert.equal((await api.get('/api/v1/works/jfoxmock/m101/media-choices/_')).status, 200);
  });
});

// The catalogue routes R1-R7 against the mock source on route P (spec M8 2.3, 3): first
// run, discovery, summaries, title lookup and detail refresh, the features deltas, the
// vocabulary and live search with per-word hits and the word cache. The tests build on
// each other and run in order.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { installFromMock, jfoxClient, lastSeq, mockRequests, refused } from './client.mjs';
import { startTestBackend } from './harness.mjs';

describe('catalogue routes R1-R7', () => {
  let t, api, jfox;
  const inner = () => t.backend.hooks.innerCalls();
  const health = (source) => jfox.health.get(source);
  const searches = async (since) => (await mockRequests(t.mock, since, 'site.jfox-mock.test')).filter((row) => row.path.startsWith('/api/search'));

  before(async () => {
    t = await startTestBackend();
    api = jfoxClient(t.origin, t.gate);
    jfox = t.backend.jfox;
  });
  after(() => t?.stop());

  test('R1: the catalogue says what this backend offers', async () => {
    const catalog = await api.get('/api/v1/jfox/catalog');
    assert.equal(catalog.status, 200);
    assert.equal(catalog.headers.get('cache-control'), 'no-store');
    assert.deepEqual(catalog.json, { kinds: ['live-action'], client: 'computer', capabilities: { browserSources: false, verificationWindow: false, subtitles: true, subtitleSync: false, phoneAccess: false } });
  });

  test('first run: nothing installed, nothing answered, nothing sent anywhere (spec M8 3.10)', async () => {
    const before = await lastSeq(t.mock);
    assert.deepEqual((await api.get('/api/v1/jfox/home?kind=live-action')).json, { latest: [], chart: [] });
    assert.deepEqual((await api.get('/api/v1/jfox/catalog/features?kind=live-action')).json, { revision: 0, kind: 'live-action', mode: 'full', titles: [] });
    assert.deepEqual((await api.post('/api/v1/jfox/titles/search', { tokens: [{ type: 'keyword', value: 'カラーバー' }] })).json, { titles: [], total: 0 });
    assert.deepEqual((await api.get('/api/v1/jfox/titles/MOCK-101')).json, { title: null });
    refused(await api.get('/api/v1/jfox/titles/MOCK-101/streams'), 404, 'NOT_FOUND');
    assert.deepEqual(await mockRequests(t.mock, before), []);
  });

  test('bad input answers 400 BAD_REQUEST', async () => {
    refused(await api.get('/api/v1/jfox/home'), 400, 'BAD_REQUEST');
    refused(await api.get('/api/v1/jfox/catalog/features?kind=comic'), 400, 'BAD_REQUEST');
    refused(await api.get('/api/v1/jfox/catalog/features?kind=live-action&since=-1'), 400, 'BAD_REQUEST');
    refused(await api.get('/api/v1/jfox/catalog/vocabulary?kind=live-action&since=x'), 400, 'BAD_REQUEST');
    refused(await api.post('/api/v1/jfox/titles/summaries', { ids: [] }), 400, 'BAD_REQUEST');
    refused(await api.post('/api/v1/jfox/titles/summaries', { ids: Array.from({ length: 2001 }, (_, n) => 'X-' + n) }), 400, 'BAD_REQUEST');
    refused(await api.post('/api/v1/jfox/titles/summaries', { ids: ['x'.repeat(513)] }), 400, 'BAD_REQUEST');
    refused(await api.post('/api/v1/jfox/titles/search', { tokens: [{ type: 'keyword' }] }), 400, 'BAD_REQUEST');
    refused(await api.get('/api/v1/jfox/titles/' + 'x'.repeat(513)), 400, 'BAD_REQUEST');
  });

  test('R4 answers empty when every feed fails, and that answer (never a cached one) sets the health of each feed source', async () => {
    await installFromMock(api, t.mock, ['jfoxmock', 'jfoxmock-meta', 'jfoxmock-min015']);
    await t.mock.control('POST', '/state', { challengeApi: true });
    const topics = [];
    const stop = jfox.events.listen((topic) => topics.push(topic));
    const failing = await api.get('/api/v1/jfox/home?kind=live-action');
    stop();
    assert.deepEqual([failing.status, failing.json], [200, { latest: [], chart: [] }]);
    // Upstream caches discovery only when it has shelves: this answer is this request's own.
    assert.deepEqual([health('jfoxmock').health, health('jfoxmock-min015').health], ['needs-verification', 'needs-verification']);
    assert.ok(topics.includes('sources'), 'Sources hears of it');
    // A title nothing knows yet, while every source asks for verification: R6 says so.
    refused(await api.get('/api/v1/jfox/titles/MOCK-106'), 409, 'VERIFICATION_REQUIRED');
    await t.mock.control('POST', '/state', { challengeApi: false });
    const checked = await api.post('/api/v1/jfox/sources/jfoxmock/check', {});
    assert.equal(checked.json.source.health, 'ok');
    // An answer with shelves is cached by upstream, statuses included: it never sets health.
    assert.equal((await api.get('/api/v1/jfox/home?kind=live-action')).json.latest.length > 0, true);
    await t.mock.control('POST', '/state', { challengeApi: true });
    await api.get('/api/v1/jfox/home?kind=live-action');
    assert.equal(health('jfoxmock').health, 'ok', 'a replayed discovery status is never a health observation');
    await t.mock.control('POST', '/state', { challengeApi: false });
    await api.post('/api/v1/jfox/sources/jfoxmock-min015/check', {});
  });

  test('R4: the sources\' latest, absorbed as titles, each once, in shelf order', async () => {
    // A source write clears upstream's discovery memory; this one makes it answer afresh.
    await api.post('/api/v1/jfox/sources/jfoxmock/enabled', { enabled: true });
    const calls = inner();
    const home = await api.get('/api/v1/jfox/home?kind=live-action');
    assert.equal(inner() - calls, 1);
    assert.equal(home.headers.get('cache-control'), 'no-store');
    assert.deepEqual(home.json.chart, []);
    assert.deepEqual(home.json.latest.map((title) => title.id), ['MOCK-101', 'MOCK-102', 'MOCK-103', 'MOCK-104', 'MOCK-105']);
    assert.deepEqual(home.json.latest[0], {
      id: 'MOCK-101',
      kind: 'live-action',
      code: 'MOCK-101',
      name: { ja: 'カラーバーの午後' },
      cast: [],
      series: null,
      releaseDate: '2026-01-10',
      runtimeMinutes: 1,
      cover: { palette: null, imageUrl: '/api/v1/jfox/covers/MOCK-101' },
      subtitles: null,
      episodeCount: null,
      coverage: null,
    });
    assert.deepEqual((await api.get('/api/v1/jfox/home?kind=animation')).json, { latest: [], chart: [] });
    // Both feed sources listed m101: one title, two works.
    assert.deepEqual(jfox.store.all("SELECT source FROM works WHERE title_id = 'MOCK-101' ORDER BY source").map((row) => row.source), ['jfoxmock', 'jfoxmock-min015']);
  });

  test('R5: summaries in the order asked; codes as typed resolve; unknown ids are left out', async () => {
    const answer = await api.post('/api/v1/jfox/titles/summaries', { ids: ['mock102', 'no-such-title', 'MOCK-00101'] });
    assert.equal(answer.status, 200);
    assert.deepEqual(answer.json.titles.map((title) => title.id), ['MOCK-102', 'MOCK-101']);
  });

  test('R6: a known title gets its details from the sources that declare them, with their stills; min015 is never asked', async () => {
    const calls = inner();
    const since = await lastSeq(t.mock);
    const min015 = health('jfoxmock-min015');
    const answer = await api.get('/api/v1/jfox/titles/mock101');
    assert.equal(answer.status, 200);
    const title = answer.json.title;
    assert.equal(title.id, 'MOCK-101', 'the answered id is the canonical one');
    assert.deepEqual(
      { cast: title.cast, series: title.series, studio: title.studio, director: title.director, genres: title.genres, stills: title.stills.length, episodes: title.episodes },
      { cast: ['試験 花子', '模擬 太郎'], series: 'テストパターン・シリーズ', studio: 'JFox Mock Pictures', director: '見本 一郎', genres: ['テスト映像', 'カラーバー'], stills: 3, episodes: [] },
    );
    assert.equal(title.stills[2].imageUrl, '/api/v1/jfox/stills/MOCK-101/2');
    // Its works are jfoxmock and min015 (both feeds listed it); min015 declares no detail.
    assert.equal(inner() - calls, 2, 'one detail and its content');
    const details = (await mockRequests(t.mock, since, 'site.jfox-mock.test')).filter((row) => row.path === '/api/title/m101');
    assert.equal(details.length, 1);
    assert.deepEqual(health('jfoxmock-min015'), min015, 'min015 was asked nothing, so nothing was observed');
    // Fresh details are not loaded again.
    const again = inner();
    assert.equal((await api.get('/api/v1/jfox/titles/MOCK-101')).json.title.id, 'MOCK-101');
    assert.equal(inner() - again, 0);
  });

  test('identity: a search brings the metadata source\'s MOCK-101; it joins the same title, and its detail is asked next', async () => {
    await api.post('/api/v1/jfox/titles/search', { tokens: [{ type: 'code', value: 'MOCK-101' }] });
    assert.deepEqual(jfox.store.all("SELECT source FROM works WHERE title_id = 'MOCK-101' ORDER BY source").map((row) => row.source), ['jfoxmock', 'jfoxmock-meta', 'jfoxmock-min015']);
    const calls = inner();
    const title = (await api.get('/api/v1/jfox/titles/MOCK-101')).json.title;
    assert.equal(inner() - calls, 2, 'the metadata detail and its content');
    assert.equal(health('jfoxmock-meta').health, 'ok');
    assert.equal(title.stills.length, 3);
    assert.equal(jfox.store.get("SELECT still_source FROM titles WHERE id = 'MOCK-101'").still_source, 'jfoxmock-meta', 'metadata first');
  });

  test('R6: an unknown code is looked up on the sources (one call per scope, limit 5); an unknown id is null', async () => {
    const calls = inner();
    const answer = await api.get('/api/v1/jfox/titles/mock-109');
    assert.equal(answer.json.title.id, 'MOCK-109');
    assert.equal(answer.json.title.name.ja, 'リファラーを忘れずに');
    assert.equal(inner() - calls, 6, '2 searches, 2 details, 2 contents');
    const none = inner();
    assert.deepEqual((await api.get('/api/v1/jfox/titles/no-such-title')).json, { title: null });
    assert.equal(inner() - none, 0, 'not a code: no lookup');
    assert.deepEqual((await api.get('/api/v1/jfox/titles/ZZZ-999')).json, { title: null });
    assert.equal(inner() - none, 2);
  });

  test('R2: full, unchanged and changes from the change log; full again for a since the log no longer covers', async () => {
    const full = (await api.get('/api/v1/jfox/catalog/features?kind=live-action')).json;
    assert.equal(full.mode, 'full');
    assert.deepEqual(full.titles.map((title) => title.id).sort(), ['MOCK-101', 'MOCK-102', 'MOCK-103', 'MOCK-104', 'MOCK-105', 'MOCK-109']);
    assert.deepEqual(full.titles.find((title) => title.id === 'MOCK-101'), {
      id: 'MOCK-101',
      cast: ['試験 花子', '模擬 太郎'],
      series: 'テストパターン・シリーズ',
      studio: 'JFox Mock Pictures',
      director: '見本 一郎',
      genres: ['テスト映像', 'カラーバー'],
      releaseDate: '2026-01-10',
      hasSubtitles: false,
    });
    assert.deepEqual((await api.get('/api/v1/jfox/catalog/features?kind=live-action&since=' + full.revision)).json, { revision: full.revision, kind: 'live-action', mode: 'unchanged' });
    await api.get('/api/v1/jfox/titles/MOCK-102');
    const changes = (await api.get('/api/v1/jfox/catalog/features?kind=live-action&since=' + full.revision)).json;
    assert.equal(changes.mode, 'changes');
    assert.ok(changes.revision > full.revision);
    assert.deepEqual(changes.upserted.map((title) => title.id), ['MOCK-102']);
    assert.deepEqual(changes.upserted[0].cast, ['試験 花子']);
    assert.deepEqual(changes.removed, []);
    // Pruning raised changes_from past the asked revision: the whole pool again.
    const kept = jfox.store.meta('changes_from');
    jfox.store.setMeta('changes_from', String(full.revision + 1));
    assert.equal((await api.get('/api/v1/jfox/catalog/features?kind=live-action&since=' + full.revision)).json.mode, 'full');
    jfox.store.setMeta('changes_from', kept);
    assert.equal((await api.get('/api/v1/jfox/catalog/features?kind=live-action&since=99999')).json.mode, 'full', 'a revision from the future');
  });

  test('R3: the vocabulary of the pool, sorted; unchanged at the same revision', async () => {
    const vocabulary = (await api.get('/api/v1/jfox/catalog/vocabulary?kind=live-action')).json;
    assert.equal(vocabulary.unchanged, false);
    assert.deepEqual(vocabulary.people, ['模擬 太郎', '試験 花子']);
    assert.deepEqual(vocabulary.series, ['テストパターン・シリーズ', '配信テスト']);
    assert.deepEqual(vocabulary.directors, ['見本 一郎', '見本 二葉']);
    assert.deepEqual(vocabulary.studios, ['JFox Mock Pictures']);
    assert.deepEqual(vocabulary.codeLabels, ['MOCK']);
    assert.deepEqual(vocabulary.kinds, ['live-action']);
    assert.deepEqual((await api.get('/api/v1/jfox/catalog/vocabulary?kind=live-action&since=' + vocabulary.revision)).json, { revision: vocabulary.revision, unchanged: true });
  });

  test('R7: a code in another spelling finds exactly that title; negated, it is absent; paging adds up', async () => {
    const one = await api.post('/api/v1/jfox/titles/search', { tokens: [{ type: 'code', value: 'mock00103' }] });
    assert.deepEqual([one.status, one.json.total, one.json.titles.map((title) => title.id)], [200, 1, ['MOCK-103']]);
    const without = (await api.post('/api/v1/jfox/titles/search', { tokens: [{ type: 'code', value: 'MOCK-103', negated: true }] })).json;
    assert.ok(!without.titles.some((title) => title.id === 'MOCK-103'));
    const total = (await api.post('/api/v1/jfox/titles/search', { tokens: [], limit: 0 })).json;
    assert.deepEqual(total.titles, []);
    const first = (await api.post('/api/v1/jfox/titles/search', { tokens: [], limit: 4 })).json;
    const rest = (await api.post('/api/v1/jfox/titles/search', { tokens: [], offset: 4 })).json;
    assert.equal(first.titles.length + rest.titles.length, total.total);
  });

  test('R7: one live search per word and scope, each word with its own hits; a second identical search asks nobody', async () => {
    const calls = inner();
    const since = await lastSeq(t.mock);
    const tokens = [{ type: 'keyword', value: 'カラーバー' }, { type: 'keyword', value: 'ビープ' }];
    const answer = await api.post('/api/v1/jfox/titles/search', { tokens });
    assert.equal(answer.status, 200);
    assert.equal(answer.json.total, 0, 'no title has both words');
    assert.equal(inner() - calls, 4, 'two words, two scopes');
    const hitsOf = (word) => [...jfox.words.entries()].find(([key]) => key.endsWith('\n' + word))?.[1].hits;
    assert.deepEqual(hitsOf('カラーバー'), ['MOCK-101']);
    assert.deepEqual(hitsOf('ビープ'), ['MOCK-102']);
    const asked = await searches(since);
    assert.equal(asked.length, 4, 'one page per (source, word)');
    const repeat = await lastSeq(t.mock);
    const again = inner();
    assert.equal((await api.post('/api/v1/jfox/titles/search', { tokens })).status, 200);
    assert.equal(inner() - again, 0);
    assert.deepEqual(await searches(repeat), [], 'the word cache: no new /api/search at the mock');
    // Each word alone finds its own title.
    assert.deepEqual((await api.post('/api/v1/jfox/titles/search', { tokens: [tokens[1]] })).json.titles.map((title) => title.id), ['MOCK-102']);
  });

  test('R7: a person token matches the cast, or the word\'s hits where the cast is unknown', async () => {
    const answer = (await api.post('/api/v1/jfox/titles/search', { tokens: [{ type: 'person', value: '架空 みどり' }] })).json;
    // The live search found MOCK-107, 108 and 110 (and TEST-202); their list items carry no cast.
    assert.deepEqual(answer.titles.map((title) => title.id), ['TEST-202', 'MOCK-110', 'MOCK-108', 'MOCK-107']);
    for (const title of answer.titles) assert.ok(title.cast.length === 0 || title.cast.includes('架空 みどり'), title.id);
  });

  test('R7: an unwanted person is searched live too, and no title the search found for that name is answered', async () => {
    const calls = inner();
    const answer = await api.post('/api/v1/jfox/titles/search', { tokens: [{ type: 'person', value: '模擬 太郎', negated: true }] });
    assert.equal(answer.status, 200);
    assert.equal(inner() - calls, 2, 'one word, two scopes');
    // The mock's cast (tools/mock-source/src/catalog.mjs): 模擬 太郎 is in MOCK-101, 103, 106, 108 and TEST-201.
    const ids = answer.json.titles.map((title) => title.id);
    for (const id of ['MOCK-101', 'MOCK-103', 'MOCK-106', 'MOCK-108', 'TEST-201']) assert.ok(!ids.includes(id), id + ' stars 模擬 太郎: ' + ids.join(', '));
    assert.ok(ids.includes('MOCK-110') && ids.includes('MOCK-104'), ids.join(', '));
  });

  test('R7: the budget: eight words at most, 16 inner calls; plugin pages per (source, word) at most 4', async () => {
    const words = ['語1', '語2', '語3', '語4', '語5', '語6', '語7', '語8', '語9'];
    const calls = inner();
    const since = await lastSeq(t.mock);
    const answer = await api.post('/api/v1/jfox/titles/search', { tokens: words.map((value) => ({ type: 'keyword', value })) });
    assert.deepEqual([answer.status, answer.json.total], [200, 0], 'the sources answered: nothing matches, no error');
    assert.equal(inner() - calls, 16);
    const asked = await searches(since);
    assert.equal(asked.length, 16, 'one page each: nothing found');
    assert.ok(!asked.some((row) => decodeURIComponent(row.path).includes('語9')));
  });

  test('R7: needs-verification when every word failed and the index has no match (spec M8 2.2)', async () => {
    await t.mock.control('POST', '/state', { challengeApi: true });
    try {
      refused(await api.post('/api/v1/jfox/titles/search', { tokens: [{ type: 'keyword', value: 'まだない語' }] }), 409, 'VERIFICATION_REQUIRED');
      assert.equal(health('jfoxmock').health, 'needs-verification');
      assert.equal(health('jfoxmock-meta').health, 'needs-verification');
      // The index still answers what it has.
      const known = await api.post('/api/v1/jfox/titles/search', { tokens: [{ type: 'keyword', value: 'カラーバーの午後' }] });
      assert.deepEqual([known.status, known.json.titles.map((title) => title.id)], [200, ['MOCK-101']]);
    } finally {
      await t.mock.control('POST', '/state', { challengeApi: false });
    }
  });

  test('R6b & R4b: exposes transient relatedTitles without polluting TitleStore, absorbs on similar/more, and drains shelves', async () => {
    jfox.core.catalog.persistWork('jfoxmock', {
      id: 'm102',
      title: 'MOCK-102 with related',
      related: [
        { id: 'rel-888', workCode: 'REL-888', title: 'REL-888 相关测试', cover: 'https://site.jfox-mock.test/cover.jpg', duration: '1:45:00' },
      ],
    });
    const detail = (await api.get('/api/v1/jfox/titles/MOCK-102')).json.title;
    const rel = detail.relatedTitles?.find((item) => item.id === 'REL-888');
    assert.ok(rel, 'transient relatedTitles contains REL-888');
    assert.equal(rel.runtimeMinutes, 105);
    assert.ok(rel.cover?.imageUrl?.startsWith('/api/v1/media/direct/'));
    assert.equal(jfox.titles.resolve('REL-888'), undefined, 'R6 never absorbs related items into TitleStore');

    const more1 = await api.post('/api/v1/jfox/titles/MOCK-102/similar/more', { exclude: ['MOCK-101'], limit: 6 });
    assert.equal(more1.status, 200);
    assert.ok(more1.json.items.some((item) => item.title.id === 'REL-888' && item.match?.kind === 'related'));
    assert.ok(jfox.titles.resolve('REL-888'), 'similar/more absorbs related items on demand');

    const shelves = (await api.get('/api/v1/jfox/home/shelves?kind=live-action')).json;
    const cursor = shelves.shelves.find((s) => s.nextCursor)?.nextCursor;
    if (cursor) {
      const next = await api.get('/api/v1/jfox/home?kind=live-action&cursor=' + encodeURIComponent(cursor));
      assert.equal(next.status, 200);
      assert.ok(Array.isArray(next.json.latest));
    }
  });

  test('R4c: a list goes on after upstream has dropped its cursor, past what was shown', async () => {
    const more = async (cursor) => {
      const answer = await api.get('/api/v1/jfox/home?kind=live-action&cursor=' + encodeURIComponent(cursor));
      assert.equal(answer.status, 200, JSON.stringify(answer.json));
      return answer.json;
    };
    const first = (await api.get('/api/v1/jfox/home?kind=live-action&feed=latest')).json;
    const shown = first.latest.map((title) => title.id);
    assert.equal(typeof first.nextCursor, 'string');
    // As after ten minutes: upstream answers 400 for the cursors it gave.
    assert.ok(jfox.core.catalog.catalogCursors.size > 0);
    jfox.core.catalog.catalogCursors.clear();
    const healthBefore = health('jfoxmock').health;
    const second = await more(first.nextCursor);
    assert.ok(second.latest.length > 0, 'the next titles come all the same');
    assert.ok(second.latest.every((title) => !shown.includes(title.id)), 'none of them again');
    assert.equal(health('jfoxmock').health, healthBefore, "a lost cursor is not the source's failure");
    // The cursor of Home itself is good for hours.
    const { expiresAt } = jfox.homeCursors.get(first.nextCursor) ?? { expiresAt: Infinity };
    assert.ok(expiresAt - Date.now() > 5 * 60 * 60_000);
  });

  test('orphans: a removed source takes its works; titles left without works leave the pool and the features list them as removed', async () => {
    const before = (await api.get('/api/v1/jfox/catalog/features?kind=live-action')).json.revision;
    for (const id of ['jfoxmock', 'jfoxmock-min015']) assert.equal((await api.delete('/api/v1/jfox/sources/' + id)).status, 204);
    const changes = (await api.get('/api/v1/jfox/catalog/features?kind=live-action&since=' + before)).json;
    assert.equal(changes.mode, 'changes');
    assert.ok(changes.removed.includes('MOCK-104'), JSON.stringify(changes));
    // MOCK-101 keeps its metadata work.
    assert.ok(!changes.removed.includes('MOCK-101'));
    // An orphan is still named, with what it last said.
    assert.deepEqual((await api.post('/api/v1/jfox/titles/summaries', { ids: ['MOCK-104'] })).json.titles.map((title) => [title.id, title.name.ja]), [['MOCK-104', '白い四角が光るとき']]);
    assert.ok(!(await api.post('/api/v1/jfox/titles/search', { tokens: [] })).json.titles.some((title) => title.id === 'MOCK-104'));
    // Opened, an orphan with a code is looked up again: the metadata source still has it.
    const calls = inner();
    const reopened = (await api.get('/api/v1/jfox/titles/MOCK-104')).json.title;
    assert.equal(reopened.id, 'MOCK-104');
    assert.ok(inner() - calls >= 1);
    assert.deepEqual(jfox.store.all("SELECT source FROM works WHERE title_id = 'MOCK-104'").map((row) => row.source), ['jfoxmock-meta']);
    assert.ok((await api.post('/api/v1/jfox/titles/search', { tokens: [] })).json.titles.some((title) => title.id === 'MOCK-104'), 'back in the pool');
  });
});

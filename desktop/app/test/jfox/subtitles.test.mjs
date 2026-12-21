// M9 local subtitle library routes (R28-R33): import, bilingual merge, search, R7 filters, sync, and remove.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { installFromMock, jfoxClient } from './client.mjs';
import { startTestBackend } from './harness.mjs';

const ZH_SRT = `1
00:00:01,000 --> 00:00:04,000
你好，世界。

2
00:00:10,000 --> 00:00:14,000
下雨了，我们回去吧。
`;

const JA_SRT = `1
00:00:01,000 --> 00:00:04,000
こんにちは、世界。

2
00:00:10,000 --> 00:00:14,000
雨が降ってきた、帰ろう。
`;

describe('subtitle library routes R28-R33', () => {
  let t, api;

  before(async () => {
    t = await startTestBackend();
    api = jfoxClient(t.origin, t.gate);
    await installFromMock(api, t.mock, ['jfoxmock', 'jfoxmock-meta']);
    await api.get('/api/v1/jfox/home?kind=live-action');
  });
  after(() => t?.stop());

  test('imports zh track, exposes summary/band, filters via R7, merges bilingual ja track, searches, syncs, and removes', async () => {
    const empty = await api.get('/api/v1/jfox/subtitles/library');
    assert.equal(empty.status, 200);
    assert.equal(empty.json.titleCount, 0);
    assert.deepEqual(empty.json.imported, []);

    const impZh = await api.post('/api/v1/jfox/subtitles/import', {
      target: { titleId: 'MOCK-101' },
      filename: 'mock-101.zh.srt',
      content: ZH_SRT,
      language: 'zh',
    });
    assert.equal(impZh.status, 200);
    assert.equal(impZh.json.cueCount, 2);

    const detail1 = await api.get('/api/v1/jfox/titles/MOCK-101');
    assert.equal(detail1.status, 200);
    assert.equal(detail1.json.title.subtitles.origin, 'local');
    assert.deepEqual(detail1.json.title.subtitles.languages, ['zh']);
    assert.ok(detail1.json.title.subtitles.band.length > 0);

    const byHasSubs = await api.post('/api/v1/jfox/titles/search', {
      tokens: [{ type: 'hasSubtitles' }],
      kind: 'live-action',
    });
    assert.equal(byHasSubs.status, 200);
    assert.ok(byHasSubs.json.titles.some((item) => item.id === 'MOCK-101'));

    const byLang = await api.post('/api/v1/jfox/titles/search', {
      tokens: [{ type: 'subtitleLanguage', value: 'zh' }],
      kind: 'live-action',
    });
    assert.ok(byLang.json.titles.some((item) => item.id === 'MOCK-101'));

    const byDialogue = await api.post('/api/v1/jfox/titles/search', {
      tokens: [],
      kind: 'live-action',
      sort: 'dialogue',
    });
    assert.equal(byDialogue.json.titles[0].id, 'MOCK-101');

    // Import second language track to form a paired bilingual package.
    const impJa = await api.post('/api/v1/jfox/subtitles/import', {
      target: { titleId: 'MOCK-101' },
      filename: 'mock-101.ja.srt',
      content: JA_SRT,
      language: 'ja',
    });
    assert.equal(impJa.status, 200);
    assert.equal(impJa.json.cueCount, 2);

    const pkg = await api.get('/api/v1/jfox/subtitles/package?titleId=MOCK-101');
    assert.equal(pkg.status, 200);
    assert.deepEqual(pkg.json.package.languages, ['zh', 'ja']);
    assert.equal(pkg.json.package.cues.length, 2);
    assert.equal(pkg.json.package.cues[1].text.zh, '下雨了，我们回去吧。');
    assert.equal(pkg.json.package.cues[1].text.ja, '雨が降ってきた、帰ろう。');

    const lib = await api.get('/api/v1/jfox/subtitles/library');
    assert.equal(lib.json.titleCount, 1);
    assert.equal(lib.json.imported.length, 1);

    const hit = await api.post('/api/v1/jfox/subtitles/search', { text: '下雨', kind: 'live-action' });
    assert.equal(hit.status, 200);
    assert.equal(hit.json.total, 1);
    assert.equal(hit.json.hits[0].title.id, 'MOCK-101');
    assert.deepEqual(hit.json.hits[0].ranges.zh, [[0, 2]]);

    const sync = await api.post('/api/v1/jfox/subtitles/sync', {});
    assert.equal(sync.status, 200);
    assert.ok(sync.json.lastSyncedAt);

    const rm = await api.post('/api/v1/jfox/subtitles/remove', { target: { titleId: 'MOCK-101' } });
    assert.equal(rm.status, 200);
    assert.equal((await api.get('/api/v1/jfox/subtitles/package?titleId=MOCK-101')).json.package, null);
    assert.equal((await api.get('/api/v1/jfox/titles/MOCK-101')).json.title.subtitles, null);
  });
});

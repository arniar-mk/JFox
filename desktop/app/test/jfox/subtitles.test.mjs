// M9 local subtitle library routes (R28-R33, R44): import, bilingual merge, search, R7 filters, sync, remove and restore.
import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { MAX_FILE_BYTES } from '../../dist/jfox/libs.js';
import { installFromMock, jfoxClient } from './client.mjs';
import { removeFolder } from './files.mjs';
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

const base = '/api/v1/jfox/subtitles';
const stamp = (second) => new Date(second * 1000).toISOString().slice(11, 19);
/** A subtitle file with a line a second. */
const srt = (lines) => lines.map((text, i) => `${i + 1}\n${stamp(i)},000 --> ${stamp(i)},900\n${text}\n`).join('\n');

/** The calls of a subtitle library, for the tests that need several of them. */
const libraryOf = (api) => ({
  add: async (titleId, language, content) => {
    const answer = await api.post(base + '/import', { target: { titleId }, filename: `${titleId}.${language}.srt`, content, language });
    assert.equal(answer.status, 200);
    return answer.json;
  },
  remove: async (titleId, language) => {
    const answer = await api.post(base + '/remove', { target: { titleId }, ...(language ? { language } : {}) });
    assert.equal(answer.status, 200);
    return answer.json.removed;
  },
  restore: async (titleId, track) => assert.deepEqual((await api.post(base + '/restore', { target: { titleId }, track })).json, { ok: true }),
  entry: async (titleId) => (await api.get(base + '/library')).json.imported.find((item) => item.target.titleId === titleId),
  pack: async (titleId) => (await api.get(base + '/package?titleId=' + encodeURIComponent(titleId))).json.package,
});

describe('subtitle library routes R28-R33 and R44', () => {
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

  test('names every language of a title, takes one out by itself, and puts back exactly what was there', async () => {
    const { add, remove, restore, entry, pack } = libraryOf(api);
    await add('MOCK-102', 'ja', JA_SRT);
    await add('MOCK-102', 'en', srt(['Hello, world.', 'A line of its own.']));
    await add('MOCK-102', 'zh', ZH_SRT);
    const before = { entry: await entry('MOCK-102'), pack: await pack('MOCK-102') };
    assert.deepEqual(before.entry.languages, ['zh', 'ja', 'en']);

    const [track, ...others] = await remove('MOCK-102', 'ja');
    assert.deepEqual(others, []);
    assert.equal(track.filename, 'MOCK-102.ja.srt');
    assert.equal(track.replacedAt, null);
    assert.deepEqual(track.cues[1], [10_000, 14_000, '雨が降ってきた、帰ろう。']);
    assert.deepEqual((await entry('MOCK-102')).languages, ['zh', 'en']);
    assert.deepEqual(await remove('MOCK-102', 'ja'), [], 'it is gone');
    await restore('MOCK-102', track);
    assert.deepEqual({ entry: await entry('MOCK-102'), pack: await pack('MOCK-102') }, before);

    const all = await remove('MOCK-102');
    assert.equal(all.length, 3);
    assert.equal(await entry('MOCK-102'), undefined);
    for (const one of all) await restore('MOCK-102', one);
    assert.deepEqual({ entry: await entry('MOCK-102'), pack: await pack('MOCK-102') }, before);
    await remove('MOCK-102');
  });

  test('says what an import replaced, and does not put it back over a later one', async () => {
    const { add, remove, restore, pack } = libraryOf(api);
    assert.equal((await add('MOCK-103', 'zh', srt(['第一个']))).replaced, null);
    const { replaced } = await add('MOCK-103', 'zh', srt(['第二个']));
    assert.deepEqual(replaced.cues, [[0, 900, '第一个']]);
    await restore('MOCK-103', replaced);
    assert.equal((await pack('MOCK-103')).cues[0].text.zh, '第一个');

    const again = await add('MOCK-103', 'zh', srt(['第三个']));
    await new Promise((resolve) => setTimeout(resolve, 5));
    await add('MOCK-103', 'zh', srt(['第四个']));
    await restore('MOCK-103', again.replaced);
    assert.equal((await pack('MOCK-103')).cues[0].text.zh, '第四个', 'imported since then');
    await remove('MOCK-103');
  });

  test('refuses a track that is not one, and a title it does not know', async () => {
    const track = { language: 'zh', filename: 'a.srt', importedAt: '2026-12-22T10:00:00.000Z', replacedAt: null, cues: [[0, 900, '你好']] };
    const ask = async (given, titleId = 'MOCK-103') => (await api.post(base + '/restore', { target: { titleId }, track: given })).status;
    assert.equal(await ask(track, 'JFX-999'), 404);
    for (const wrong of [
      undefined,
      { ...track, cues: [] },
      { ...track, cues: [['0', 900, '你好']] },
      { ...track, cues: [[0, 900]] },
      { ...track, importedAt: 'yesterday' },
      { ...track, replacedAt: undefined },
      { ...track, language: '../zh' },
    ]) {
      assert.equal(await ask(wrong), 400, JSON.stringify(wrong));
    }
  });

  test('refuses a file over the limit, and can put back the largest it takes', async () => {
    const { add, remove, restore, pack } = libraryOf(api);
    // The most that JSON adds: a short line, and line breaks of two characters.
    const file = (lines) => srt(Array(lines).fill('一')).replaceAll('\n', '\r\n');
    let lines = 17_000;
    while (Buffer.byteLength(file(lines + 100)) <= MAX_FILE_BYTES) lines += 100;
    const over = { target: { titleId: 'MOCK-103' }, filename: 'a.srt', content: file(lines + 100), language: 'zh' };
    assert.equal((await api.post(base + '/import', over)).status, 400);
    await add('MOCK-103', 'zh', file(lines));
    const [track] = await remove('MOCK-103');
    await restore('MOCK-103', track);
    assert.equal((await pack('MOCK-103')).cues.length, lines);
    await remove('MOCK-103');
  });

  test('lines: up to 500, and every film with the word among them', async () => {
    const { add, remove } = libraryOf(api);
    await add('MOCK-102', 'zh', srt(Array(600).fill('海边')));
    await add('MOCK-103', 'zh', srt(['海边', '山上', '海边']));
    const ask = (limit) => api.post(base + '/search', { text: '海边', kind: 'live-action', limit });
    const { json } = await ask(500);
    assert.equal(json.total, 602);
    assert.equal(json.hits.length, 500);
    const of = (id) => json.hits.filter((hit) => hit.title.id === id).map((hit) => hit.cueIndex);
    assert.deepEqual(of('MOCK-102'), Array.from({ length: 498 }, (_, i) => i));
    assert.deepEqual(of('MOCK-103'), [0, 2]);
    assert.equal((await ask(501)).status, 400);
    await remove('MOCK-102');
    await remove('MOCK-103');
  });
});

describe('subtitles of a title whose code becomes known', () => {
  let t, api, userData;
  const start = async () => {
    t = await startTestBackend({ userData, mock: t?.mock });
    api = jfoxClient(t.origin, t.gate);
  };
  /** What the source says about its work x77: in a list without the code, on its own page with it. */
  const seen = (workCode) => {
    const item = { source: 'jfoxmock', workId: 'x77', workCode, mediaKind: 'video', title: '海边的一天' };
    return t.backend.jfox.titles.absorb([item], workCode ? 2 : 1)[0];
  };
  const summary = async (id) => (await api.post('/api/v1/jfox/titles/summaries', { ids: [id] })).json.titles[0];

  before(async () => {
    userData = realpathSync(mkdtempSync(join(tmpdir(), 'jfox-subtitles-')));
    await start();
    await installFromMock(api, t.mock, ['jfoxmock']);
  });
  after(async () => {
    await t?.stop();
    await removeFolder(userData);
  });

  test('they are found under it, by either id, also after a restart', async () => {
    const id = seen(null);
    assert.match(id, /^~/);
    await libraryOf(api).add(id, 'zh', ZH_SRT);
    assert.equal(seen('JFX-777'), 'JFX-777');

    assert.deepEqual((await summary('JFX-777')).subtitles.languages, ['zh'], 'the title says so by itself');
    const check = async () => {
      const { entry, pack } = libraryOf(api);
      assert.deepEqual((await entry('JFX-777')).target, { titleId: 'JFX-777' });
      assert.deepEqual((await pack('JFX-777')).unit, { titleId: 'JFX-777', episodeId: null });
      assert.deepEqual(await pack(id), await pack('JFX-777'));
      const lines = await api.post(base + '/search', { text: '下雨', titleIds: [id] });
      assert.equal(lines.json.hits[0]?.title.id, 'JFX-777');
    };
    await check();
    await t.stop();
    await start();
    await check();
    assert.equal((await libraryOf(api).remove(id)).length, 1);
  });
});

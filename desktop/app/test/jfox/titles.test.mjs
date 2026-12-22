// The title service on its own (spec M8 3): identity, the absorb filter, field precedence,
// revisions and the change log, orphans and the codes re-key. Works are given as upstream
// presents them; no core and no mock are needed.
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import { sourceInfo } from '../../dist/jfox/permissions.js';
import { Store } from '../../dist/jfox/store.js';
import { b64u, detectTitleLang, normalizeEditions, TitleStore, uncodedId } from '../../dist/jfox/titles.js';
import { removeFolder } from './files.mjs';

const root = mkdtempSync(join(tmpdir(), 'jfox-titles-'));
after(() => removeFolder(root));
let counter = 0;

const manifest = (key, extra = {}) => ({ key, name: key, version: '0.0.1', type: 'video', category: 'jav', language: 'ja', capabilities: { search: true, detail: true, videos: true }, ...extra });
const SOURCES = [
  { source: 'vid', version: '0.0.1', enabled: true, manifest: manifest('vid') },
  { source: 'vid2', version: '0.0.1', enabled: true, manifest: manifest('vid2', { language: 'zh' }) },
  { source: 'meta', version: '0.0.1', enabled: true, manifest: manifest('meta', { metadataOnly: true, capabilities: { metadataSearch: true, metadataDetail: true } }) },
  { source: 'comic', version: '0.0.1', enabled: true, manifest: manifest('comic', { type: 'comic' }) },
  { source: 'anime', version: '0.0.1', enabled: true, manifest: manifest('anime', { category: 'anime' }) },
];

/** A fresh store over its own file; `installed` are the sources the registry lists. */
function open({ file = join(root, 'titles-' + ++counter + '.sqlite'), installed = SOURCES, now = () => Date.parse('2026-12-14T12:00:00Z'), changeLogRows } = {}) {
  const store = new Store(file);
  const sources = () => new Map(installed.map((record, index) => [record.source, sourceInfo(record, index)]));
  const titles = new TitleStore(store, sources, { now, ...(changeLogRows ? { changeLogRows } : {}) });
  return { file, store, titles };
}

const work = (source, workId, extra = {}) => ({ source, workId, title: 'Title of ' + workId, mediaKind: 'video', ...extra });
const ids = (rows) => rows.map((row) => row.id);

describe('identity (spec M8 3.2)', () => {
  test('MOCK-101 from a video source and a metadata source is one title with two works; codes as typed resolve to it', () => {
    const { titles, store } = open();
    assert.deepEqual(titles.absorb([work('vid', 'm101', { workCode: 'MOCK-101' })], 1), ['MOCK-101']);
    assert.deepEqual(titles.absorb([work('meta', 'x1', { workCode: 'mock-101' })], 1), ['MOCK-101']);
    assert.deepEqual(store.all('SELECT source, work_id FROM works WHERE title_id = ? ORDER BY source', 'MOCK-101').map((row) => [row.source, row.work_id]), [['meta', 'x1'], ['vid', 'm101']]);
    for (const typed of ['MOCK-101', 'mock101', 'MOCK-00101', 'Mock 101']) assert.equal(titles.resolve(typed)?.id, 'MOCK-101', typed);
    assert.equal(titles.resolve('MOCK-102'), undefined);
    assert.equal(titles.resolve('no-such-title'), undefined);
    store.close();
  });

  test('a work without a code is a title of its own, ~<source>~<base64url(workId)>', () => {
    const { titles, store } = open();
    const [id] = titles.absorb([work('vid', 'a/b 1', { title: 'カラーバーの午後' })], 1);
    assert.equal(id, '~vid~' + Buffer.from('a/b 1').toString('base64url'));
    assert.equal(id, uncodedId('vid', 'a/b 1'));
    assert.equal(titles.resolve(id)?.code, null);
    assert.equal(b64u('_'), 'Xw');
    store.close();
  });

  test('a code shown later moves the work; the old id keeps resolving to the coded title; a later list without a code does not move it back', () => {
    const { titles, store } = open();
    const [old] = titles.absorb([work('vid', 'm7')], 1);
    assert.ok(old.startsWith('~vid~'));
    // The detail carries the code the list left out.
    assert.deepEqual(titles.absorb([work('vid', 'm7', { workCode: 'MOCK-107' })], 2), ['MOCK-107']);
    const superseded = titles.byId(old);
    assert.equal(superseded.superseded_by, 'MOCK-107');
    assert.equal(titles.resolve(old).id, 'MOCK-107', 'an exact superseded id answers the canonical title');
    assert.equal(titles.summary(titles.resolve(old)).id, 'MOCK-107');
    // A list without the code again: the stated code is never cleared, the work stays.
    assert.deepEqual(titles.absorb([work('vid', 'm7')], 1), ['MOCK-107']);
    assert.equal(store.get('SELECT code_given FROM works WHERE work_id = ?', 'm7').code_given, 'MOCK-107');
    assert.deepEqual(ids(titles.pool('live-action')), ['MOCK-107'], 'superseded titles leave the pool');
    store.close();
  });

  test('a code a source states is a code even with a short label; a name gives a code only for labels already known', () => {
    const { titles, store } = open();
    // One letter: not a code by itself, a code when the source states it.
    assert.deepEqual(titles.absorb([work('vid', 't1', { workCode: 'T-123' })], 1), ['T-123']);
    // From names only labels the index already knows: MOCK after MOCK-101.
    titles.absorb([work('vid', 'm101', { workCode: 'MOCK-101' })], 1);
    assert.deepEqual(titles.absorb([work('vid2', 'z1', { title: 'MOCK-102 ビープ音は十秒ごとに' })], 1), ['MOCK-102']);
    const [unknown] = titles.absorb([work('vid2', 'z2', { title: 'ZZZ-123 テスト' })], 1);
    assert.ok(unknown.startsWith('~vid2~'), unknown);
    store.close();
  });

  test('a changed codes library re-keys from the stated codes; the old title resolves through superseded_by', () => {
    const { titles, store, file } = open();
    titles.rekey('hash-a');
    titles.absorb([work('vid', 'm101', { workCode: 'MOCK-101' })], 1);
    // What an older library would have filed it under: a key of its own.
    store.transaction(() => {
      store.run("INSERT INTO titles (id, kind, code, created_at, updated_at) VALUES ('MOCK-0101', 'live-action', 'MOCK-0101', 'x', 'x')");
      store.run("UPDATE works SET title_id = 'MOCK-0101' WHERE work_id = 'm101'");
    });
    const revision = titles.revision;
    store.close();
    const reopened = open({ file });
    reopened.titles.rekey('hash-a');
    assert.equal(reopened.titles.revision, revision, 'the same hash: nothing happens');
    reopened.titles.rekey('hash-b');
    assert.equal(reopened.store.get('SELECT title_id FROM works WHERE work_id = ?', 'm101').title_id, 'MOCK-101');
    assert.equal(reopened.titles.byId('MOCK-0101').superseded_by, 'MOCK-101');
    assert.equal(reopened.titles.resolve('MOCK-0101').id, 'MOCK-101');
    assert.equal(reopened.store.meta('codes'), 'hash-b');
    assert.ok(reopened.titles.revision > revision);
    reopened.store.close();
  });
});

describe('what becomes a title (spec M8 3.1)', () => {
  test('only video works of video sources whose category is not anime', () => {
    const { titles, store } = open();
    assert.deepEqual(titles.absorb([work('vid', 'p1', { workCode: 'MOCK-101', mediaKind: 'comic' })], 1), []);
    assert.deepEqual(titles.absorb([work('comic', 'c1', { workCode: 'MOCK-102' })], 1), []);
    assert.deepEqual(titles.absorb([work('anime', 'a1', { workCode: 'MOCK-103' })], 1), []);
    assert.deepEqual(titles.absorb([work('nowhere', 'n1', { workCode: 'MOCK-104' })], 1), [], 'a source that is not installed');
    assert.equal(store.get('SELECT COUNT(*) AS n FROM works').n, 0);
    assert.equal(titles.revision, 0);
    assert.deepEqual(titles.absorb([work('vid', 'v1', { workCode: 'MOCK-105' }), work('vid', 'v2', { workCode: 'MOCK-105', mediaKind: 'audio' })], 1), ['MOCK-105']);
    assert.equal(store.get('SELECT category FROM works WHERE work_id = ?', 'v1').category, 'jav');
    store.close();
  });
});

describe('fields and precedence (spec M8 3.3)', () => {
  test('fields are read with their fallbacks', () => {
    const { titles, store } = open();
    titles.absorb(
      [
        work('vid', 'a', {
          workCode: 'MOCK-101',
          title: 'カラーバーの午後',
          tags: [
            { namespace: 'actress', label: '試験 花子' },
            { namespace: 'series', label: 'シリーズ' },
            { namespace: 'genre', label: 'G1' },
            { namespace: 'tag', label: 'G2' },
            { label: 'plain' },
          ],
          publisher: 'Studio P',
          uploaded: '2026-01-10T08:00:00Z',
          duration: '120分',
          coverAuthorization: { directUrl: '/api/v1/media/direct/x' },
        }),
      ],
      1,
    );
    const detail = titles.detail(titles.resolve('MOCK-101'));
    assert.deepEqual(
      { name: detail.name, cast: detail.cast, series: detail.series, studio: detail.studio, genres: detail.genres, releaseDate: detail.releaseDate, runtimeMinutes: detail.runtimeMinutes, cover: detail.cover, stills: detail.stills, episodes: detail.episodes },
      { name: { ja: 'カラーバーの午後' }, cast: ['試験 花子'], series: 'シリーズ', studio: 'Studio P', genres: ['G1', 'G2'], releaseDate: '2026-01-10', runtimeMinutes: 120, cover: { palette: null, imageUrl: '/api/v1/jfox/covers/MOCK-101' }, stills: [], episodes: [] },
    );
    // A metadata source's plain tags are genres too; a number is seconds.
    titles.absorb([work('meta', 'b', { workCode: 'MOCK-102', tags: [{ label: 'M1' }, 'M2'], duration: 3600 })], 1);
    const meta = titles.detail(titles.resolve('MOCK-102'));
    assert.deepEqual([meta.genres, meta.runtimeMinutes, meta.cover.imageUrl, meta.subtitles, meta.episodeCount, meta.coverage], [['M1', 'M2'], 60, null, null, null, null]);
    titles.absorb([work('vid', 'c', { workCode: 'MOCK-103', duration: 0, releaseDate: 'soon' })], 1);
    const empty = titles.summary(titles.resolve('MOCK-103'));
    assert.deepEqual([empty.runtimeMinutes, empty.releaseDate], [null, null]);
    store.close();
  });

  test('metadata before video, detail before list, then source order, then the most recent; names per language', () => {
    let clock = Date.parse('2026-12-14T12:00:00Z');
    const { titles, store } = open({ now: () => clock });
    titles.absorb([work('vid2', 'z', { workCode: 'MOCK-101', title: '彩条的午后', series: 'S-vid2', director: 'D-vid2' })], 1);
    titles.absorb([work('vid', 'v', { workCode: 'MOCK-101', title: 'カラーバーの午後', series: 'S-vid', studio: 'Studio vid' })], 1);
    let detail = titles.detail(titles.resolve('MOCK-101'));
    assert.deepEqual([detail.series, detail.director, detail.studio], ['S-vid', 'D-vid2', 'Studio vid'], 'source order, first non-empty');
    assert.deepEqual(detail.name, { ja: 'カラーバーの午後', zh: '彩条的午后' });
    clock += 1000;
    titles.absorb([work('vid2', 'z', { workCode: 'MOCK-101', series: 'S-vid2-detail' })], 2);
    assert.equal(titles.detail(titles.resolve('MOCK-101')).series, 'S-vid2-detail', 'a detail wins over a list');
    clock += 1000;
    titles.absorb([work('meta', 'm', { workCode: 'MOCK-101', series: 'S-meta' })], 1);
    assert.equal(titles.detail(titles.resolve('MOCK-101')).series, 'S-meta', 'metadata wins over video');
    // A list never overwrites what a detail set on the same work.
    titles.absorb([work('vid2', 'z', { workCode: 'MOCK-101', series: 'S-vid2-list-again' })], 1);
    assert.equal(store.get('SELECT series FROM works WHERE work_id = ?', 'z').series, 'S-vid2-detail');
    detail = titles.detail(titles.resolve('MOCK-101'));
    assert.equal(detail.series, 'S-meta');
    store.close();
  });

  test('editions: from genres in any language, edition names and addresses; of a leak only the leak', () => {
    for (const [values, editions] of [
      [['中文字幕'], ['中字']],
      [['Chinese Subtitles', 'chinese subtitle', '测试分类'], ['中字']],
      [['Subtítulos chinos', 'Subtítulos en inglés'], ['中字', '英字']],
      [['jfx-204-chinese-subtitle'], ['中字']],
      [['無碼'], ['无码']],
      [['Sin censura', '無修正'], ['无码']],
      [['Uncensored', 'Chinese Subtitles', 'Uncensored Leak'], ['无码流出', '中字']],
      [['jfx-204-uncensored-leak'], ['无码流出']],
      [['Test Category', '测试分类', ''], []],
    ]) assert.deepEqual(normalizeEditions(values), editions, values.join());
  });

  test('editions of a title kept by an older build are read from its genres', () => {
    const { titles, store, file } = open();
    titles.absorb([work('vid', 'e1', { workCode: 'MOCK-101', tags: ['Chinese Subtitles', 'Uncensored Leak'].map((label) => ({ namespace: 'genre', label })) })], 2);
    store.close();
    const again = open({ file });
    assert.deepEqual(again.titles.summary(again.titles.resolve('MOCK-101')).editions, ['无码流出', '中字']);
    again.store.close();
  });

  test('stills come from the first work that has them, at most 12', () => {
    const { titles, store } = open();
    titles.absorb([work('vid', 'v', { workCode: 'MOCK-101' })], 2);
    titles.setStills('vid', 'v', 30);
    const detail = titles.detail(titles.resolve('MOCK-101'));
    assert.equal(detail.stills.length, 12);
    assert.deepEqual(detail.stills[11], { palette: null, imageUrl: '/api/v1/jfox/stills/MOCK-101/11' });
    store.close();
  });
});

describe('revisions, the change log and orphans (spec M8 3.4, 3.5)', () => {
  test('the revision moves only on a real change, and the change log says which titles changed', () => {
    const { titles, store } = open();
    assert.equal(titles.revision, 0);
    titles.absorb([work('vid', 'a', { workCode: 'MOCK-101' }), work('vid', 'b', { workCode: 'MOCK-102' })], 1);
    assert.equal(titles.revision, 1);
    assert.deepEqual(titles.changedSince(0), ['MOCK-101', 'MOCK-102']);
    titles.absorb([work('vid', 'a', { workCode: 'MOCK-101' })], 1);
    assert.equal(titles.revision, 1, 'the same answer again changes nothing');
    titles.absorb([work('vid', 'a', { workCode: 'MOCK-101', series: 'S' })], 1);
    assert.equal(titles.revision, 2);
    assert.deepEqual(titles.changedSince(1), ['MOCK-101']);
    store.close();
  });

  test('the change log keeps its newest rows; pruning raises changes_from', () => {
    const { titles, store } = open({ changeLogRows: 3 });
    for (let n = 1; n <= 5; n++) titles.absorb([work('vid', 'w' + n, { workCode: 'MOCK-10' + n })], 1);
    assert.equal(titles.revision, 5);
    assert.equal(store.get('SELECT COUNT(*) AS n FROM changes').n, 3);
    assert.equal(titles.changesFrom, 2);
    assert.deepEqual(titles.changedSince(2), ['MOCK-103', 'MOCK-104', 'MOCK-105']);
    store.close();
  });

  test('a removed source takes its works; a title without works stays known and leaves the pool', () => {
    const { titles, store } = open();
    titles.absorb([work('vid', 'a', { workCode: 'MOCK-101' }), work('vid2', 'b', { workCode: 'MOCK-102' })], 1);
    const before = titles.revision;
    titles.removeSource('vid');
    assert.equal(titles.resolve('MOCK-101')?.id, 'MOCK-101', 'an orphan still names the title');
    assert.deepEqual(titles.summary(titles.resolve('MOCK-101')).name, { en: 'Title of a' }, 'with what it last said');
    assert.deepEqual(ids(titles.pool('live-action')), ['MOCK-102']);
    assert.equal(titles.revision, before + 1);
    assert.deepEqual(titles.changedSince(before), ['MOCK-101']);
    assert.equal(titles.inPoolNow(titles.byId('MOCK-101'), 'live-action'), false);
    // Works of a source the registry no longer lists go at reconcile.
    titles.reconcile(new Set(['vid']));
    assert.deepEqual(ids(titles.pool('live-action')), []);
    store.close();
  });

  test('schema 4 is created once; a newer schema is refused', () => {
    const { store, file } = open();
    assert.deepEqual(
      store.all("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").map((row) => row.name),
      ['app_lock', 'changes', 'device_keys', 'devices', 'meta', 'source_health', 'source_verifications', 'titles', 'user_state', 'works'],
    );
    const layout = () => store.all("SELECT name, sql FROM sqlite_master WHERE tbl_name IN ('devices', 'device_keys') ORDER BY name").map((row) => ({ ...row }));
    const fresh = layout();
    assert.equal(store.meta('schema'), '4');
    assert.equal(store.get('PRAGMA journal_mode').journal_mode, 'wal');
    assert.equal(store.get('PRAGMA foreign_keys').foreign_keys, 1);
    // A database of an earlier version (schema 2): the new tables arrive, the rest stays.
    store.setMeta('revision', '7');
    store.db.exec('DROP TABLE device_keys; DROP TABLE devices; DROP TABLE user_state');
    store.setMeta('schema', '2');
    store.close();
    const upgraded = new Store(file);
    assert.deepEqual([upgraded.meta('schema'), upgraded.meta('revision')], ['4', '7']);
    assert.deepEqual([upgraded.all('SELECT * FROM devices'), upgraded.all('SELECT * FROM user_state')], [[], []]);
    // Schema 3 kept a phone's one token with the phone: it is still let in.
    upgraded.db.exec(`
      DROP TABLE device_keys; DROP TABLE devices;
      CREATE TABLE devices (id TEXT PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE, name TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('phone', 'tablet', 'computer')), paired_at INTEGER NOT NULL, seen_at INTEGER);
      INSERT INTO devices VALUES ('a', 'hash-a', 'iPhone', 'phone', 10, 20), ('b', 'hash-b', 'iPhone (2)', 'phone', 30, NULL);
    `);
    upgraded.setMeta('schema', '3');
    upgraded.close();
    const moved = new Store(file);
    const rows = (sql) => moved.all(sql).map((row) => Object.values(row));
    assert.deepEqual(rows('SELECT id, name, kind, paired_at, seen_at, address FROM devices ORDER BY id'), [['a', 'iPhone', 'phone', 10, 20, null], ['b', 'iPhone (2)', 'phone', 30, null, null]]);
    assert.deepEqual(rows('SELECT device_id, token_hash, used_at FROM device_keys ORDER BY device_id'), [['a', 'hash-a', 20], ['b', 'hash-b', 30]]);
    assert.deepEqual(moved.all("SELECT name, sql FROM sqlite_master WHERE tbl_name IN ('devices', 'device_keys') ORDER BY name").map((row) => ({ ...row })), fresh);
    moved.db.exec("DELETE FROM devices WHERE id = 'a'");
    assert.deepEqual(rows('SELECT device_id FROM device_keys'), [['b']], 'the tokens go with the phone');
    moved.setMeta('schema', '5');
    moved.close();
    assert.throws(() => new Store(file), { code: 'JFOX_DB_NEWER' });
  });
});

describe('language detection and backfill', () => {
  test('detectTitleLang separates Japanese kana, Chinese Han, and English Latin text', () => {
    assert.equal(detectTitleLang('MIDA-902 ドスケベピアノ講師のメロディ', 'zh-Hant'), 'ja');
    assert.equal(detectTitleLang('SNOS-458 整整3年來一直愛慕的女老師', 'zh-Hant'), 'zh-Hant');
    assert.equal(detectTitleLang('SNOS-458 — 三年以来一直仰慕的女老师', 'zh-Hans'), 'zh-Hans');
    assert.equal(detectTitleLang('SNOS-458 — For three years I admired her', 'zh-Hans'), 'en');
    assert.equal(detectTitleLang('SNOS-458 — 3年間ずっと憧れていた', 'zh'), 'ja');
    assert.equal(detectTitleLang('SNOS-458 OL NTR 4K', 'zh-Hant'), 'zh-Hant');
    assert.equal(detectTitleLang('MFYD-221 奇蹟的美體人妻・山田花子 AV出道 山田花子', 'zh-Hant'), 'zh-Hant');
    assert.equal(
      detectTitleLang('MIDA-903 丈夫直接出租：身高173cm，身材高挑、容貌姣好、四肢修长的名人妻子NTR山田花子 - 山田はな', 'zh'),
      'zh',
    );
    assert.equal(detectTitleLang('MIDA-903 丈夫直接出租：身高173cm的巨乳人妻NTR', 'ja'), 'zh');
    assert.equal(detectTitleLang('SSIS-001 密室', 'ja'), 'ja');
  });

  test('file keeps level-2 metadata while accepting a fresh title in another language', () => {
    const installed = [{ source: 'av123', version: '0.0.1', enabled: true, manifest: manifest('av123', { language: 'zh-Hans' }) }];
    const { titles, store } = open({ installed });
    titles.absorb([work('av123', 'a1', { workCode: 'SNOS-900', title: 'SNOS-900 — 中文原题', series: '系列甲' })], 2);
    // Level-1 English result arrives after locale switch: must store English title without dropping Chinese or series.
    titles.absorb([work('av123', 'a1', { workCode: 'SNOS-900', title: 'SNOS-900 — Fresh English Title', series: '不应覆盖' })], 1);
    const title = titles.resolve('SNOS-900');
    assert.deepEqual(titles.summary(title).name, { en: 'SNOS-900 — Fresh English Title', 'zh-Hans': 'SNOS-900 — 中文原题' });
    assert.equal(title.series, '系列甲');
    // Same-language level-1 must still not overwrite level-2 title.
    titles.absorb([work('av123', 'a1', { workCode: 'SNOS-900', title: 'SNOS-900 — Should Not Overwrite English' })], 1);
    assert.equal(titles.summary(titles.resolve('SNOS-900')).name.en, 'SNOS-900 — Fresh English Title');
    store.close();
  });

  test('backfillLanguages repairs legacy kana-in-zh-Hant and false-ja entries using source manifest language', () => {
    const installed = [
      { source: 'jable', version: '0.0.1', enabled: true, manifest: manifest('jable', { language: 'zh-Hant' }) },
      { source: 'av123', version: '0.0.1', enabled: true, manifest: manifest('av123', { language: 'zh-Hans' }) },
    ];
    const { titles, store } = open({ installed });
    titles.absorb([work('jable', 'j1', { workCode: 'MIDA-902', title: 'MIDA-902 ドスケベピアノ講師' })], 1);
    titles.absorb([work('jable', 'j2', { workCode: 'MFYD-221', title: 'MFYD-221 奇蹟的美體人妻・山田花子' })], 1);
    // Simulate legacy misclassified rows before backfill.
    store.run("UPDATE works SET name_lang = 'zh-Hant' WHERE source = 'jable' AND work_id = 'j1'");
    store.run("UPDATE titles SET name_json = ? WHERE id = 'MIDA-902'", JSON.stringify({ 'zh-Hant': 'MIDA-902 ドスケベピアノ講師' }));
    store.run("UPDATE works SET name_lang = 'ja' WHERE source = 'jable' AND work_id = 'j2'");
    store.run("UPDATE titles SET name_json = ? WHERE id = 'MFYD-221'", JSON.stringify({ ja: 'MFYD-221 奇蹟的美體人妻・山田花子' }));

    titles.backfillLanguages();
    assert.equal(store.get("SELECT name_lang FROM works WHERE source = 'jable' AND work_id = 'j1'").name_lang, 'ja');
    assert.deepEqual(titles.summary(titles.resolve('MIDA-902')).name, { ja: 'MIDA-902 ドスケベピアノ講師' });
    assert.equal(store.get("SELECT name_lang FROM works WHERE source = 'jable' AND work_id = 'j2'").name_lang, 'zh-Hant');
    assert.deepEqual(titles.summary(titles.resolve('MFYD-221')).name, { 'zh-Hant': 'MFYD-221 奇蹟的美體人妻・山田花子' });

    // Re-absorbing English or Simplified Chinese keeps the earlier Japanese name as well.
    titles.absorb([work('av123', 'a1', { workCode: 'MIDA-902', title: 'MIDA-902 — English Title' })], 1);
    assert.deepEqual(titles.summary(titles.resolve('MIDA-902')).name, {
      ja: 'MIDA-902 ドスケベピアノ講師',
      en: 'MIDA-902 — English Title',
    });
    store.close();
  });
});

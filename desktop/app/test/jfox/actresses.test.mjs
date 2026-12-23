// Filter facets (R3b, R3c) and the directory of performers (R3d): who is one person in it, page after page.
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, afterEach, before, beforeEach, describe, test } from 'node:test';
import { mergeActressRankingAnswers } from '../../dist/jfox/catalog.js';
import { EntityStore } from '../../dist/jfox/entities.js';
import { cleanName, foldName } from '../../dist/jfox/libs.js';
import { KNOWN_STUDIOS } from '../../dist/jfox/studios.js';
import { installFromMock, jfoxClient } from './client.mjs';
import { removeFolder } from './files.mjs';
import { startTestBackend } from './harness.mjs';

describe('EntityStore directory helpers', () => {
  test('cleanName normalizes NFKC and removes trailing <kana> markers', () => {
    assert.equal(cleanName('Studio One<ｽﾀｼﾞｵ>'), 'Studio One');
    assert.equal(cleanName('高橋ﾕｷ'), '高橋ユキ');
    assert.equal(cleanName('  Studio  NO.1 ONE  '), 'Studio NO.1 ONE');
  });

  test('recordTaxonomyBatch stores directory entries and resolves paths', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'jfox-tax-'));
    try {
      const store = new EntityStore(join(dir, 'entities.json'));
      const changed = store.recordTaxonomyBatch([
        { kind: 'studio', label: 'Studio One<ｽﾀｼﾞｵ>', source: 'one', category: '/cn/makers/studio-one' },
        { kind: 'person', label: '高橋ﾕｷ', source: 'one', category: '/cn/actresses/takahashi-yuki' },
      ]);
      assert.equal(changed, true);
      assert.deepEqual(store.knownNames('studio'), ['Studio One']);
      assert.deepEqual(store.knownNames('person'), ['高橋ユキ']);
      assert.deepEqual(
        store.resolveTargets('person', '高橋ユキ', [{ key: 'one' }]).map((t) => t.category),
        ['/cn/actresses/takahashi-yuki'],
      );
    } finally {
      await removeFolder(dir);
    }
  });

  test('foldName expands Japanese iteration mark and common CJK variants', () => {
    const fold = (name) => foldName('person', name);
    assert.equal(fold('佐々木ハナコ'), fold('佐佐木はなこ'));
    assert.equal(fold('浜田花緒'), fold('滨田花绪'));
    assert.equal(fold('篠原ハナ'), fold('筱原はな'));
    assert.equal(fold('蓮田実ハナ'), fold('莲田实はな'));
  });

  test('mergeActressRankingAnswers merges cross-script names and slugs, links aliases, and sorts by count', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'jfox-merge-'));
    try {
      const store = new EntityStore(join(dir, 'entities.json'));
      const sources = [{ key: 'one' }, { key: 'two' }];
      const answers = [
        {
          sourceKey: 'one',
          items: [
            {
              title: '大野花',
              subtitle: '3634',
              url: 'https://one.example/dm6681/cn/actresses/' + encodeURIComponent('大野はなこ'),
              coverAuthorization: { directUrl: '/api/v1/media/direct/one-1' },
            },
            {
              title: 'Hanako Ono',
              subtitle: '120',
              url: 'https://one.example/dm999/en/actresses/hanako-ohno',
              coverAuthorization: { directUrl: '/api/v1/media/direct/en-1' },
            },
          ],
        },
        {
          sourceKey: 'two',
          items: [
            {
              title: '大野ハナコ',
              subtitle: '1688',
              url: 'https://two.example/cn/actresses/hanako-ohno',
              coverAuthorization: { directUrl: '/api/v1/media/direct/two-1' },
            },
            {
              title: '佐藤花',
              subtitle: '5750',
              url: 'https://two.example/cn/actresses/hana-sato',
              coverAuthorization: { directUrl: '/api/v1/media/direct/two-2' },
            },
          ],
        },
      ];
      const merged = mergeActressRankingAnswers(answers, store, sources, 'zh-CN', 'count');

      assert.deepEqual(
        merged.items.map((item) => ({ name: item.name, workCount: item.workCount })),
        [
          { name: '佐藤花', workCount: 5750 },
          // The name both have: one shows it, the other has it in the address of the page.
          { name: '大野はなこ', workCount: 3634 },
          // Another page of the same source: the spelling in Latin letters does not say that it is the same person.
          { name: 'Hanako Ono', workCount: 120 },
        ],
      );
      const targets = store.resolveTargets('person', '大野花', sources);
      assert.deepEqual(
        targets.map((t) => t.source.key),
        ['one', 'two'],
      );

      // Subsequent page with the other script must not re-emit already seen actress.
      const page2 = mergeActressRankingAnswers(
        [
          {
            sourceKey: 'two',
            items: [{ title: '大野ハナコ', subtitle: '1688', url: 'https://two.example/cn/actresses/hanako-ohno' }],
          },
        ],
        store,
        sources,
        'zh-CN',
        'count',
        merged.listed,
      );
      assert.deepEqual(page2.items, []);
    } finally {
      await removeFolder(dir);
    }
  });
});

describe('who is one person in the directory of performers', () => {
  const SOURCES = [{ key: 'one' }, { key: 'two' }, { key: 'three' }];
  const picture = (name) => '/api/v1/media/direct/' + name;
  /** A row as the ranking of a source gives it. */
  const row = (title, path, count, directUrl) => ({ title, url: 'https://site.example' + path, ...(count ? { subtitle: count } : {}), ...(directUrl ? { coverAuthorization: { directUrl } } : {}) });
  const names = (page) => page.items.map((item) => item.name);
  let dir;
  let store;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'jfox-people-'));
    store = new EntityStore(join(dir, 'entities.json'));
  });
  afterEach(() => removeFolder(dir));
  const merge = (rows, { language = 'zh-CN', sort = 'popular', listed, seen, entities = store } = {}) =>
    mergeActressRankingAnswers(Object.entries(rows).map(([sourceKey, items]) => ({ sourceKey, items })), entities, SOURCES, language, sort, listed, seen);
  /** Knows these pages of source `one`, and of no two names that they are one person's. */
  const apart = (pages) => ({
    recordTaxonomyBatch: () => false,
    keyOf: foldName,
    namesOf: (_kind, name) => [name],
    knownNames: () => Object.keys(pages),
    resolveTargets: (_kind, name) => (pages[name] ?? []).map((category) => ({ source: SOURCES[0], category })),
  });
  const pagesOf = (name) => store.resolveTargets('person', name, SOURCES).map((target) => target.source.key);

  test('one page of a source is one person whatever name it shows, by the name for the language', () => {
    const rows = {
      one: [row('山田花子', '/actresses/1-hanako', '1,200'), row('佐藤', '/actresses/2-sato', '80'), row('Hanako Yamada', '/actresses/1-hanako', '1,300')],
    };
    const page = merge(rows);
    assert.deepEqual(page.items, [
      { name: '山田花子', avatarUrl: null, workCount: 1300, source: 'one' },
      { name: '佐藤', avatarUrl: null, workCount: 80, source: 'one' },
    ]);
    assert.deepEqual(names(merge(rows, { language: 'en' })), ['Hanako Yamada', '佐藤']);
    assert.deepEqual(names(merge(rows, { language: 'es' })), ['Hanako Yamada', '佐藤'], 'Latin letters where they are known');
    assert.equal(store.keyOf('person', '山田花子'), store.keyOf('person', 'Hanako Yamada'));
  });

  test('a name learnt anywhere joins the rows of two sources; a second name in brackets and one in the address count', () => {
    store.recordTaxonomyBatch([
      { kind: 'person', label: '山田花子', source: 'two', category: '/models/hanako' },
      { kind: 'person', label: 'Hanako Yamada', source: 'two', category: '/models/hanako' },
    ]);
    assert.deepEqual(names(merge({ one: [row('山田花子', '/actresses/a1')], two: [row('Hanako Yamada', '/models/hanako')] })), ['山田花子']);
    assert.deepEqual(names(merge({ one: [row('佐藤 (佐藤はな)', '/actresses/a2')], two: [row('佐藤はな', '/models/sato')] })), ['佐藤']);
    assert.deepEqual(names(merge({ one: [row('Ichiko', '/actresses/' + encodeURIComponent('演员甲'))], two: [row('演员甲', '/models/kou')] })), ['演员甲']);
  });

  test('the same name in Latin letters joins rows of two sources in the list, and nothing of it is recorded', () => {
    const rows = { one: [row('山田花子', '/actresses/hanako-yamada', '300')], two: [row('Yamada Hanako', '/models/17', '900')] };
    assert.deepEqual(names(merge(rows)), ['山田花子']);
    assert.deepEqual(names(merge(rows, { language: 'en' })), ['Yamada Hanako']);
    assert.notEqual(store.keyOf('person', '山田花子'), store.keyOf('person', 'Yamada Hanako'));
    assert.deepEqual(pagesOf('山田花子'), ['one']);
    assert.deepEqual(pagesOf('Yamada Hanako'), ['two']);
  });

  test('a card for two who may be one speaks of the one it names; the other adds only what is not known of that one', () => {
    const rows = { one: [row('山田花子', '/actresses/hanako-yamada', '300', picture('a'))], two: [row('Yamada Hanako', '/models/17', '900', picture('b'))] };
    assert.deepEqual(merge(rows).items, [{ name: '山田花子', avatarUrl: picture('a'), workCount: 300, source: 'one' }]);
    assert.deepEqual(merge(rows, { language: 'en' }).items, [{ name: 'Yamada Hanako', avatarUrl: picture('b'), workCount: 900, source: 'two' }]);
    const less = { ...rows, two: [row('Yamada Hanako', '/models/17')] };
    assert.deepEqual(merge(less, { language: 'en' }).items, [{ name: 'Yamada Hanako', avatarUrl: picture('a'), workCount: 300, source: 'two' }]);
  });

  test('two people of one source whose names come out the same have a card each, by a name only they have', () => {
    const rows = { one: [row('Hanako Yamada', '/actresses/1', '40', picture('a')), row('Hanako Yamada', '/actresses/2', '30', picture('b'))] };
    const inEnglish = (more) => merge({ ...rows, ...more }, { language: 'en' });
    assert.deepEqual(names(inEnglish()), ['Hanako Yamada'], 'nothing else is known of either: one card, for the films of both');
    merge({ one: [row('山田花子', '/actresses/1'), row('山田華子', '/actresses/2')] });
    const [first, second] = [
      { name: '山田花子', avatarUrl: picture('a'), workCount: 40, source: 'one' },
      { name: '山田華子', avatarUrl: picture('b'), workCount: 30, source: 'one' },
    ];
    assert.deepEqual(inEnglish().items, [first, second]);
    for (const [name, page] of [['山田花子', '/actresses/1'], ['山田華子', '/actresses/2']]) assert.deepEqual(store.resolveTargets('person', name, SOURCES).map((target) => target.category), [page]);
    // Another source has one of them, and does not say which.
    assert.deepEqual(inEnglish({ two: [row('Hanako Yamada', '/models/17', '900')] }).items, [first, second]);
    // On a card of its own such a row has nothing of theirs.
    const seen = new Map();
    merge(rows, { seen });
    assert.deepEqual(merge({ two: [row('Hanako Yamada', '/models/17')] }, { seen }).items, [{ name: 'Hanako Yamada', avatarUrl: null, source: 'two' }]);
  });

  test('of the names only one page has, the one that says most is shown', () => {
    const [a, b] = ['/actresses/1', '/actresses/2'];
    const entities = apart({ 'H. Yamada': [a], 'Hanako Yamada': [a, b], 花: [a], 山田花子: [a], 'Hanako X. Yamada': [b], 'X. Yamada': [b] });
    assert.deepEqual(names(merge({ one: [row('Hanako Yamada', a), row('Hanako Yamada', b)] }, { entities })), ['山田花子', 'Hanako X. Yamada']);
  });

  test('what the lists said before is not lost when somebody is found by another name, or at one source only', () => {
    store.recordTaxonomyBatch(['山田花子', '山田はな', 'Yamada Hanako'].map((label) => ({ kind: 'person', label, source: 'two', category: '/models/17' })));
    const seen = new Map();
    const card = { name: '山田花子', avatarUrl: picture('a'), workCount: 40, source: 'one' };
    const list = { one: [row('山田花子', '/actresses/1', '40', picture('a')), row('佐藤', '/actresses/2', '80', picture('c'))], two: [row('Yamada Hanako', '/models/17', '30', picture('b'))] };
    assert.deepEqual(merge(list, { seen }).items[0], card);
    assert.deepEqual(merge({ '': [{ name: '山田はな' }] }, { seen }).items, [card]);
    assert.deepEqual(merge({ two: list.two }, { seen }).items, [{ ...card, avatarUrl: picture('b'), source: 'two' }], 'the number is that of the list');
    // What the source says last counts.
    merge({ one: [row('山田花子', '/actresses/1', '41')] }, { seen });
    assert.deepEqual(merge({ '': [{ name: '山田はな' }] }, { seen }).items, [{ ...card, avatarUrl: picture('b'), workCount: 41 }]);
  });

  test('a picture is an address of this app, from whichever source has one, and of an earlier page only while it works', () => {
    const elsewhere = { two: [row('佐藤', '/models/18', '1', 'https://pictures.example/a.jpg')] };
    assert.equal(merge(elsewhere).items[0].avatarUrl, null);
    assert.equal(merge({ ...elsewhere, one: [row('佐藤', '/actresses/2')], three: [row('佐藤', '/a/3', '1', picture('c'))] }).items[0].avatarUrl, picture('c'));
    // Two share a card until a later page tells them apart. The address the second came with may have expired by then: `seen` knows.
    const seen = new Map();
    const { listed } = merge({ three: [row('Hanako Satou', '/actresses/x')], two: [row('Hanako Sato', '/models/1', '40', picture('d'))] }, { seen });
    const later = (known) => merge({ two: [row('Hanako Satou', '/models/2')] }, { listed, seen: known }).items;
    assert.deepEqual(later(seen), [{ name: 'Hanako Sato', avatarUrl: picture('d'), workCount: 40, source: 'two' }]);
    assert.equal(later()[0].avatarUrl, null);
  });

  test('one page is one person also where nothing is known of the names being one', () => {
    const entities = apart({});
    const { listed } = merge({ one: [row('山田はな', '/ja/actresses/1', '40')] }, { entities });
    assert.deepEqual(names(merge({ one: [row('Hana', '/en/actresses/1'), row('佐藤', '/en/actresses/2')] }, { entities, listed })), ['佐藤']);
  });

  test('two rows of one source are two people, however alike their names are in Latin letters', () => {
    const page = merge({ one: [row('Hanako Yamada', '/actresses/1'), row('Yamada Hanako', '/actresses/2')], two: [row('山田花子', '/models/hanako-yamada')] });
    // The third belongs to one of them at most.
    assert.deepEqual(names(page), ['山田花子', 'Yamada Hanako']);
  });

  test('a page known at the other source says that two people only share the spelling', () => {
    store.recordTaxonomyBatch([{ kind: 'person', label: 'Hanako Yamada', source: 'one', category: '/actresses/9' }]);
    const page = merge({ one: [row('山田花子', '/actresses/hanako-yamada')], two: [row('Hanako Yamada', '/models/17')] });
    assert.deepEqual(names(page), ['山田花子', 'Hanako Yamada']);
  });

  test('page after page nobody comes twice, and nobody is left out for being spelled like somebody shown', () => {
    const first = merge({ one: [row('山田花子', '/actresses/hanako-yamada')] });
    assert.deepEqual(names(first), ['山田花子']);
    const second = merge({ one: [row('Yamada Hanako', '/actresses/2')], two: [row('Hanako Yamada', '/models/17')] }, { listed: first.listed });
    assert.deepEqual(names(second), ['Yamada Hanako'], 'another page of that source; the row of the other source is the one shown');
    const third = merge({ one: [row('山田花子', '/actresses/hanako-yamada')], two: [row('Hanako Yamada', '/models/17'), row('佐藤', '/models/18')] }, { listed: second.listed });
    assert.deepEqual(names(third), ['佐藤']);
    // The pages before stay as they were: a cursor may be used again.
    assert.deepEqual(names(merge({ two: [row('Hanako Yamada', '/models/17')] }, { listed: first.listed })), []);
  });

  test('somebody taken for a person shown, by the spelling alone, does not lend them the name', () => {
    const first = merge({ one: [row('Hanako Yamada', '/actresses/1')], two: [row('Yamada Hanako', '/models/17', '30')] });
    assert.deepEqual(names(first), ['Hanako Yamada']);
    // The row of the other source has been shown with that card, wherever the name comes up again...
    const again = { two: [row('Yamada Hanako', '/models/17')], three: [row('Yamada Hanako', '/actresses/x')] };
    const second = merge(again, { listed: first.listed });
    assert.deepEqual(names(second), []);
    // ...but at the source that has another page for the card it is somebody else, once, with all that was theirs.
    const third = merge({ one: [row('Yamada Hanako', '/actresses/2')] }, { listed: second.listed });
    assert.deepEqual(third.items, [{ name: 'Yamada Hanako', avatarUrl: null, workCount: 30, source: 'two' }]);
    assert.deepEqual(names(merge({ ...again, one: [row('Yamada Hanako', '/actresses/2'), row('Hanako Yamada', '/actresses/1')] }, { listed: third.listed })), []);
  });

  test('a page that comes up later takes two people apart again: the one without a card gets it then', () => {
    const first = merge({ three: [row('Hanako Satou', '/actresses/x')], two: [row('Hanako Sato', '/models/1', '40')] });
    assert.deepEqual(first.items, [{ name: 'Hanako Satou', avatarUrl: null, workCount: 40, source: 'three' }]);
    // The second source turns out to have a page for each of them.
    const next = { two: [row('佐藤', '/models/3'), row('Hanako Satou', '/models/2', '900')] };
    const second = merge(next, { listed: first.listed });
    assert.deepEqual(second.items, [
      { name: 'Hanako Sato', avatarUrl: null, workCount: 40, source: 'two' },
      { name: '佐藤', avatarUrl: null, source: 'two' },
    ]);
    assert.deepEqual(names(merge({ two: [row('Hanako Sato', '/models/1')], one: [row('Hanako Sato', '/actresses/7')] }, { listed: second.listed })), []);
    // The first page is as it was: its cursor gives the same answer again.
    assert.deepEqual(merge(next, { listed: first.listed }).items, second.items);
  });

  test('rows that link to nobody in particular are told apart by the name', () => {
    const list = ['', '/actresses', '/actresses?id=1', '/actresses?id=2'];
    const rows = ['山田花子', '佐藤', 'Hanako Yamada', 'Yamada Hanako'].map((name, index) => row(name, list[index]));
    const page = merge({ one: rows });
    assert.deepEqual(names(page), ['山田花子', '佐藤', 'Hanako Yamada', 'Yamada Hanako']);
    assert.deepEqual(names(merge({ one: rows, two: [row('佐藤', '/models/18')] }, { listed: page.listed })), []);
  });

  test('a second name that two people are said to have joins neither, nor is either shown by it', () => {
    store.recordTaxonomyBatch(['鈴木花', 'Hana Suzuki'].map((label) => ({ kind: 'person', label, source: 'one', category: '/actresses/a4' })));
    const rows = { one: [row('佐藤 (はな)', '/actresses/a1'), row('高橋 (はな)', '/actresses/a2'), row('山田 (鈴木花)', '/actresses/a3')] };
    assert.deepEqual(names(merge(rows)), ['佐藤', '高橋', '山田']);
    assert.deepEqual(names(merge(rows, { language: 'en' })), ['佐藤', '高橋', '山田']);
  });

  test('by popularity the sources take turns, and somebody both have stands where they come first', () => {
    const page = merge({ one: [row('演员甲', '/a/1'), row('演员乙', '/a/2'), row('演员丙', '/a/3')], two: [row('演员丙', '/m/1'), row('演员丁', '/m/2')] });
    assert.deepEqual(names(page), ['演员甲', '演员丙', '演员乙', '演员丁']);
  });

  test('by count: the most films first, whoever has no number last', () => {
    const page = merge({ one: [row('佐藤', '/a/1'), row('山田花子', '/a/2', '20')], two: [row('演员甲', '/m/3', '1,000')] }, { sort: 'count' });
    assert.deepEqual(names(page), ['演员甲', '山田花子', '佐藤']);
  });
});

async function getJson(t, path) {
  const res = await fetch(t.origin + path, { headers: { cookie: t.gate } });
  return { status: res.status, json: await res.json() };
}

describe('facets dedupe, facets search, and actresses fallback routes', () => {
  /** A studio of the table that is not written in capitals there. */
  const usual = KNOWN_STUDIOS.find((name) => name !== name.toUpperCase());
  let t;
  before(async () => {
    t = await startTestBackend();
    t.backend.jfox.entities.recordTaxonomyBatch([
      { kind: 'studio', label: usual.toUpperCase(), source: 'one', category: '/cn/makers/usual' },
      { kind: 'studio', label: 'Studio One<ｽﾀｼﾞｵ>', source: 'one', category: '/cn/makers/studio-one' },
      { kind: 'person', label: '山本亜花', source: 'one', category: '/cn/actresses/aika-yamamoto' },
      { kind: 'person', label: '佐藤花子', source: 'one', category: '/cn/actresses/hanako-sato' },
      { kind: 'person', label: '高橋ﾕｷ', source: 'one', category: '/cn/actresses/yuki-takahashi' },
      {
        kind: 'series',
        label: '这是一个非常非常非常非常非常非常非常非常非常非常非常非常非常非常非常非常长的剧情介绍句子不应出现在系列里',
        source: 'one',
        category: '/cn/series/too-long',
      },
      { kind: 'series', label: '系列一', source: 'one', category: '/cn/series/one' },
    ]);
  });
  after(() => t?.stop());

  test('R3b deduplicates studio variants and filters broken long series labels', async () => {
    const res = await getJson(t, '/api/v1/jfox/catalog/facets?kind=live-action');
    assert.equal(res.status, 200);
    const matches = res.json.studios.filter((s) => s.toLowerCase() === usual.toLowerCase());
    assert.deepEqual(matches, [usual], 'one entry, by the spelling of KNOWN_STUDIOS');
    assert.ok(res.json.studios.includes('Studio One'));
    assert.ok(!res.json.studios.some((s) => s.includes('<')));
    assert.ok(res.json.series.includes('系列一'));
    assert.ok(res.json.series.every((s) => s.length <= 48));
  });

  test('R3c searches cached/local studio and person values with CJK variant folding', async () => {
    const studioRes = await getJson(t, '/api/v1/jfox/catalog/facets/search?kind=live-action&facet=studio&q=' + encodeURIComponent(usual.toLowerCase()));
    assert.equal(studioRes.status, 200);
    assert.deepEqual(studioRes.json.items, [usual]);

    const personRes = await getJson(t, '/api/v1/jfox/catalog/facets/search?kind=live-action&facet=person&q=' + encodeURIComponent('山本亚花'));
    assert.equal(personRes.status, 200);
    assert.deepEqual(personRes.json.items, ['山本亜花']);

    const bad = await getJson(t, '/api/v1/jfox/catalog/facets/search?kind=live-action&facet=genre&q=abc');
    assert.equal(bad.status, 400);
  });

  test('R3d lists, filters, and paginates local actresses when no ranking board is enabled', async () => {
    const page1 = await getJson(t, '/api/v1/jfox/actresses?limit=2&sort=popular');
    assert.equal(page1.status, 200);
    assert.equal(page1.json.items.length, 2);
    assert.equal(page1.json.hasMore, true);
    assert.equal(typeof page1.json.nextCursor, 'string');

    const page2 = await getJson(t, '/api/v1/jfox/actresses?limit=2&sort=popular&cursor=' + encodeURIComponent(page1.json.nextCursor));
    assert.equal(page2.status, 200);
    assert.equal(page2.json.items.length, 1);
    assert.equal(page2.json.hasMore, false);

    const search = await getJson(t, '/api/v1/jfox/actresses?q=' + encodeURIComponent('佐藤'));
    assert.equal(search.status, 200);
    assert.deepEqual(
      search.json.items.map((item) => item.name),
      ['佐藤花子'],
    );
  });

  test('R3d says so when no source that has a directory answers, instead of an empty list', async () => {
    const { jfox } = t.backend;
    await installFromMock(jfoxClient(t.origin, t.gate), t.mock, ['jfoxmock']);
    const real = jfox.sources;
    // The mock source as one with a directory, which upstream then cannot read from it.
    jfox.sources = () =>
      new Map(
        [...real.call(jfox)].map(([key, source]) => [
          key,
          { ...source, capabilities: new Set([...source.capabilities, 'rankings']), manifest: { ...source.manifest, rankings: [{ key: 'people', kind: 'actress' }] } },
        ]),
      );
    try {
      const res = await getJson(t, '/api/v1/jfox/actresses?limit=2');
      assert.equal(res.status, 503, JSON.stringify(res.json));
      assert.equal(res.json.items, undefined);
    } finally {
      jfox.sources = real;
    }
  });
});

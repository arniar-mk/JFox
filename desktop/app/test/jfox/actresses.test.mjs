// Filter facets deduplication/search and AV actress directory fallback routes (R3b, R3c, R3d).
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { mergeActressRankingAnswers } from '../../dist/jfox/catalog.js';
import { cleanEntityDisplay, EntityStore, foldEntityName } from '../../dist/jfox/entities.js';
import { installFromMock, jfoxClient } from './client.mjs';
import { removeFolder } from './files.mjs';
import { startTestBackend } from './harness.mjs';

describe('EntityStore directory helpers', () => {
  test('cleanEntityDisplay normalizes NFKC and removes trailing <kana> markers', () => {
    assert.equal(cleanEntityDisplay('Baltan<ﾊﾞﾙﾀﾝ>'), 'Baltan');
    assert.equal(cleanEntityDisplay('篠田ﾕｳ'), '篠田ユウ');
    assert.equal(cleanEntityDisplay('  S1  NO.1 STYLE  '), 'S1 NO.1 STYLE');
  });

  test('recordTaxonomyBatch stores directory entries and resolves paths', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'jfox-tax-'));
    try {
      const store = new EntityStore(join(dir, 'entities.json'));
      const changed = store.recordTaxonomyBatch([
        { kind: 'studio', label: 'Baltan<ﾊﾞﾙﾀﾝ>', source: 'av123', category: '/cn/makers/baltan' },
        { kind: 'person', label: '篠田ﾕｳ', source: 'av123', category: '/cn/actresses/shinoda-yu' },
      ]);
      assert.equal(changed, true);
      assert.deepEqual(store.knownNames('studio'), ['Baltan']);
      assert.deepEqual(store.knownNames('person'), ['篠田ユウ']);
      assert.deepEqual(
        store.resolveTargets('person', '篠田ユウ', [{ key: 'av123' }]).map((t) => t.category),
        ['/cn/actresses/shinoda-yu'],
      );
    } finally {
      await removeFolder(dir);
    }
  });

  test('foldEntityName expands Japanese iteration mark and common CJK variants', () => {
    assert.equal(foldEntityName('佐々木アキ'), foldEntityName('佐佐木あき'));
    assert.equal(foldEntityName('浜崎真緒'), foldEntityName('滨崎真绪'));
    assert.equal(foldEntityName('篠田ユウ'), foldEntityName('筱田ゆう'));
    assert.equal(foldEntityName('蓮実クレア'), foldEntityName('莲实くれあ'));
  });

  test('mergeActressRankingAnswers merges cross-script slugs, romanization, links aliases, and sorts by count', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'jfox-merge-'));
    try {
      const store = new EntityStore(join(dir, 'entities.json'));
      const seen = new Set();
      const answers = [
        {
          sourceKey: 'missav',
          items: [
            {
              title: '大槻响',
              subtitle: '3634',
              url: 'https://missav.ai/dm6681/cn/actresses/%E5%A4%A7%E6%A7%BB%E3%81%B2%E3%81%B3%E3%81%8D',
              coverAuthorization: { directUrl: '/api/v1/media/direct/missav-1' },
            },
            {
              title: 'Hibiki Otsuki',
              subtitle: '120',
              url: 'https://missav.ai/dm999/en/actresses/hibiki-ohtsuki',
              coverAuthorization: { directUrl: '/api/v1/media/direct/en-1' },
            },
          ],
        },
        {
          sourceKey: 'av123',
          items: [
            {
              title: '大槻ヒビキ',
              subtitle: '1688',
              url: 'https://123av.com/cn/actresses/hibiki-ohtsuki',
              coverAuthorization: { directUrl: '/api/v1/media/direct/av123-1' },
            },
            {
              title: '波多野結衣',
              subtitle: '5750',
              url: 'https://123av.com/cn/actresses/yui-hatano',
              coverAuthorization: { directUrl: '/api/v1/media/direct/av123-2' },
            },
          ],
        },
      ];
      const merged = mergeActressRankingAnswers(answers, store, 'zh-CN', 'count', seen);
      for (const key of merged.keysToMark) seen.add(key);

      assert.deepEqual(
        merged.items.map((item) => ({ name: item.name, workCount: item.workCount })),
        [
          { name: '波多野結衣', workCount: 5750 },
          { name: '大槻响', workCount: 3634 },
        ],
      );
      const targets = store.resolveTargets('person', '大槻响', [{ key: 'missav' }, { key: 'av123' }]);
      assert.deepEqual(
        targets.map((t) => [t.source.key, t.category]),
        [
          ['missav', '/dm6681/cn/actresses/%E5%A4%A7%E6%A7%BB%E3%81%B2%E3%81%B3%E3%81%8D'],
          ['av123', '/cn/actresses/hibiki-ohtsuki'],
        ],
      );

      // Subsequent page with the other script must not re-emit already seen actress.
      const page2 = mergeActressRankingAnswers(
        [
          {
            sourceKey: 'av123',
            items: [{ title: '大槻ヒビキ', subtitle: '1688', url: 'https://123av.com/cn/actresses/hibiki-ohtsuki' }],
          },
        ],
        store,
        'zh-CN',
        'count',
        seen,
      );
      assert.deepEqual(page2.items, []);
    } finally {
      await removeFolder(dir);
    }
  });
});

async function getJson(t, path) {
  const res = await fetch(t.origin + path, { headers: { cookie: t.gate } });
  return { status: res.status, json: await res.json() };
}

describe('facets dedupe, facets search, and actresses fallback routes', () => {
  let t;
  before(async () => {
    t = await startTestBackend();
    t.backend.jfox.entities.recordTaxonomyBatch([
      { kind: 'studio', label: 'DAHLIA', source: 'av123', category: '/cn/makers/dahlia' },
      { kind: 'studio', label: 'Baltan<ﾊﾞﾙﾀﾝ>', source: 'av123', category: '/cn/makers/baltan' },
      { kind: 'person', label: '三上悠亜', source: 'av123', category: '/cn/actresses/yua-mikami' },
      { kind: 'person', label: '波多野結衣', source: 'av123', category: '/cn/actresses/yui-hatano' },
      { kind: 'person', label: '篠田ﾕｳ', source: 'av123', category: '/cn/actresses/shinoda-yu' },
      {
        kind: 'series',
        label: '这是一个非常非常非常非常非常非常非常非常非常非常非常非常非常非常非常非常长的剧情介绍句子不应出现在系列里',
        source: 'av123',
        category: '/cn/series/too-long',
      },
      { kind: 'series', label: '人妻秘書', source: 'av123', category: '/cn/series/secretary' },
    ]);
  });
  after(() => t?.stop());

  test('R3b deduplicates studio variants and filters broken long series labels', async () => {
    const res = await getJson(t, '/api/v1/jfox/catalog/facets?kind=live-action');
    assert.equal(res.status, 200);
    const dahliaMatches = res.json.studios.filter((s) => s.toLowerCase() === 'dahlia');
    assert.equal(dahliaMatches.length, 1, 'DAHLIA and Dahlia must collapse to one entry');
    assert.equal(dahliaMatches[0], 'Dahlia', 'canonical KNOWN_STUDIOS spelling wins');
    assert.ok(res.json.studios.includes('Baltan'));
    assert.ok(!res.json.studios.some((s) => s.includes('<ﾊﾞﾙﾀﾝ>')));
    assert.ok(res.json.series.includes('人妻秘書'));
    assert.ok(res.json.series.every((s) => s.length <= 48));
  });

  test('R3c searches cached/local studio and person values with CJK variant folding', async () => {
    const studioRes = await getJson(t, '/api/v1/jfox/catalog/facets/search?kind=live-action&facet=studio&q=dahl');
    assert.equal(studioRes.status, 200);
    assert.deepEqual(studioRes.json.items, ['Dahlia']);

    const personRes = await getJson(t, '/api/v1/jfox/catalog/facets/search?kind=live-action&facet=person&q=' + encodeURIComponent('三上悠亚'));
    assert.equal(personRes.status, 200);
    assert.ok(personRes.json.items.includes('三上悠亜'));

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

    const search = await getJson(t, '/api/v1/jfox/actresses?q=' + encodeURIComponent('波多野'));
    assert.equal(search.status, 200);
    assert.deepEqual(
      search.json.items.map((item) => item.name),
      ['波多野結衣'],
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

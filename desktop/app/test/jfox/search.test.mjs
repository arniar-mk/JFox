// Search semantics on the index (spec M8 3.9), rule by rule, on a small index of the test's
// own; the live part (per-word hits, the word cache) is in catalog.test.mjs.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { normalizeCode } from '../../dist/jfox/libs.js';
import { liveWords, readQuery, relevance, searchIndex } from '../../dist/jfox/search.js';

const canonical = (code) => normalizeCode(code);
const title = (id, fields = {}) => {
  const value = { id, kind: 'live-action', code: id.startsWith('~') ? null : id, names: [], cast: [], series: null, studio: null, director: null, genres: [], releaseDate: null, runtimeMinutes: null, ...fields };
  return { ...value, summary: { id } };
};
const INDEX = [
  title('MOCK-101', { names: ['カラーバーの午後'], cast: ['試験 花子', '模擬 太郎'], series: 'テストパターン', studio: 'Studio', director: '見本 一郎', genres: ['テスト映像', 'カラーバー'], releaseDate: '2026-01-10', runtimeMinutes: 60 }),
  title('MOCK-102', { names: ['ビープ音は十秒ごとに'], cast: ['試験 花子'], series: 'テストパターン', director: '見本 一郎', genres: ['ビープ音'], releaseDate: '2026-01-24', runtimeMinutes: 120 }),
  title('MOCK-103', { names: ['フレームのテスト旅'], cast: ['仮名 さくら'], series: '同期テスト', director: '見本 二葉', releaseDate: '2025-02-07', runtimeMinutes: 90 }),
  // Nothing known but its name: a live search found it for some words.
  title('~vid~eA', { names: ['名前だけ'] }),
  title('ANIM-001', { kind: 'animation', names: ['アニメ'], releaseDate: '2024-01-01' }),
];
const run = (query, hits = new Map()) => searchIndex(INDEX, { tokens: [], ...query }, hits, canonical);
const found = (query, hits) => run(query, hits).titles.map((item) => item.id);

describe('reading a SearchRequest', () => {
  test('a valid query passes; shapes, lengths, limits and kinds are checked', () => {
    assert.deepEqual(readQuery({ tokens: [{ type: 'code', value: 'mock101', negated: true }], kind: 'live-action', sort: 'relevance', limit: 0, offset: 3 }), {
      tokens: [{ type: 'code', value: 'mock101', negated: true }],
      kind: 'live-action',
      sort: 'relevance',
      limit: 0,
      offset: 3,
    });
    const bad = [
      null,
      { tokens: 'x' },
      { tokens: Array.from({ length: 33 }, () => ({ type: 'keyword', value: 'a' })) },
      { tokens: [{ type: 'keyword', value: '' }] },
      { tokens: [{ type: 'keyword', value: 'x'.repeat(257) }] },
      { tokens: [{ type: 'keyword', value: 'a', negated: false }] },
      { tokens: [{ type: 'nonsense', value: 'a' }] },
      { tokens: [{ type: 'kind', value: 'comic' }] },
      { tokens: [{ type: 'releasedFrom', year: 'x' }] },
      { tokens: [{ type: 'dialogue', level: 'medium' }] },
      { tokens: [], limit: 2001 },
      { tokens: [], offset: -1 },
      { tokens: [], sort: 'random' },
      { tokens: [], kind: 'comic' },
    ];
    for (const query of bad) assert.throws(() => readQuery(query), { code: 'BAD_REQUEST', statusCode: 400 }, JSON.stringify(query));
  });

  test('the words searched live: wanted code (canonical), keyword, person, series, director, studio, genre, similarTo; each once, at most 8', () => {
    assert.deepEqual(
      liveWords(
        [
          { type: 'code', value: 'mock101' },
          { type: 'keyword', value: 'a' },
          { type: 'person', value: 'b', negated: true },
          { type: 'releasedFrom', year: 2020 },
          { type: 'person', value: 'c' },
          { type: 'keyword', value: 'a' },
          { type: 'series', value: 'd' },
          { type: 'director', value: 'e' },
          { type: 'studio', value: 'f' },
          { type: 'genre', value: 'g' },
          { type: 'similarTo', value: 'h' },
          { type: 'keyword', value: 'i' },
          { type: 'keyword', value: 'j' },
        ],
        canonical,
      ),
      ['MOCK-101', 'a', 'c', 'd', 'e', 'f', 'g', 'h'],
    );
  });

  test('unwanted words are searched too, after the wanted ones: a negated person, series, director, studio, genre or keyword (not a code or similarTo)', () => {
    assert.deepEqual(
      liveWords(
        [
          { type: 'person', value: 'b', negated: true },
          { type: 'keyword', value: 'a' },
          { type: 'code', value: 'mock102', negated: true },
          { type: 'similarTo', value: 's', negated: true },
          { type: 'series', value: 'c', negated: true },
          { type: 'keyword', value: 'a', negated: true },
          { type: 'director', value: 'd', negated: true },
          { type: 'studio', value: 'e', negated: true },
          { type: 'genre', value: 'f', negated: true },
          { type: 'keyword', value: 'g', negated: true },
        ],
        canonical,
      ),
      ['a', 'b', 'c', 'd', 'e', 'f', 'g'],
    );
  });
});

describe('matching (step 3)', () => {
  test('keyword: folded, in the code, a name, a person, series, studio, director or genre; or the word found the title live', () => {
    assert.deepEqual(found({ tokens: [{ type: 'keyword', value: 'からーばー' }] }), ['MOCK-101'], 'katakana folded to hiragana');
    assert.deepEqual(found({ tokens: [{ type: 'keyword', value: 'mock-10' }] }), ['MOCK-102', 'MOCK-101', 'MOCK-103']);
    assert.deepEqual(found({ tokens: [{ type: 'keyword', value: '見本' }] }), ['MOCK-102', 'MOCK-101', 'MOCK-103']);
    assert.deepEqual(found({ tokens: [{ type: 'keyword', value: 'zzz' }] }), []);
    assert.deepEqual(found({ tokens: [{ type: 'keyword', value: 'zzz' }] }, new Map([['zzz', new Set(['~vid~eA'])]])), ['~vid~eA']);
  });

  test('code: canonical keys equal; negated it excludes', () => {
    assert.deepEqual(found({ tokens: [{ type: 'code', value: 'mock00101' }] }), ['MOCK-101']);
    assert.deepEqual(found({ tokens: [{ type: 'code', value: 'MOCK-101', variant: 'sub' }] }), ['MOCK-101'], 'a variant is the same title');
    assert.deepEqual(found({ tokens: [{ type: 'code', value: 'mock101', negated: true }], kind: 'live-action' }), ['MOCK-102', 'MOCK-103', '~vid~eA']);
  });

  test('person, series, director, studio, genre: equality; an unknown field matches the word\'s live hits', () => {
    const hits = new Map([
      ['試験 花子', new Set(['~vid~eA', 'MOCK-103'])],
      ['テストパターン', new Set(['~vid~eA'])],
    ]);
    assert.deepEqual(found({ tokens: [{ type: 'person', value: '試験 花子' }] }, hits), ['MOCK-102', 'MOCK-101', '~vid~eA'], 'MOCK-103 has a cast, so a hit does not count');
    assert.deepEqual(found({ tokens: [{ type: 'series', value: 'テストパターン' }] }, hits), ['MOCK-102', 'MOCK-101', '~vid~eA']);
    assert.deepEqual(found({ tokens: [{ type: 'director', value: '見本 二葉' }] }), ['MOCK-103']);
    assert.deepEqual(found({ tokens: [{ type: 'studio', value: 'Studio' }] }), ['MOCK-101']);
    assert.deepEqual(found({ tokens: [{ type: 'genre', value: 'ビープ音' }] }), ['MOCK-102']);
    assert.deepEqual(found({ tokens: [{ type: 'person', value: '試験 花子', negated: true }], kind: 'live-action' }), ['MOCK-103', '~vid~eA']);
  });

  test('kind: a wanted kind token wins over the selected kind', () => {
    assert.deepEqual(found({ kind: 'live-action' }), ['MOCK-102', 'MOCK-101', 'MOCK-103', '~vid~eA']);
    assert.deepEqual(found({ kind: 'live-action', tokens: [{ type: 'kind', value: 'animation' }] }), ['ANIM-001']);
    assert.deepEqual(found({ kind: 'animation', tokens: [{ type: 'kind', value: 'animation', negated: true }] }), []);
  });

  test('years and runtime: as MockApi, unknown values never match', () => {
    assert.deepEqual(found({ kind: 'live-action', tokens: [{ type: 'releasedFrom', year: 2026 }] }), ['MOCK-102', 'MOCK-101']);
    assert.deepEqual(found({ kind: 'live-action', tokens: [{ type: 'releasedUntil', year: 2025 }] }), ['MOCK-103']);
    assert.deepEqual(found({ tokens: [{ type: 'minRuntime', minutes: 90 }] }), ['MOCK-102', 'MOCK-103']);
    assert.deepEqual(found({ tokens: [{ type: 'maxRuntime', minutes: 60 }] }), ['MOCK-101']);
  });

  test('subtitles, subtitle language and dialogue match nothing before M9, and negated everything', () => {
    for (const token of [{ type: 'hasSubtitles' }, { type: 'subtitleLanguage', value: 'zh' }, { type: 'dialogue', level: 'high' }]) {
      assert.deepEqual(found({ tokens: [token] }), [], token.type);
      assert.equal(run({ tokens: [{ ...token, negated: true }] }).total, INDEX.length, token.type);
    }
  });

  test('similarTo: titles sharing a series or a director with what the value names', () => {
    assert.deepEqual(found({ tokens: [{ type: 'similarTo', value: 'mock101' }] }), ['MOCK-102', 'MOCK-101']);
    assert.deepEqual(found({ tokens: [{ type: 'similarTo', value: '仮名 さくら' }] }), ['MOCK-103']);
    assert.deepEqual(found({ tokens: [{ type: 'similarTo', value: 'nobody' }] }), []);
  });

  test('similarTo and code read the pool once per token, not once per title: 4,000 titles answer in well under 100 ms', () => {
    // R7 runs on the main process, which also serves the UI and every media read.
    const labels = new Set(Array.from({ length: 40 }, (_, n) => 'LBL' + String.fromCharCode(65 + (n % 26)) + (n >= 26 ? 'X' : '')));
    const withLabels = (code) => normalizeCode(code, { labels });
    const pool = Array.from({ length: 4000 }, (_, i) => {
      const code = [...labels][i % labels.size] + '-' + String(100 + i);
      return title(code, { names: ['タイトル ' + i], cast: ['俳優' + (i % 300)], series: i % 7 ? null : 'シリーズ' + (i % 50), studio: 'スタジオ' + (i % 20), genres: ['ドラマ'], releaseDate: '2024-01-01', runtimeMinutes: 120 });
    });
    const timed = (token) => {
      const started = performance.now();
      const result = searchIndex(pool, { tokens: [token] }, new Map(), withLabels);
      return { ms: performance.now() - started, total: result.total };
    };
    // The anchors (cast 俳優7: titles 7, 307, …, 3907) share the series シリーズ7 (titles 7 and 2107),
    // which titles 7, 357, …, 3857 carry.
    const similar = timed({ type: 'similarTo', value: '俳優7' });
    assert.equal(similar.total, 12);
    assert.ok(similar.ms < 100, 'similarTo took ' + similar.ms.toFixed(0) + ' ms');
    const code = timed({ type: 'code', value: 'lblc-102' });
    assert.equal(code.total, 1);
    assert.ok(code.ms < 100, 'code took ' + code.ms.toFixed(0) + ' ms');
  });

  test('a negated person, series, director, studio, genre or keyword excludes every title its live search found, whatever the stored field says', () => {
    // List items carry no cast: a live search for the name is what knows who is in them.
    const hits = new Map([
      ['試験 花子', new Set(['~vid~eA', 'MOCK-103'])],
      ['テストパターン', new Set(['~vid~eA'])],
      ['見本 二葉', new Set(['~vid~eA'])],
      ['Studio', new Set(['MOCK-103'])],
      ['ビープ音', new Set(['MOCK-103'])],
    ]);
    const live = { kind: 'live-action' };
    assert.deepEqual(found({ ...live, tokens: [{ type: 'person', value: '試験 花子', negated: true }] }, hits), []);
    assert.deepEqual(found({ ...live, tokens: [{ type: 'series', value: 'テストパターン', negated: true }] }, hits), ['MOCK-103']);
    assert.deepEqual(found({ ...live, tokens: [{ type: 'director', value: '見本 二葉', negated: true }] }, hits), ['MOCK-102', 'MOCK-101']);
    assert.deepEqual(found({ ...live, tokens: [{ type: 'studio', value: 'Studio', negated: true }] }, hits), ['MOCK-102', '~vid~eA']);
    assert.deepEqual(found({ ...live, tokens: [{ type: 'genre', value: 'ビープ音', negated: true }] }, hits), ['MOCK-101', '~vid~eA']);
    // Wanted, a hit still counts only where the field is unknown.
    assert.deepEqual(found({ ...live, tokens: [{ type: 'person', value: '試験 花子' }] }, hits), ['MOCK-102', 'MOCK-101', '~vid~eA']);
  });
});

describe('order and paging (steps 4 and 5)', () => {
  test('newest by default (unknown dates last, then id); relevance as MockApi, ties newest; dialogue falls back to newest', () => {
    assert.deepEqual(found({}), ['MOCK-102', 'MOCK-101', 'MOCK-103', 'ANIM-001', '~vid~eA']);
    assert.deepEqual(found({ sort: 'dialogue' }), found({}));
    const tokens = [{ type: 'keyword', value: 'カラーバーの午後' }];
    assert.equal(relevance(INDEX[0], tokens), 6, 'a name equal to the word');
    assert.equal(relevance(INDEX[0], [{ type: 'keyword', value: 'カラー' }]), 4, 'in a name');
    assert.equal(relevance(INDEX[0], [{ type: 'keyword', value: '花子' }]), 2, 'in the cast');
    assert.equal(relevance(INDEX[1], [{ type: 'keyword', value: 'ビープ音' }]), 4);
    assert.equal(relevance(INDEX[0], [{ type: 'keyword', value: 'テスト映像' }]), 1, 'in a genre');
    assert.deepEqual(found({ sort: 'relevance', tokens: [{ type: 'keyword', value: 'テスト' }] }), ['MOCK-103', 'MOCK-102', 'MOCK-101']);
  });

  test('total before paging; limit 0 gives the total only; offset and limit pages add up', () => {
    assert.deepEqual(run({ limit: 0 }), { titles: [], total: 5 });
    const pages = [0, 2, 4].map((offset) => found({ offset, limit: 2 }));
    assert.deepEqual(pages.flat(), found({}));
    assert.equal(run({ offset: 2, limit: 2 }).total, 5);
  });

  test('categoryHits lets wanted genre tokens match live category feeds even when stored genres differ', () => {
    const categoryHits = new Map([['中文字幕', new Set(['MOCK-103'])]]);
    const res = searchIndex(
      INDEX,
      { tokens: [{ type: 'genre', value: '中文字幕' }] },
      new Map(),
      canonical,
      categoryHits,
    );
    assert.deepEqual(
      res.titles.map((item) => item.id),
      ['MOCK-103'],
    );
  });

  test('readQuery accepts popular, longest and shortest sorts', () => {
    for (const sort of ['relevance', 'popular', 'newest', 'longest', 'shortest', 'dialogue']) {
      assert.equal(readQuery({ tokens: [], sort }).sort, sort);
    }
    assert.throws(() => readQuery({ tokens: [], sort: 'random' }));
  });

  test('newest orders unknown dates by seenAt desc; liveSortedNewest honors liveRank', () => {
    const pool = [
      title('AAA-001', { releaseDate: null, seenAt: '2026-01-01T00:00:00Z' }),
      title('BBB-002', { releaseDate: null, seenAt: '2026-05-01T00:00:00Z' }),
      title('CCC-003', { releaseDate: '2025-12-01', seenAt: '2025-12-01T00:00:00Z' }),
    ];
    assert.deepEqual(
      searchIndex(pool, { tokens: [], sort: 'newest' }, new Map(), canonical).titles.map((t) => t.id),
      ['CCC-003', 'BBB-002', 'AAA-001'],
    );
    const liveRank = new Map([
      ['AAA-001', 0],
      ['CCC-003', 1],
    ]);
    assert.deepEqual(
      searchIndex(pool, { tokens: [], sort: 'newest' }, new Map(), canonical, undefined, { liveRank, liveSortedNewest: true }).titles.map((t) => t.id),
      ['AAA-001', 'CCC-003', 'BBB-002'],
    );
  });

  test('popular ranks liveRank first, then hotRank, then sourceCount desc, then newest', () => {
    const pool = [
      title('T-NEW', { releaseDate: '2026-05-01', sourceCount: 1 }),
      title('T-MULTI', { releaseDate: '2024-01-01', sourceCount: 3 }),
      title('T-HOT', { releaseDate: '2024-01-01', sourceCount: 1, hotRank: 0 }),
      title('T-LIVE', { releaseDate: '2023-01-01', sourceCount: 1 }),
    ];
    const liveRank = new Map([['T-LIVE', 0]]);
    assert.deepEqual(
      searchIndex(pool, { tokens: [], sort: 'popular' }, new Map(), canonical, undefined, { liveRank }).titles.map((t) => t.id),
      ['T-LIVE', 'T-HOT', 'T-MULTI', 'T-NEW'],
    );
  });

  test('longest and shortest order positive runtimeMinutes with null and 0 always last', () => {
    const pool = [
      title('R-NULL', { runtimeMinutes: null, releaseDate: '2026-01-01' }),
      title('R-ZERO', { runtimeMinutes: 0, releaseDate: '2025-01-01' }),
      title('R-SHORT', { runtimeMinutes: 45 }),
      title('R-LONG', { runtimeMinutes: 180 }),
      title('R-MID', { runtimeMinutes: 110 }),
    ];
    assert.deepEqual(
      searchIndex(pool, { tokens: [], sort: 'longest' }, new Map(), canonical).titles.map((t) => t.id),
      ['R-LONG', 'R-MID', 'R-SHORT', 'R-NULL', 'R-ZERO'],
    );
    assert.deepEqual(
      searchIndex(pool, { tokens: [], sort: 'shortest' }, new Map(), canonical).titles.map((t) => t.id),
      ['R-SHORT', 'R-MID', 'R-LONG', 'R-NULL', 'R-ZERO'],
    );
  });

  test('relevance breaks ties with liveRank bonus without overriding stronger match tiers', () => {
    const pool = [
      title('EXACT', { names: ['テスト'], releaseDate: '2024-01-01' }),
      title('PART-A', { names: ['テストA'], releaseDate: '2026-01-01' }),
      title('PART-B', { names: ['テストB'], releaseDate: '2025-01-01' }),
    ];
    const liveRank = new Map([
      ['PART-B', 0],
      ['PART-A', 20],
    ]);
    assert.deepEqual(
      searchIndex(pool, { tokens: [{ type: 'keyword', value: 'テスト' }], sort: 'relevance' }, new Map(), canonical, undefined, { liveRank }).titles.map((t) => t.id),
      ['EXACT', 'PART-B', 'PART-A'],
    );
  });

  test('exact entityHits ignores fuzzy hits, folds CJK variants in cast, and strictFallback drops wrong actresses', () => {
    const pool = [
      title('EXACT-1', { names: ['作品一'], cast: [] }),
      title('CAST-VAR', { names: ['作品二'], cast: ['瀬户环奈'] }),
      title('FUZZY-BAD', { names: ['BKD-248 真田沙耶子'], cast: [] }),
      title('FUZZY-GOOD', { names: ['JUR-102 山田ゆり'], cast: [] }),
    ];
    const hits = new Map([
      ['山田ゆり', new Set(['FUZZY-BAD', 'FUZZY-GOOD'])],
      ['瀬戸環奈', new Set(['FUZZY-BAD'])],
    ]);
    // Exact taxonomy mode: only entityHits + alias-matched cast pass; fuzzy hits ignored.
    const exact = searchIndex(
      pool,
      { tokens: [{ type: 'person', value: '瀬戸環奈' }] },
      hits,
      canonical,
      undefined,
      { entity: { entityHits: new Map([['person\0瀬戸環奈', new Set(['EXACT-1'])]]) } },
    );
    assert.deepEqual(exact.titles.map((t) => t.id).sort(), ['CAST-VAR', 'EXACT-1']);

    // Strict fallback mode: rejects fuzzy hits whose title does not contain the person's name.
    const strict = searchIndex(
      pool,
      { tokens: [{ type: 'person', value: '山田ゆり' }] },
      hits,
      canonical,
      undefined,
      { entity: { strictFallback: new Set(['person\0山田ゆり']) } },
    );
    assert.deepEqual(strict.titles.map((t) => t.id), ['FUZZY-GOOD']);
  });
});

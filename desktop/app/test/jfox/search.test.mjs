// Search semantics on the index (spec M8 3.9), rule by rule, on a small index of the test's
// own; the live part (per-word hits, the word cache) is in catalog.test.mjs.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { createNameIndex, foldName, normalizeCode } from '../../dist/jfox/libs.js';
import { liveSubjects, nameFinder, nameKey, readQuery, relevance, searchIndex, tellingNames } from '../../dist/jfox/search.js';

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
const values = (tokens, wanted) => liveSubjects(tokens, canonical).filter((subject) => subject.wanted === wanted).map(({ value }) => value);

/** What the backend's store of names tells the search: who goes by which names. */
const NAMES = createNameIndex([
  { kind: 'person', names: ['山田花子', 'Hanako Yamada', '山田はな'] },
  { kind: 'person', names: ['佐藤一', 'Hajime Sato'] },
  { kind: 'series', names: ['系列一', 'Series One'] },
  { kind: 'director', names: ['监督甲', 'Director Ko'] },
  { kind: 'studio', names: ['片商一', 'Studio One'] },
]);
const people = { keyOf: NAMES.key, namesOf: NAMES.names };

describe('reading a SearchRequest', () => {
  test('a valid query passes; shapes, lengths, limits and kinds are checked', () => {
    const valid = { tokens: [{ type: 'code', value: 'mock101', negated: true }], kind: 'live-action', sort: 'relevance', limit: 0, offset: 3, shown: ['MOCK-101', '~vid~eA'] };
    assert.deepEqual(readQuery({ ...valid, unknown: 1 }), valid);
    const ids = (count) => Array.from({ length: count }, (_, n) => 'MOCK-' + n);
    assert.equal(readQuery({ tokens: [], shown: ids(2000) }).shown.length, 2000);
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
      { tokens: [], shown: 'MOCK-101' },
      { tokens: [], shown: [101] },
      { tokens: [], shown: [''] },
      { tokens: [], shown: ['x'.repeat(513)] },
      { tokens: [], shown: ids(2001) },
    ];
    for (const query of bad) assert.throws(() => readQuery(query), { code: 'BAD_REQUEST', statusCode: 400 }, JSON.stringify(query));
  });

  test('what is asked live: wanted code (canonical), keyword, person, series, director, studio, genre, similarTo; each once', () => {
    assert.deepEqual(
      values(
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
        ],
        true,
      ),
      ['MOCK-101', 'a', 'c', 'd', 'e', 'f', 'g', 'h'],
    );
  });

  test('the unwanted are asked for too, after the wanted: a negated person, series, director, studio, genre or keyword (not a code or similarTo)', () => {
    const tokens = [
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
    ];
    assert.deepEqual(values(tokens, true), ['a']);
    assert.deepEqual(values(tokens, false), ['b', 'c', 'd', 'e', 'f', 'g']);
    assert.deepEqual(liveSubjects(tokens, canonical).map(({ value }) => value), ['a', 'b', 'c', 'd', 'e', 'f', 'g']);
  });

  test('two names of one person, or two words for one genre, are asked for once; a keyword of the same text is another thing', () => {
    const tokens = [
      { type: 'person', value: '山田花子' },
      { type: 'person', value: '山田 花子（山田はな）' },
      { type: 'person', value: 'Hanako Yamada' },
      { type: 'genre', value: '恋爱' },
      { type: 'genre', value: 'Romance' },
      { type: 'keyword', value: '山田花子' },
    ];
    // Without a store the spelling tells, and for genres the table.
    assert.deepEqual(values(tokens, true), ['山田花子', 'Hanako Yamada', '恋爱', '山田花子']);
    assert.deepEqual(liveSubjects(tokens, canonical, people.keyOf).map(({ kind, value }) => [kind, value]), [
      ['person', '山田花子'],
      ['genre', '恋爱'],
      [null, '山田花子'],
    ]);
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

  test('similarTo, code and person work out once per value what they need, not once per title: 4,000 titles answer in well under 100 ms', () => {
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
    const person = timed({ type: 'person', value: '俳優7' });
    assert.equal(person.total, 14);
    assert.ok(person.ms < 100, 'person took ' + person.ms.toFixed(0) + ' ms');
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

  test('what a list shows already stays at its place in every order, as far as it matches; what is new comes after it, in the order asked for', () => {
    const shown = ['~vid~eA', 'MOCK-101'];
    const grown = (query) => {
      const places = new Map([...shown, 'MOCK-999'].map((id, place) => [id, place]));
      const { titles, total } = searchIndex(INDEX, { tokens: [], ...query }, new Map(), canonical, { shown: places });
      return [titles.map(({ id }) => id), total];
    };
    for (const sort of [undefined, 'relevance', 'popular', 'newest', 'longest', 'shortest', 'dialogue']) {
      assert.deepEqual(grown({ sort }), [[...shown, ...found({ sort }).filter((id) => !shown.includes(id))], INDEX.length], sort);
    }
    assert.deepEqual(grown({ limit: 3 }), [[...shown, 'MOCK-102'], INDEX.length], 'the limit counts them');
    assert.deepEqual(grown({ tokens: [{ type: 'releasedFrom', year: 2026 }] }), [['MOCK-101', 'MOCK-102'], 2]);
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
      searchIndex(pool, { tokens: [], sort: 'newest' }, new Map(), canonical, { liveRank, liveSortedNewest: true }).titles.map((t) => t.id),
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
      searchIndex(pool, { tokens: [], sort: 'popular' }, new Map(), canonical, { liveRank }).titles.map((t) => t.id),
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
      searchIndex(pool, { tokens: [{ type: 'keyword', value: 'テスト' }], sort: 'relevance' }, new Map(), canonical, { liveRank }).titles.map((t) => t.id),
      ['EXACT', 'PART-B', 'PART-A'],
    );
  });
});

describe('people, series, directors, studios and genres are told by who or what they are, not by the name given', () => {
  const POOL = [
    title('JFX-201', { cast: ['山田花子'], series: '系列一', director: '监督甲', studio: '片商一', genres: ['恋爱'], releaseDate: '2026-01-06' }),
    title('JFX-202', { cast: ['佐藤一', 'Hanako Yamada'], series: 'Series One', director: 'Director Ko', studio: 'STUDIO ONE', genres: ['Romance'], releaseDate: '2026-01-05' }),
    title('JFX-203', { cast: ['山田花子（山田はな）'], releaseDate: '2026-01-04' }),
    title('JFX-204', { cast: ['佐藤一'], series: '系列二', director: '监督乙', studio: '片商二', genres: ['剧情'], releaseDate: '2026-01-03' }),
    // List items: nothing is known but a name.
    title('JFX-205', { names: ['作品五 山田はな'], releaseDate: '2026-01-02' }),
    title('JFX-206', { names: ['作品六'], releaseDate: '2026-01-01' }),
  ];
  const ALL = POOL.map(({ id }) => id);
  const ids = (tokens, { hits = new Map(), ...entity } = people) => searchIndex(POOL, { tokens }, hits, canonical, { entity }).titles.map(({ id }) => id);
  const at = (kind, value) => nameKey(kind, NAMES.key(kind, value));
  const NAMED = [
    ['person', ['山田花子', 'Hanako Yamada', '山田はな', '山田花子 (山田はな)', '山田 花子', 'HANAKO YAMADA'], ['JFX-201', 'JFX-202', 'JFX-203']],
    ['series', ['系列一', 'Series One', 'SERIES ONE'], ['JFX-201', 'JFX-202']],
    ['director', ['监督甲', 'Director Ko'], ['JFX-201', 'JFX-202']],
    ['studio', ['片商一', 'Studio One', 'studio-one'], ['JFX-201', 'JFX-202']],
    ['genre', ['恋爱', 'Romance', 'romance'], ['JFX-201', 'JFX-202']],
  ];

  test('every name finds the same titles, and unwanted leaves the same ones out', () => {
    for (const [type, names, expected] of NAMED) {
      for (const value of names) {
        assert.deepEqual(ids([{ type, value }]), expected, type + ' ' + value);
        assert.deepEqual(ids([{ type, value, negated: true }]), ALL.filter((id) => !expected.includes(id)), 'not ' + type + ' ' + value);
      }
      assert.deepEqual(ids(names.map((value) => ({ type, value }))), expected, 'all the names of one at once are one condition');
    }
  });

  test('so do the titles the sources gave for it: from its pages, or from a search for its names', () => {
    for (const [type, names, expected] of NAMED) {
      const found = new Map([[at(type, names[0]), new Set(['JFX-204', 'JFX-206'])]]);
      for (const value of names) {
        assert.deepEqual(ids([{ type, value }], { ...people, entityHits: found }), [...expected, 'JFX-204', 'JFX-206'], 'on a page: ' + type + ' ' + value);
        assert.deepEqual(ids([{ type, value }], { ...people, nameHits: found }), [...expected, 'JFX-206'], 'found by name, where the title does not say otherwise: ' + type + ' ' + value);
        const without = ALL.filter((id) => !expected.includes(id) && id !== 'JFX-204' && id !== 'JFX-206');
        assert.deepEqual(ids([{ type, value, negated: true }], { ...people, entityHits: found }), without, 'unwanted, on a page: ' + type + ' ' + value);
        assert.deepEqual(ids([{ type, value, negated: true }], { ...people, nameHits: found }), without, 'unwanted, found by name: ' + type + ' ' + value);
      }
    }
  });

  test('similarTo: whoever is named by another name, and titles of the series or director under another name', () => {
    for (const value of ['山田花子', 'Hanako Yamada', 'JFX-201', 'JFX-202', '系列一', 'Series One', '片商一', 'Studio One', 'Director Ko']) {
      assert.deepEqual(ids([{ type: 'similarTo', value }]), ['JFX-201', 'JFX-202'], value);
    }
  });

  test('a title a search for a person found must have one of the names in its own, one on a page need not; with pages, what the words found does not count', () => {
    const found = new Set(['JFX-204', 'JFX-205', 'JFX-206']);
    const nameHits = new Map([[at('person', '山田花子'), found]]);
    const entityHits = new Map([[at('person', '山田花子'), new Set(['JFX-206'])]]);
    const strictFallback = new Set([at('person', '山田花子')]);
    for (const value of ['山田花子', 'Hanako Yamada']) {
      const hers = (entity) => ids([{ type: 'person', value }], { ...people, ...entity });
      assert.deepEqual(hers({ nameHits, strictFallback }), ['JFX-201', 'JFX-202', 'JFX-203', 'JFX-205'], value);
      assert.deepEqual(hers({ nameHits, strictFallback, entityHits }), ['JFX-201', 'JFX-202', 'JFX-203', 'JFX-205', 'JFX-206'], value);
      assert.deepEqual(hers({ hits: new Map([[value, found]]), entityHits }), ['JFX-201', 'JFX-202', 'JFX-203', 'JFX-206'], value);
    }
  });

  test('a label is of the name before the brackets, whoever else goes by one inside them', () => {
    const pool = [
      title('JFX-221', { cast: ['はな'], series: '系列一', director: '监督乙' }),
      title('JFX-222', { cast: ['佐藤桜 (はな)'], series: '系列一', director: '监督甲 (监督乙)' }),
      title('JFX-223', { director: '监督甲' }),
    ];
    const ids = (...tokens) => searchIndex(pool, { tokens }, new Map(), canonical, { entity: people }).titles.map(({ id }) => id);
    assert.deepEqual(ids({ type: 'person', value: 'はな' }), ['JFX-221']);
    assert.deepEqual(ids({ type: 'person', value: '佐藤桜' }), ['JFX-222']);
    assert.deepEqual(ids({ type: 'series', value: '系列一' }, { type: 'person', value: 'はな', negated: true }), ['JFX-222']);
    assert.deepEqual(ids({ type: 'similarTo', value: 'JFX-223' }), ['JFX-222', 'JFX-223']);
  });

  test('a name in characters is found anywhere in a text, one in Latin letters as whole words, a single one of those only when there is no better name', () => {
    const has = (names, text) => nameFinder('person', names)(text);
    for (const text of ['Best of Hanako Yamada 2', '特集HANAKO YAMADA最新作', '最新作 山田 花子']) assert.ok(has(['Hana', '山田花子 (山田はな)', 'Hanako Yamada'], text), text);
    for (const text of ['Hanabi in summer', 'Ohanami picnic', 'A day with Hana', 'Hanako and Yamada', 'Hanako Yamadas']) assert.ok(!has(['Hana', '山田花子', 'Hanako Yamada'], text), text);
    assert.ok(has(['Hana'], 'A day with Hana'));
    assert.ok(!has(['Hana'], 'Hanabi in summer'));
    assert.ok(!has(['・'], 'Hanabi in summer'), 'nothing to look for');
    assert.deepEqual(tellingNames('person', ['Hana', '山田花子 (山田はな)', 'Hanako Yamada']), ['山田花子', 'Hanako Yamada']);
    assert.deepEqual(tellingNames('studio', ['片商一', 'MOCK']), ['片商一', 'MOCK'], 'one word is how many a brand is known');
  });

  test('without a store of names, one name is told in its spellings (瀬 and 濑 are one character), and a genre by the table', () => {
    const pool = [title('JFX-211', { cast: ['濑户 花子'], genres: ['恋爱'] }), title('JFX-212', { cast: ['瀬戸花子'], genres: ['Romance'] }), title('JFX-213', { cast: ['Hanako Seto'] }), title('JFX-214')];
    const spelled = (token, hits = new Map(), ranking) => searchIndex(pool, { tokens: [token] }, hits, canonical, ranking).titles.map(({ id }) => id);
    assert.deepEqual(spelled({ type: 'person', value: '瀬戸花子' }), ['JFX-211', 'JFX-212']);
    assert.deepEqual(spelled({ type: 'genre', value: 'romance' }), ['JFX-211', 'JFX-212']);
    // Hits are looked up under the token's own words then.
    assert.deepEqual(spelled({ type: 'person', value: '瀬戸花子' }, new Map([['瀬戸花子', new Set(['JFX-213', 'JFX-214'])]])), ['JFX-211', 'JFX-212', 'JFX-214']);
    const key = nameKey('person', foldName('person', '瀬戸花子'));
    assert.deepEqual(spelled({ type: 'person', value: '瀬戸花子' }, new Map(), { entity: { entityHits: new Map([[key, new Set(['JFX-214'])]]) } }), ['JFX-211', 'JFX-212', 'JFX-214']);
  });
});

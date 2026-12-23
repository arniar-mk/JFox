// One person, studio, series, director or genre under several names, in everything the
// backend hands out: the names that belong together (R3e), and each of them once, found by
// any of its names and shown by the one for the language of the interface, in the
// vocabulary (R3), the values of Find's filters (R3b, R3c), the directory of performers
// (R3d) and on Home (R4, R4b).
import assert from 'node:assert/strict';
import { after, afterEach, before, beforeEach, describe, test } from 'node:test';
import { KNOWN_STUDIOS } from '../../dist/jfox/studios.js';
import { installFromMock, jfoxClient, refused } from './client.mjs';
import { startTestBackend } from './harness.mjs';

const LANGUAGES = ['zh-CN', 'en', 'es'];
const genres = (...labels) => labels.map((label) => ({ namespace: 'genre', label }));
/** A work with its details, as upstream presents one of the mock source. */
const work = (workId, workCode, fields) => ({ source: 'jfoxmock', workId, workCode, title: workCode, mediaKind: 'video', ...fields });
/** One page of a source under each of its names. */
const onePage = (kind, category, ...labels) => labels.map((label) => ({ kind, label, source: 'jfoxmock', category }));

describe('one name of each in the lists of the backend', () => {
  let t, api, jfox;
  const get = async (path, language = 'zh-CN') => {
    const answer = await api.get('/api/v1/jfox' + path, { 'x-jfox-locale': language });
    assert.equal(answer.status, 200, answer.text);
    return answer.json;
  };
  /** What `path` answers in each language, or a part of it. */
  const inEach = async (path, pick) => Object.fromEntries(await Promise.all(LANGUAGES.map(async (language) => [language, pick(await get(path, language))])));

  before(async () => {
    t = await startTestBackend();
    jfox = t.backend.jfox;
    api = jfoxClient(t.origin, t.gate);
    await installFromMock(api, t.mock, ['jfoxmock']);
    jfox.titles.absorb(
      [
        work('n1', 'JFX-201', { actors: ['山田花子', '山田はな'], studio: '片商一', series: '系列一', director: '导演一', tags: genres('中文字幕', '测试分类') }),
        work('n2', 'JFX-202', { actors: ['Hanako Yamada'], studio: 'Studio One', series: 'Series One', director: 'Director One', tags: genres('Chinese Subtitles', 'Test Category') }),
        work('n3', 'JFX-203', { actors: ['山田はな', '佐藤'], studio: '片商二', tags: genres('字幕组') }),
      ],
      2,
    );
    jfox.entities.recordTaxonomyBatch([
      ...onePage('person', '/cn/actresses/hanako', '山田花子'),
      ...onePage('person', '/en/actresses/hanako', 'Hanako Yamada'),
      ...onePage('person', '/ja/actresses/hanako', '山田はな'),
      ...onePage('studio', '/makers/one', '片商一', 'Studio One'),
      ...onePage('series', '/series/one', '系列一', 'Series One'),
      ...onePage('director', '/directors/one', '导演一', 'Director One'),
      ...onePage('genre', '/genres/g1', '测试分类', 'Test Category'),
    ]);
  });
  after(() => t?.stop());

  test('R3e: the names that belong together, the same in every language, and whether they changed', async () => {
    const answer = await api.get('/api/v1/jfox/catalog/names');
    assert.equal(answer.headers.get('cache-control'), 'no-store');
    const { revision, unchanged, groups } = answer.json;
    assert.equal(unchanged, false);
    assert.equal(revision, jfox.entities.revision);
    assert.deepEqual(
      groups.find((group) => group.kind === 'person' && group.names.includes('山田花子')).names.toSorted(),
      ['Hanako Yamada', '山田はな', '山田花子'],
    );
    assert.deepEqual([...new Set(groups.map((group) => group.kind))].toSorted(), ['director', 'genre', 'person', 'series', 'studio']);
    for (const language of LANGUAGES) assert.deepEqual(await get('/catalog/names', language), answer.json);

    assert.deepEqual(await get('/catalog/names?since=' + revision), { revision, unchanged: true });
    // Asked with an older revision, or with one of a store that has started anew since.
    assert.deepEqual(await get('/catalog/names?since=' + (revision - 1)), answer.json);
    assert.deepEqual(await get('/catalog/names?since=' + (revision + 40)), answer.json);
    refused(await api.get('/api/v1/jfox/catalog/names?since=x'), 400, 'BAD_REQUEST');
  });

  test('R3: a name learnt without any title changing is news for the vocabulary, and only for it', async () => {
    const seen = await get('/catalog/vocabulary?kind=live-action');
    jfox.entities.recordTaxonomyBatch(onePage('person', '/cn/actresses/alone', '高橋一人'));
    const learnt = await get('/catalog/vocabulary?kind=live-action&since=' + seen.revision);
    assert.ok(learnt.revision > seen.revision && learnt.people.includes('高橋一人'), 'also one that is the only name of its page');
    const before = await get('/catalog/vocabulary?kind=live-action');
    const { revision } = await get('/catalog/features?kind=live-action');
    assert.deepEqual(await get('/catalog/vocabulary?kind=live-action&since=' + before.revision), { revision: before.revision, unchanged: true });
    jfox.entities.recordTaxonomyBatch(onePage('person', '/cn/actresses/hanako', '山田花花'));
    const now = await get('/catalog/vocabulary?kind=live-action&since=' + before.revision);
    assert.equal(now.unchanged, false);
    assert.ok(now.revision > before.revision);
    assert.ok(now.people.includes('山田花花') && !before.people.includes('山田花花'));
    assert.deepEqual(await get('/catalog/features?kind=live-action&since=' + revision), { revision, kind: 'live-action', mode: 'unchanged' });
  });

  test('R3 has every name, whichever a request is written with, and the same ones in every language', async () => {
    jfox.entities.recordTaxonomyBatch(onePage('genre', '/genres/g2', '字幕组', 'Subtitle Group'));
    const vocabulary = await get('/catalog/vocabulary?kind=live-action');
    const has = (list, ...names) => assert.deepEqual(names.filter((name) => !vocabulary[list].includes(name)), [], list);
    has('people', '山田花子', 'Hanako Yamada', '山田はな', '佐藤');
    has('studios', '片商一', 'Studio One', '片商二');
    has('series', '系列一', 'Series One');
    has('directors', '导演一', 'Director One');
    has('genres', '中文字幕', 'Chinese Subtitles', '测试分类', 'Test Category', '字幕组', 'Subtitle Group');
    for (const language of LANGUAGES) assert.deepEqual(await get('/catalog/vocabulary?kind=live-action', language), vocabulary);
  });

  test('R3b: people, series and directors once each, by the name for the language', async () => {
    assert.deepEqual(await inEach('/catalog/facets?kind=live-action', ({ people }) => people.toSorted()), {
      'zh-CN': ['佐藤', '山田花子', '高橋一人'],
      en: ['Hanako Yamada', '佐藤', '高橋一人'],
      es: ['Hanako Yamada', '佐藤', '高橋一人'],
    });
    assert.deepEqual(await inEach('/catalog/facets?kind=live-action', ({ series, directors }) => [series, directors]), {
      'zh-CN': [['系列一'], ['导演一']],
      en: [['Series One'], ['Director One']],
      es: [['Series One'], ['Director One']],
    });
  });

  test('R3b: a studio once; a well-known one by its usual spelling, or by its Chinese name for a reader of Chinese', async () => {
    const [usual, ...others] = KNOWN_STUDIOS;
    jfox.entities.recordTaxonomyBatch(onePage('studio', '/makers/usual', 'スタジオ', usual.toLowerCase(), 'Studio Three'));
    const studios = async (language) => (await get('/catalog/facets?kind=live-action', language)).studios;
    assert.deepEqual(await studios('zh-CN'), [...KNOWN_STUDIOS, '片商一', '片商二']);
    jfox.entities.recordTaxonomyBatch(onePage('studio', '/makers/usual', '片商三'));
    assert.deepEqual(await inEach('/catalog/facets?kind=live-action', ({ studios }) => studios), {
      'zh-CN': ['片商三', ...others, '片商一', '片商二'],
      en: [...KNOWN_STUDIOS, 'Studio One', '片商二'],
      es: [...KNOWN_STUDIOS, 'Studio One', '片商二'],
    });
  });

  test('R3b: a genre once, whatever the titles call it; English leaves out what it has no name for', async () => {
    jfox.titles.absorb([work('n4', 'JFX-204', { actors: ['佐藤 (佐藤一)'], tags: genres('没有译名') })], 2);
    const labels = await inEach('/catalog/facets?kind=live-action', ({ categories }) => categories.map((category) => category.label).toSorted());
    assert.deepEqual(labels['zh-CN'], ['中文字幕', '字幕组', '没有译名', '测试分类'].toSorted());
    assert.deepEqual(labels.en, ['Chinese Subtitles', 'Subtitle Group', 'Test Category']);
    assert.equal(labels.es.length, 4);
  });

  test('R3c: found by a part of any name, once, and shown by the name for the language', async () => {
    const found = async (facet, q, language) => (await get('/catalog/facets/search?kind=live-action&facet=' + facet + '&q=' + encodeURIComponent(q), language)).items;
    for (const q of ['花子', 'yamada', 'Hana', '山田', 'はな']) {
      assert.deepEqual(await found('person', q, 'zh-CN'), ['山田花子'], q);
      assert.deepEqual(await found('person', q, 'en'), ['Hanako Yamada'], q);
    }
    assert.deepEqual(await found('studio', 'studio one', 'zh-CN'), ['片商一']);
    assert.deepEqual(await found('studio', '片商一', 'es'), ['Studio One']);
    assert.deepEqual(await found('studio', 'スタジオ', 'zh-CN'), ['片商三']);
    assert.deepEqual(await found('studio', '片商三', 'en'), [KNOWN_STUDIOS[0]]);
    // Another name that only the label of one title has.
    assert.deepEqual(await found('person', '佐藤一', 'zh-CN'), ['佐藤']);
    assert.deepEqual(await found('person', '没有这个人', 'zh-CN'), []);
  });

  test('R3d without a directory of the sources: a person once, with the titles under all names', async () => {
    const list = async (language, more = '') => (await get('/actresses?sort=count' + more, language)).items;
    assert.deepEqual(await list('zh-CN'), [
      { name: '山田花子', avatarUrl: null, workCount: 3 },
      { name: '佐藤', avatarUrl: null, workCount: 2 },
      { name: '高橋一人', avatarUrl: null },
    ]);
    assert.deepEqual((await list('en')).map(({ name, workCount }) => [name, workCount]), [['Hanako Yamada', 3], ['佐藤', 2], ['高橋一人', undefined]]);
    assert.deepEqual((await list('zh-CN', '&q=yamada')).map(({ name }) => name), ['山田花子']);
    assert.deepEqual((await list('en', '&q=' + encodeURIComponent('山田花'))).map(({ name }) => name), ['Hanako Yamada']);
  });

  test('R4: the titles of a category, whatever they and the request call it', async () => {
    const codes = async (category, language) => (await get('/home?kind=live-action&category=' + encodeURIComponent(category), language)).latest.map((title) => title.code).toSorted();
    for (const language of LANGUAGES) {
      for (const category of ['中文字幕', 'Chinese Subtitles', '测试分类', 'Test Category', 'test-category']) assert.deepEqual(await codes(category, language), ['JFX-201', 'JFX-202'], category);
    }
    assert.deepEqual(await codes('Subtitle Group', 'zh-CN'), ['JFX-203']);
    assert.deepEqual(await codes('别的分类', 'zh-CN'), []);
  });

  test('R4b counts the titles of a studio under all its names, and names it for the language', async () => {
    jfox.titles.absorb([work('n5', 'JFX-205', { studio: 'スタジオ' }), work('n6', 'JFX-206', { studio: '片商二' }), work('n7', 'JFX-207', { studio: 'STUDIO-ONE' }), work('n8', 'JFX-208', { studio: KNOWN_STUDIOS[0] })], 2);
    assert.deepEqual(await inEach('/home/shelves?kind=live-action', ({ studios }) => studios), {
      'zh-CN': ['片商一', '片商三', '片商二'],
      en: ['Studio One', KNOWN_STUDIOS[0], '片商二'],
      es: ['Studio One', KNOWN_STUDIOS[0], '片商二'],
    });
  });

  test('R4b: the same studios in every language, also when many have the same number of titles', async () => {
    const letters = [...'甲乙丙丁戊己庚辛壬癸子丑'];
    letters.forEach((letter, i) => {
      jfox.entities.recordTaxonomyBatch(onePage('studio', '/makers/s' + i, '制作' + letter, 'Works ' + String.fromCharCode(90 - i)));
      jfox.titles.absorb([work('s' + i, 'JFX-' + (301 + i), { studio: i % 2 ? '制作' + letter : 'Works ' + String.fromCharCode(90 - i) })], 2);
    });
    const shown = await inEach('/home/shelves?kind=live-action', ({ studios }) => studios);
    const keys = (language) => shown[language].map((name) => jfox.entities.keyOf('studio', name));
    assert.equal(shown['zh-CN'].length, 10);
    assert.deepEqual([keys('en'), keys('es')], [keys('zh-CN'), keys('zh-CN')]);
  });

  test('R3 has the genres a source lists, also those no title is known to be of', async () => {
    const before = await get('/catalog/vocabulary?kind=live-action');
    jfox.entities.recordTaxonomyBatch(onePage('genre', '/genres/g9', 'Prueba'));
    const now = await get('/catalog/vocabulary?kind=live-action&since=' + before.revision);
    assert.ok(now.genres?.includes('Prueba') && !before.genres.includes('Prueba'));
  });

  test('R3 has each of the names in a label with brackets, not the label', async () => {
    jfox.titles.absorb([work('n9', 'JFX-209', { actors: ['鈴木一 (鈴木はな)'] })], 2);
    const { people } = await get('/catalog/vocabulary?kind=live-action');
    assert.deepEqual(people.filter((name) => name.startsWith('鈴木')), ['鈴木はな', '鈴木一']);
  });

  test('R3c: sixty of those found, at most', async () => {
    jfox.entities.recordTaxonomyBatch(Array.from({ length: 70 }, (_, index) => onePage('person', '/cn/actresses/many-' + index, '演员' + index)).flat());
    assert.equal((await get('/catalog/facets/search?kind=live-action&facet=person&q=' + encodeURIComponent('演员'))).items.length, 60);
  });

  test('R3c: a character of Japan is found by the one a reader of Simplified Chinese types for it', async () => {
    jfox.entities.recordTaxonomyBatch(onePage('person', '/cn/actresses/ren', '高橋憐'));
    assert.deepEqual((await get('/catalog/facets/search?kind=live-action&facet=person&q=' + encodeURIComponent('桥怜'))).items, ['高橋憐']);
  });
});

describe('the lists of the sources, joined to what is known', () => {
  /** What the two sources answer; a test fills in what it is about. */
  let site;
  let t, api, jfox, language;
  /** How far the clock of the app is ahead. */
  let later = 0;

  const get = async (path, asked = 'zh-CN') => {
    language = asked;
    const answer = await api.get('/api/v1/jfox' + path, { 'x-jfox-locale': asked });
    assert.equal(answer.status, 200, answer.text);
    return answer.json;
  };

  /** The names on one page of the directory. */
  const names = (page) => page.items.map((item) => item.name);

  before(async () => {
    t = await startTestBackend({ jfox: { now: () => Date.now() + later } });
    jfox = t.backend.jfox;
    api = jfoxClient(t.origin, t.gate);
    await installFromMock(api, t.mock, ['jfoxmock']);
    const { core } = jfox;
    // The mock source stands for two that have lists to choose from, a ranking of performers and the feeds of Home, all in the language of the interface.
    const spoken = new Map();
    core.host.getSettings = async (source) => ({ version: 1, settings: { language: spoken.get(source) } });
    core.host.updateSettings = async (source, { language: to }) => spoken.set(source, to);
    const installed = jfox.sources;
    jfox.sources = () => {
      const mock = installed.call(jfox).get('jfoxmock');
      const feeds = [...site.feeds.map((key) => ({ key })), { key: 'tags', options: [{ key: 'tag', dynamic: true }] }, { key: 'topics', options: [{ key: 'topic', dynamic: true }] }];
      const manifest = { ...mock.manifest, feeds, settings: [{ key: 'language' }], searchFilters: ['maker', 'actor'].map((key) => ({ key, dynamic: true })), rankings: [{ key: 'people', kind: 'actress' }] };
      const capabilities = new Set([...mock.capabilities, 'rankings']);
      return new Map(['jfoxmock', 'jfoxmock-two'].map((key, order) => [key, { ...mock, key, order, manifest, capabilities, feeds: feeds.map((feed) => feed.key) }]));
    };
    core.sourceOperations.filterOptions = async (source, { filter, keyword = '' }) => ({
      items: (site[filter]?.[source] ?? [])
        .map(([value, ...labels]) => ({ value, label: labels[LANGUAGES.indexOf(language)] ?? labels[0] }))
        .filter(({ label }) => label.toLowerCase().includes(keyword.toLowerCase())),
    });
    const refusal = (statusCode, code) => Object.assign(new Error(code), { statusCode, code, publicError: true });
    core.catalog.rankings = async ({ source, options, cursor, limit }) => {
      if (cursor !== undefined && site.lost.delete(source)) throw refusal(400, 'BAD_REQUEST');
      if (site.failing.has(source)) throw refusal(502, 'NETWORK');
      const pages = site.people[source] ?? [[]];
      const at = Number(cursor ?? 0);
      const rows = pages[at].filter(([title]) => title.toLowerCase().includes((options.q ?? '').toLowerCase()));
      return {
        items: rows.map(([title, path, more]) => ({ source, title, kind: 'actress', url: 'https://site.jfox-mock.test' + path, ...more })),
        page: { limit, nextCursor: at + 1 < pages.length ? String(at + 1) : null },
      };
    };
    const browse = core.catalog.browse.bind(core.catalog);
    core.catalog.browse = async ({ source, feed, filters, limit }, signal) => {
      const { items } = await browse({ source: 'jfoxmock', feed: 'latest', limit }, signal);
      const list = filters?.tag ?? feed;
      site.asked.push(source + ' ' + list);
      return { items: items.slice(...(site.shows[list] ?? [0, 0])), page: { limit, nextCursor: null } };
    };
  });
  after(() => t?.stop());
  beforeEach(() => {
    site = { feeds: [], people: {}, asked: [], shows: {}, failing: new Set(), lost: new Set() };
    later = 0;
  });
  afterEach(() => ['jfoxmock', 'jfoxmock-two'].forEach((source) => jfox.invalidate(source)));

  test('R3b: a category once, with the page of the source that has it, as that source writes it', async () => {
    site.tag = {
      jfoxmock: [
        ['/genres/first-here', '这里第一'],
        ['/genres/subbed', '中文字幕', 'Chinese Subtitles'],
        ['/genres/g1', '测试分类', 'Test Category'],
      ],
      'jfoxmock-two': [
        ['/tags/zh-subs', 'Chinese Subtitle'],
        ['only-here', '只有这里'],
        ['/tags/g9', '没有译名'],
      ],
    };
    assert.deepEqual((await get('/catalog/facets?kind=live-action')).categories, [
      { label: '这里第一', source: 'jfoxmock', value: '/genres/first-here' },
      { label: '中文字幕', source: 'jfoxmock', value: '/genres/subbed' },
      { label: '测试分类', source: 'jfoxmock', value: '/genres/g1' },
      { label: '只有这里', source: 'jfoxmock-two', value: 'only-here' },
      { label: '没有译名', source: 'jfoxmock-two', value: '/tags/g9' },
    ]);
    assert.deepEqual((await get('/catalog/facets?kind=live-action', 'en')).categories, [
      { label: 'Chinese Subtitles', source: 'jfoxmock', value: '/genres/subbed' },
      { label: 'Test Category', source: 'jfoxmock', value: '/genres/g1' },
      // What the sources have no English label for, by the words of its address.
      { label: 'First Here', source: 'jfoxmock', value: '/genres/first-here' },
      { label: 'Only Here', source: 'jfoxmock-two', value: 'only-here' },
    ]);
  });

  test('R3b: a category goes by a label that reads in the language, as its source writes it', async () => {
    jfox.entities.recordTaxonomyBatch(onePage('genre', '/genres/g5', '试验分类', 'しけん'));
    site.tag = {
      jfoxmock: [['/genres/g5', 'しけん'], ['/genres/subbed', 'Chinese Subtitle']],
      'jfoxmock-two': [['/tags/g5', '试验分类']],
    };
    assert.deepEqual((await get('/catalog/facets?kind=live-action')).categories, [
      { label: '试验分类', source: 'jfoxmock-two', value: '/tags/g5' },
      { label: '中文字幕', source: 'jfoxmock', value: '/genres/subbed' },
    ]);
    assert.deepEqual((await get('/catalog/facets?kind=live-action', 'en')).categories, [{ label: 'Chinese Subtitle', source: 'jfoxmock', value: '/genres/subbed' }]);
  });

  test('a number names a category in its own list only', async () => {
    site.tag = { jfoxmock: [['7', '分类七', 'Category Seven']] };
    site.topic = { jfoxmock: [['7', '话题七', 'Topic Seven']] };
    await get('/catalog/facets?kind=live-action');
    assert.deepEqual((await get('/catalog/facets?kind=live-action', 'en')).categories.map(({ label }) => label), ['Category Seven', 'Topic Seven']);
    const key = (label) => jfox.entities.keyOf('genre', label);
    assert.equal(key('分类七'), key('Category Seven'));
    assert.notEqual(key('分类七'), key('话题七'));
  });

  test('R3b, R3c: people and makers of two sources join by the names one of them has taught', async () => {
    site.actor = { jfoxmock: [['/actresses/hanako', '山田花子', 'Hanako Yamada']], 'jfoxmock-two': [['/models/17', 'Hanako Yamada'], ['/models/18', '佐藤 (佐藤はな)']] };
    site.maker = { jfoxmock: [['/makers/one', '片商一', 'Studio One']], 'jfoxmock-two': [['/studios/1', 'STUDIO ONE']] };
    await get('/catalog/facets?kind=live-action', 'en');
    const { people, studios } = await get('/catalog/facets?kind=live-action');
    assert.deepEqual([people, studios], [['山田花子', '佐藤'], [...KNOWN_STUDIOS, '片商一']]);
    const search = async (facet, q, asked) => (await get('/catalog/facets/search?kind=live-action&facet=' + facet + '&q=' + encodeURIComponent(q), asked)).items;
    assert.deepEqual(await search('person', 'hanako'), ['山田花子']);
    assert.deepEqual(await search('person', 'hanako', 'en'), ['Hanako Yamada']);
    assert.deepEqual(await search('person', '佐藤はな'), ['佐藤']);
    assert.deepEqual(await search('studio', 'one'), ['片商一']);
  });

  test('R3d: page after page a person comes once, by the name for the language', async () => {
    site.people = {
      jfoxmock: [
        [['演员甲', '/actresses/a'], ['Aoi Suzuki', '/actresses/b']],
        [['Performer One', '/actresses/a'], ['演员乙', '/actresses/c']],
        [['Suzuki Aoi', '/actresses/d']],
      ],
      'jfoxmock-two': [[['演员甲', '/models/1']], [['Suzuki Aoi', '/models/2'], ['演员丙', '/models/3']]],
    };
    const pages = [];
    let cursor = '';
    do {
      const page = await get('/actresses?limit=2' + cursor);
      pages.push(page.items.map((item) => item.name));
      cursor = page.nextCursor ? '&cursor=' + page.nextCursor : '';
      assert.equal(page.hasMore, Boolean(page.nextCursor));
    } while (cursor);
    assert.deepEqual(pages, [
      ['演员甲', 'Aoi Suzuki'],
      // Performer One has the page of 演员甲; the other source's Suzuki Aoi is taken for the one shown.
      ['演员乙', '演员丙'],
      // That spelling on another page of the source that has shown it: somebody else.
      ['Suzuki Aoi'],
    ]);
    assert.deepEqual((await get('/actresses?limit=2', 'en')).items.map((item) => item.name), ['Performer One', 'Aoi Suzuki']);
  });

  test('R3d: after those the sources find for a text come those known here by another name with it', async () => {
    jfox.entities.recordTaxonomyBatch([
      ...onePage('person', '/actresses/x', '高桥一', 'Ichi Takahashi'),
      ...onePage('person', '/actresses/y', '高桥二', 'Ni Takahashi'),
      ...onePage('person', '/actresses/z', '高桥三', 'San Takahashi'),
    ]);
    site.people = { jfoxmock: [[['高桥一', '/actresses/x']]] };
    const search = (q, more = '') => get('/actresses?limit=1&q=' + encodeURIComponent(q) + more);
    const first = await search('高桥');
    assert.deepEqual(first.items, [
      { name: '高桥一', avatarUrl: null, source: 'jfoxmock' },
      { name: '高桥三', avatarUrl: null },
    ]);
    const second = await search('高桥', '&cursor=' + first.nextCursor);
    assert.deepEqual([second.items, second.hasMore], [[{ name: '高桥二', avatarUrl: null }], false]);
    // The source knows nobody by this one.
    assert.deepEqual((await search('takahashi')).items.length, 1);
  });

  test('R3d: somebody the sources do not find by the name typed has what their lists said before, the picture for as long as it works', async () => {
    jfox.entities.recordTaxonomyBatch(onePage('person', '/actresses/k', '小林一', 'Ichi Kobayashi'));
    site.people = { jfoxmock: [[['小林一', '/actresses/k', { subtitle: '12', cover: 'https://img.jfox-mock.test/k.jpg' }]]] };
    const typed = async (from = api) => (await from.get('/api/v1/jfox/actresses?q=kobayashi', { 'x-jfox-locale': 'zh-CN' })).json.items;
    const unknown = { name: '小林一', avatarUrl: null };
    assert.deepEqual(await typed(), [unknown], 'no list was read');
    const [card] = (await get('/actresses')).items;
    assert.match(card.avatarUrl, /^\/api\/v1\/media\/direct\/./);
    assert.deepEqual(card, { ...unknown, avatarUrl: card.avatarUrl, workCount: 12, source: 'jfoxmock' });
    assert.deepEqual(await typed(), [card]);
    assert.deepEqual(await typed(jfoxClient(t.origin, t.gate)), [unknown], 'the address is of this session only');

    later = 19 * 60_000;
    // The same address comes again, no younger for that.
    assert.deepEqual((await get('/actresses')).items, [card]);
    assert.deepEqual(await typed(), [card]);
    later = 21 * 60_000;
    assert.deepEqual(await typed(), [{ ...card, avatarUrl: null }]);
    jfox.invalidate('jfoxmock');
    assert.deepEqual(await typed(), [unknown], 'the source was changed');
  });

  test('R3d: a spelling two people share finds both, each by the name only they have', async () => {
    jfox.entities.recordTaxonomyBatch([...onePage('person', '/actresses/h1', '佐藤一', 'Hajime Sato'), ...onePage('person', '/actresses/h2', '佐藤肇', 'Hajime Sato')]);
    for (const asked of LANGUAGES) assert.deepEqual(names(await get('/actresses?q=hajime', asked)).toSorted(), ['佐藤一', '佐藤肇'], asked);
  });

  /** Pages of a list with one person each. */
  const pagesOf = (path, ...people) => people.map((name) => [[name, path + name]]);

  test('R3d: a list that is being read goes on after a change of language, here or at a second device', async () => {
    site.people = { jfoxmock: pagesOf('/actresses/', '演员甲', '演员乙') };
    const { host } = jfox.core;
    const { getSettings, updateSettings } = host;
    const written = [];
    host.getSettings = async () => ({ version: 1, settings: { language: written.at(-1) } });
    host.updateSettings = async (_source, { language: to }) => written.push(to);
    try {
      const { nextCursor } = await get('/actresses');
      // Home and similar titles keep theirs in the same way.
      const others = [[jfox.homeCursors, jfox.rememberHomeCursor({ expiresAt: Infinity })], [jfox.similarCursors, jfox.rememberSimilarCursor({ expiresAt: Infinity })]];
      await get('/actresses', 'en');
      assert.deepEqual([...new Set(written)], ['cn', 'en']);
      assert.deepEqual(names(await get('/actresses?cursor=' + nextCursor)), ['演员乙']);
      for (const [cursors, cursor] of others) assert.ok(cursors.has(cursor));
    } finally {
      Object.assign(host, { getSettings, updateSettings });
    }
  });

  test('R3d: a page that could not be read can be asked for again, and one asked for twice is the same', async () => {
    site.people = { jfoxmock: pagesOf('/actresses/', '演员甲', '演员乙', '演员丙') };
    const { nextCursor } = await get('/actresses');
    site.failing.add('jfoxmock').add('jfoxmock-two');
    const answer = await api.get('/api/v1/jfox/actresses?cursor=' + nextCursor);
    assert.ok(answer.status >= 500, answer.text);
    site.failing.clear();
    for (const time of ['the first answer of a source that is well again', 'the second']) assert.deepEqual(names(await get('/actresses?cursor=' + nextCursor)), ['演员乙'], time);
  });

  test('R3d: a source that fails once goes on where it was; one that has lost its place is read again, past those shown', async () => {
    site.people = { jfoxmock: pagesOf('/actresses/', '演员甲', '演员乙', '演员丙'), 'jfoxmock-two': pagesOf('/models/', '演员丁', '演员戊') };
    let page = await get('/actresses');
    const next = async () => names((page = await get('/actresses?cursor=' + page.nextCursor)));
    site.failing.add('jfoxmock-two');
    assert.deepEqual(await next(), ['演员乙']);
    site.failing.clear();
    site.lost.add('jfoxmock-two');
    assert.deepEqual((await next()).toSorted(), ['演员丙', '演员戊']);
    assert.equal(page.hasMore, false);
  });

  test('R3d: one that has lost its place and then fails gives the rest the next time', async () => {
    site.people = { jfoxmock: pagesOf('/actresses/', '演员甲', '演员乙', '演员丙'), 'jfoxmock-two': pagesOf('/models/', '演员丁', '演员戊') };
    let page = await get('/actresses');
    const next = async () => names((page = await get('/actresses?cursor=' + page.nextCursor)));
    site.lost.add('jfoxmock-two');
    site.failing.add('jfoxmock-two');
    assert.deepEqual(await next(), ['演员乙']);
    assert.equal(page.hasMore, true);
    site.failing.clear();
    assert.deepEqual((await next()).toSorted(), ['演员丙', '演员戊']);
    assert.equal(page.hasMore, false);
  });

  test('R4: a category in one language opens the pages the sources have for it in another', async () => {
    site.tag = { jfoxmock: [['/genres/subbed', '中文字幕', 'Chinese Subtitles']], 'jfoxmock-two': [['/tags/zh-subs', 'Chinese Subtitle']] };
    site.shows = { '/genres/subbed': [0, 2], '/tags/zh-subs': [1, 3] };
    for (const [asked, category] of [['zh-CN', '中文字幕'], ['en', '中文字幕'], ['zh-CN', 'Chinese Subtitles']]) {
      site.asked = [];
      const { latest } = await get('/home?kind=live-action&category=' + encodeURIComponent(category), asked);
      assert.deepEqual(site.asked, ['jfoxmock /genres/subbed', 'jfoxmock-two /tags/zh-subs']);
      assert.equal(latest.length, 3);
      assert.ok(latest.every((title) => title.editions?.includes('中字')));
    }
  });

  test('R4b: no category repeats the shelf of a feed or of another category, in any language', async () => {
    site.feeds = ['chinese', 'uncensored'];
    site.tag = {
      jfoxmock: [
        ['/genres/subbed', '中文字幕', 'Chinese Subtitles', 'Chinese Subtitles'],
        ['/genres/leak', '无码流出', 'Uncensored Leak', 'Uncensored Leak'],
        ['/genres/g1', '测试分类', 'Test Category', 'Test Category'],
      ],
      'jfoxmock-two': [
        ['/tags/uncensored', 'Uncensored'],
        ['/tags/g1', 'Test Category'],
        ['/tags/g2', '另一类', 'Another', 'Another'],
      ],
    };
    site.shows = { chinese: [0, 1], uncensored: [1, 2], '/genres/g1': [2, 3], '/tags/g2': [3, 4], '/tags/g1': [4, 5], '/genres/subbed': [5, 6], '/genres/leak': [6, 7], '/tags/uncensored': [7, 8] };
    // Which teaches the English names.
    await get('/catalog/facets?kind=live-action', 'en');
    for (const [asked, ...categories] of [['zh-CN', '测试分类', '另一类'], ['en', 'Test Category', 'Another'], ['es', 'Test Category', 'Another']]) {
      const { shelves } = await get('/home/shelves?kind=live-action', asked);
      assert.deepEqual(shelves.map((shelf) => shelf.id), ['feed:chinese', 'feed:uncensored', ...categories.map((label) => 'cat:' + label)], asked);
    }
  });

  test('R4b: the shelf of a category is titled in the language asked for where the genre has a name in it', async () => {
    site.tag = { jfoxmock: [['/genres/only-here', '只有这里'], ['/tags/g9', '没有译名']] };
    site.shows = { '/genres/only-here': [0, 1], '/tags/g9': [1, 2] };
    const titles = async (asked) => (await get('/home/shelves?kind=live-action', asked)).shelves.map((shelf) => [shelf.key, shelf.title]);
    assert.deepEqual(await titles('zh-CN'), [['只有这里', '只有这里'], ['没有译名', '没有译名']]);
    assert.deepEqual(await titles('en'), [['只有这里', 'Only Here'], ['没有译名', '没有译名']]);
  });
});

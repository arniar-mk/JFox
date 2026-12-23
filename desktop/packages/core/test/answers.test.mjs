// One odd value in what a source answers: it costs that value or that entry, never the
// list, the title's page, the chart or the player it stands in (src/answers.ts). The
// source is the mock's plugin with answers of its own; upstream's catalogue reads them.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import tls from 'node:tls';
import { after, before, describe, test } from 'node:test';
import { startMockSource } from '../../../tools/mock-source/src/index.mjs';
import { apiClient, createCore, desktopRoot, installFromRepository, makeDirs, routeP, runtimeLabel } from './helpers.mjs';

const COVER = 'https://cdn.jfox-mock.test/covers/m101.png';
const LONG = 'A'.repeat(6000);

/** What is odd, the fields of the entry, and what is shown (null: the entry is left out of a list). */
const ODD = [
  ['nothing', {}, { title: 'Sato', actors: ['Hanako Yamada'], studio: 'Studio One' }],
  ['a title with a line break and a tab', { title: 'One\r\n\t two' }, { title: 'One two' }],
  ['a title with control characters', { title: 'One\u0000two\u007f' }, { title: 'One two' }],
  ['a title of 6000 characters', { title: LONG }, { title: LONG.slice(0, 2048) }],
  ['an empty title', { title: ' \n' }, { title: 'JFX-204' }],
  ['a title that is null', { title: null }, { title: 'JFX-204' }],
  ['a title that is no text', { title: 5 }, { title: 'JFX-204' }],
  ['neither title nor code', { title: '', workCode: null }, null],
  ['an id that is null', { id: null }, null],
  ['an id that is no text', { id: 7 }, null],
  ['an id with a line break', { id: 'a\nb' }, null],
  ['the name of another source', { source: 'elsewhere' }, null],
  ['a source that is null', { source: null }, {}],
  ['a code with a control character', { workCode: 'JFX-204\u0000' }, { workCode: 'JFX-204' }],
  ['a code that is no text', { workCode: 204 }, { workCode: undefined }],
  ['a code of 6000 characters', { workCode: LONG }, { workCode: undefined }],
  ['a subtitle that is no text', { subtitle: 7 }, { subtitle: undefined }],
  ['a studio with a control character', { studio: 'Studio\u0001One' }, { studio: 'Studio One' }],
  ['a director that is no text', { director: ['Sato'] }, { director: undefined }],
  ['a series with a control character', { series: 'Series\u0000One' }, { series: 'Series One' }],
  ['a date that is no text', { releaseDate: 20260101 }, { releaseDate: undefined }],
  ['a negative duration', { duration: -1 }, { duration: undefined }],
  ['a duration that is an object', { duration: {} }, { duration: undefined }],
  ['a rating in words', { rating: 'good' }, { rating: undefined }],
  ['views in words', { views: '12k' }, { views: undefined }],
  ['an aspect in words', { coverAspect: '16/9' }, { coverAspect: undefined }],
  ['a flag in words', { isNsfw: 'yes' }, { isNsfw: undefined }],
  ['a lock that is a number', { locked: 1 }, { locked: undefined }],
  ['an unknown kind', { mediaKind: 'film' }, { mediaKind: 'video' }],
  ['a cover that is no address', { cover: 'x y' }, {}],
  ['a cover that is an object', { cover: { url: COVER } }, {}],
  ['covers that are null', { coverImages: null }, {}],
  ['a first cover that is null', { cover: '', coverImages: [null, COVER] }, {}],
  ['a cover that is not https', { coverImages: ['http://cdn.jfox-mock.test/a.png', COVER] }, {}],
  ['a picture without address', { images: ['', { thumbnail: COVER }] }, {}],
  ['101 pictures', { images: Array.from({ length: 101 }, (_, index) => COVER + '?n=' + index) }, {}],
  ['a small picture without address', { images: [{ url: COVER, thumbnail: 'x' }] }, {}],
  ['stills that are null', { thumbnails: null }, {}],
  ['a still without width', { thumbnails: ['x', { url: COVER, width: 0, index: -1 }] }, {}],
  ['performers that are one text', { actors: 'Hanako Yamada' }, {}],
  ['a performer that is null', { actors: ['Hanako Yamada', null, 5] }, { actors: ['Hanako Yamada'] }],
  ['a performer with a line break', { actors: ['Hanako\nYamada'] }, { actors: ['Hanako Yamada'] }],
  ['a performer with a control character', { actors: ['Hanako\u0000Yamada'] }, { actors: ['Hanako Yamada'] }],
  ['a performer of 6000 characters', { actors: [LONG] }, { actors: [LONG.slice(0, 512)] }],
  ['an author that is null', { authors: [null, 'Sato'] }, { authors: ['Sato'] }],
  ['tags that are null', { tags: null }, {}],
  ['tags that are one text', { tags: 'Drama' }, {}],
  ['a tag with a line break', { tags: ['Slow\nburn', 'Drama'] }, { tags: ['Slow burn', 'Drama'] }],
  ['a tag that is null or empty', { tags: [null, '', 'Drama'] }, { tags: ['Drama'] }],
  ['a genre with a line break', { tags: [{ namespace: 'genre', tags: [{ name: 'Slow\nburn', keyword: 'slow\nburn' }, 'Drama'] }] }, { tags: ['Slow burn', 'Drama'] }],
  ['a genre without a name', { tags: [{ namespace: 'genre', tags: [{ keyword: 'x' }, null, { label: 'Drama', keyword: null }] }] }, { tags: ['Drama'] }],
  ['a similar title that is null', { related: [null, { id: 'm103', title: 'Sato' }] }, { related: ['Sato'] }],
  ['a similar title with a control character', { related: [{ id: 'm103', title: 'Sa\u0000to' }, { id: 'm104', title: 'Sato' }] }, { related: ['Sa to', 'Sato'] }],
  ['parts that are one text', { chapters: 'x' }, {}],
  ['a part without an id', { chapters: ['x', { title: 'x' }, { id: 'one', title: 'x\ny' }] }, {}],
  ['a part without a title', { chapters: [{ id: 'one', title: '' }] }, {}],
  ['an empty id of the only part', { singleChapterId: '' }, {}],
  ['a domain of 200 characters', { contentDomain: 'x'.repeat(200) }, { contentDomain: undefined }],
];

/** What the changed plugin answers. This runs inside the plugin: it knows only what it is given. */
function answers(ODD, COVER) {
  const entry = (id, more) => Object.assign({ id, title: 'Sato', workCode: 'JFX-204', actors: ['Hanako Yamada'], studio: 'Studio One', cover: COVER }, more);
  const odd = (index) => entry('odd-' + index, ODD[index][1]);
  const all = () => ODD.map((_, index) => odd(index));
  const unreadable = [null, 'x', {}, { id: 'm1', title: '' }];
  const lists = {
    shelves: () => ({ sections: [{ title: 'Odd', items: all() }, null, { title: 'x' }] }),
    empty: () => ({ items: [] }),
    unreadable: () => ({ items: unreadable }),
    noShelf: () => ({ sections: ['x', { title: 'x' }] }),
  };
  const charts = {
    performers: [
      { name: 'Hanako Yamada', avatar: COVER, url: 'https://site.jfox-mock.test/performers/1', keyword: 'Hanako Yamada' },
      null,
      { name: '' },
      { title: 'Sa\nto', url: null, avatar: 'x y', keyword: '' },
    ],
    titles: [{ id: 'm101', title: 'Sato' }, { title: 'No id' }, { id: 'm102', title: 'One\ttwo', cover: 'x y' }],
    unreadable,
  };
  const streams = [null, { label: 'No address' }, { url: 'http://cdn.jfox-mock.test/a.mp4' }, { url: COVER + '\u0000' }];
  return {
    defaultFeed: 'shelves',
    feeds: Object.keys(lists).map((key) => ({ key, label: key })),
    rankings: Object.keys(charts).map((key) => ({ key, label: key, metric: 'views', category: 'jav', kind: key === 'titles' ? 'work' : 'actress' })),
    feed: async (key) => lists[key](),
    ranking: async (key) => ({ items: charts[key] }),
    search: async ({ keyword }) => ({ items: keyword === 'unreadable' ? unreadable : [entry('first'), odd(Number(keyword)), entry('last')] }),
    detail: async (id) => (id === 'parts' ? entry(id, { chapters: ['x', { id: '' }] }) : Object.assign(id === 'first' ? entry(id) : odd(Number(id.slice(4))), { id })),
    videos: async (id) => (id === 'first' ? [...streams, { url: 'https://cdn.jfox-mock.test/a.mp4', quality: 720 }] : streams),
  };
}

/** Of a work, the fields that `shown` names; of its tags and similar titles, what they are called. */
function fields(work, shown) {
  const called = { tags: ({ label }) => label, related: ({ title }) => title };
  return Object.fromEntries(Object.keys(shown).map((key) => [key, called[key] ? work[key]?.map(called[key]) : work[key]]));
}

describe(`one odd value in what a source answers (${runtimeLabel})`, () => {
  let dirs, mock, core, api;
  before(async () => {
    dirs = makeDirs('answers');
    const pluginDir = path.join(dirs.root, 'plugins');
    fs.cpSync(path.join(desktopRoot, 'tools', 'mock-source', 'plugins'), pluginDir, { recursive: true });
    const file = path.join(pluginDir, 'jfoxmock.js');
    const changed = 'Object.assign(plugin, (' + answers + ')(' + JSON.stringify(ODD) + ', ' + JSON.stringify(COVER) + '))';
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('Park.register({', () => 'const register = (plugin) => Park.register(' + changed + ');\nregister({'));
    mock = await startMockSource({ pluginDir });
    tls.setDefaultCACertificates([mock.caCertPem]);
    core = await createCore({ dataDir: dirs.dataDir, keyDir: dirs.keyDir, network: routeP(mock) });
    api = apiClient((await core.listen()).origin);
    await installFromRepository(api, mock, 'jfoxmock');
  });
  after(async () => {
    await core?.close();
    await mock?.close();
    dirs?.remove();
  });
  const search = (query) => api.post('/api/v1/search', { query, scope: 'all', source: 'jfoxmock', limit: 10 });
  const ids = (items) => items.map(({ workId }) => workId);

  test('in a search: the others stand, and the entry shows what can be read of it', async () => {
    for (const [index, [what, , shown]] of ODD.entries()) {
      const answer = await search(String(index));
      assert.equal(answer.status, 200, what + ': ' + answer.text);
      assert.deepEqual(ids(answer.json.items), shown ? ['first', 'odd-' + index, 'last'] : ['first', 'last'], what);
      if (shown) assert.deepEqual(fields(answer.json.items[1], shown), shown, what);
    }
  });

  test("on a title's own page", async () => {
    for (const [index, [what, , shown]] of ODD.entries()) {
      if (!shown) continue;
      const answer = await api.get('/api/v1/works/jfoxmock/odd-' + index);
      assert.equal(answer.status, 200, what + ': ' + answer.text);
      assert.deepEqual(fields(answer.json.work ?? answer.json, shown), shown, what);
    }
  });

  test('in shelves: all of them at once', async () => {
    const kept = ODD.flatMap(([, , shown], index) => (shown ? ['odd-' + index] : []));
    const feed = await api.get('/api/v1/works?source=jfoxmock&feed=shelves&limit=200');
    assert.equal(feed.status, 200, feed.text);
    assert.deepEqual(feed.json.sections.map(({ title, items }) => [title, ids(items)]), [['Odd', kept]]);
    const home = await api.get('/api/v1/discovery?limit=100');
    assert.equal(home.status, 200, home.text);
    assert.deepEqual(home.json.shelves.map(({ title, items }) => [title, ids(items)]), [['Odd', kept]]);
  });

  test('in a chart', async () => {
    const chart = async (board) => {
      const answer = await api.get('/api/v1/rankings?source=jfoxmock&limit=10&board=' + board);
      assert.equal(answer.status, 200, answer.text);
      return answer.json.items.map(({ title, workId, url, keyword, coverAuthorization }) => ({ title, workId, url, keyword, cover: coverAuthorization !== undefined }));
    };
    assert.deepEqual(await chart('performers'), [
      { title: 'Hanako Yamada', workId: undefined, url: 'https://site.jfox-mock.test/performers/1', keyword: 'Hanako Yamada', cover: true },
      { title: 'Sa to', workId: undefined, url: undefined, keyword: undefined, cover: false },
    ]);
    assert.deepEqual(await chart('titles'), [
      { title: 'Sato', workId: 'm101', url: undefined, keyword: undefined, cover: false },
      { title: 'One two', workId: 'm102', url: undefined, keyword: undefined, cover: false },
    ]);
  });

  test('among the streams of a title', async () => {
    assert.equal((await api.get('/api/v1/works/jfoxmock/first')).status, 200);
    const answer = await api.get('/api/v1/works/jfoxmock/first/media-choices/_');
    assert.equal(answer.status, 200, answer.text);
    assert.deepEqual(answer.json.items.map(({ quality }) => quality), [720]);
  });

  test('an empty list is no fault, and an answer of which nothing can be read stays one', async () => {
    const feed = (key) => api.get('/api/v1/works?source=jfoxmock&limit=10&feed=' + key);
    const empty = await feed('empty');
    assert.deepEqual([empty.status, empty.json.items], [200, []]);
    const page = (index) => api.get('/api/v1/works/jfoxmock/' + index);
    const answers = {
      search: await search('unreadable'),
      list: await feed('unreadable'),
      shelves: await feed('noShelf'),
      chart: await api.get('/api/v1/rankings?source=jfoxmock&limit=10&board=unreadable'),
      'a title without a name': await page('odd-' + ODD.findIndex(([what]) => what === 'neither title nor code')),
      'the parts of a title': await page('parts'),
      streams: await api.get('/api/v1/works/jfoxmock/odd-0/media-choices/_'),
    };
    for (const [what, answer] of Object.entries(answers)) assert.deepEqual([answer.status, answer.error?.code], [502, 'PARSE'], what + ': ' + answer.text);
  });
});

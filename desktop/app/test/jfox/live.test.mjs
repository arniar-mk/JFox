// What a search gives when a source fails, is slow, repeats itself or is set up for another
// language in the middle of it: what the others have, at once; nothing shown before is lost;
// and the next request goes on where this one stopped (R7, and R6b in the same way).
import assert from 'node:assert/strict';
import { after, afterEach, before, beforeEach, describe, test } from 'node:test';
import { startMockSource } from '../../../tools/mock-source/src/index.mjs';
import { RETRY_MS } from '../../dist/jfox/lists.js';
import { codes, films, same, startSite } from './site.mjs';

const person = (value) => ({ type: 'person', value });
const genre = (value) => ({ type: 'genre', value });
const keyword = (value) => ({ type: 'keyword', value });
const series = (value) => ({ type: 'series', value });
const not = (token) => ({ ...token, negated: true });

let mock;
before(async () => {
  mock = await startMockSource();
});
after(() => mock?.close());

let started, api, jfox, now, site, asked, item, page;
/** `translated`: the sources that have everything in the language of the interface. */
const start = async (translated) => {
  await started?.stop();
  now = Date.UTC(2026, 0, 15);
  started = await startSite({ mock, now: () => now, translated });
  ({ api, jfox, site, asked, item, page } = started);
};
beforeEach(() => start());
afterEach(async () => {
  await started?.stop();
  started = undefined;
});

/** R7: the titles, how many there are in all, whether there are more, and whether a source has not said what it has. */
const search = async (tokens, limit = 48, { language, ...query } = {}) => {
  asked.length = 0;
  const { status, text, json } = await api.post('/api/v1/jfox/titles/search', { tokens, kind: 'live-action', limit, ...query }, language ? { 'x-jfox-locale': language } : {});
  assert.equal(status, 200, text);
  return { ids: json.titles.map(({ id }) => id), total: json.total, hasMore: json.hasMore === true, unanswered: json.unanswered === true };
};
/** 山田花子 with a long page at a and a short one at b. */
const herPages = () => {
  page('person', 'a', '/actresses/hanako', '山田花子', 'Hanako Yamada');
  page('person', 'b', '/models/17', '山田花子', 'Hanako Yamada');
  site.pages = { 'a /actresses/hanako': films(101, 200), 'b /models/17': films(301, 310) };
};

describe('a source that fails', () => {
  for (const code of ['HTTP', 'RATE_LIMITED', 'TIMEOUT', 'VERIFICATION_REQUIRED']) {
    test(code + ': at the first page, then at a later one; the list goes on as soon as it answers, under any name', async () => {
      herPages();
      site.fails = { 'a /actresses/hanako': code };
      const first = await search([person('山田花子')]);
      assert.deepEqual(first, { ids: codes(films(301, 310)), total: 10, hasMore: true, unanswered: true });

      site.fails = {};
      const second = await search([person('Hanako Yamada')], 96);
      assert.deepEqual([second.total, second.hasMore, second.unanswered], [82, true, false], 'the first two pages of it');
      site.fails = { 'a /actresses/hanako': code };
      const third = await search([person('山田花子')], 144);
      assert.deepEqual([third.total, third.hasMore, third.unanswered], [82, true, true]);

      site.fails = {};
      const last = await search([person('Hanako Yamada')], 192);
      assert.deepEqual(asked, ['a /actresses/hanako more']);
      assert.deepEqual([last.total, last.hasMore, last.unanswered], [110, false, false]);
    });
  }

  test('is not mentioned where the others have enough, nor asked again by the same request', async () => {
    herPages();
    site.fails = { 'b /models/17': 'HTTP' };
    assert.deepEqual([(await search([person('山田花子')], 24)).unanswered, asked.length], [false, 2]);
    assert.deepEqual([(await search([person('Hanako Yamada')], 24)).unanswered, asked], [false, []]);
  });

  test('after half of a page: that is shown, and the next request begins again and goes past it', async () => {
    site.finds = { 海边: { a: films(101, 200) } };
    site.cuts = { 'a 海边': 'TIMEOUT' };
    const first = await search([keyword('海边')]);
    assert.deepEqual([first.total, first.hasMore, first.unanswered], [18, true, true]);
    site.cuts = {};
    const second = await search([keyword('海边')], 96);
    assert.deepEqual(asked, ['a 海边', 'a 海边 more', 'a 海边 more']);
    assert.deepEqual([second.total, second.hasMore], [100, false]);
    assert.ok(first.ids.every((id) => second.ids.includes(id)));
  });

  test('in a search for more titles like one: the others are given, and it comes with the next ones', async () => {
    herPages();
    jfox.titles.absorb([{ ...item('a', 100), actors: ['山田花子'] }], 2);
    const more = async (body) => {
      const { status, text, json } = await api.post('/api/v1/jfox/titles/JFX-100/similar/more', body);
      assert.equal(status, 200, text);
      return [json.items.map(({ title }) => title.id), json.hasMore, json.nextCursor];
    };
    site.fails = { 'a /actresses/hanako': 'HTTP' };
    const [first, hasMore, cursor] = await more({ limit: 20 });
    assert.deepEqual([first, hasMore], [codes(films(301, 310)), true]);
    site.fails = {};
    const [second] = await more({ limit: 20, cursor });
    assert.deepEqual(second, codes(films(101, 120)));
  });
});

test('a slow source holds nobody up; what it was asked for comes with the next answer', async () => {
  herPages();
  page('person', 'c', '/cast/5', '山田花子');
  site.pages['c /cast/5'] = [401];
  let [answerA, answerC] = [];
  site.holds = { 'a /actresses/hanako': new Promise((resolve) => (answerA = resolve)), 'c /cast/5': new Promise((resolve) => (answerC = resolve)) };
  const waiting = search([person('山田花子')]);
  while (!jfox.titles.resolve('JFX-301')) await new Promise((resolve) => setImmediate(resolve));
  // There is something: after some seconds that is enough.
  now += 10_000;
  answerC();
  const first = await waiting;
  assert.deepEqual([first.total, first.hasMore, first.unanswered], [11, true, false]);
  answerA();
  const second = await search([person('Hanako Yamada')], 96);
  assert.deepEqual(asked, ['a /actresses/hanako more', 'a /actresses/hanako more'], 'its first page is not asked for twice');
  assert.deepEqual([second.total, second.hasMore], [111, false]);
});

describe('two languages at once: each device sets the sources up for its own', () => {
  test('neither ends the list of the other', async () => {
    await start(['a', 'b']);
    herPages();
    site.finds = { 海边: { a: films(401, 500) } };
    for (const tokens of [[person('山田花子')], [keyword('海边')]]) {
      const totals = { 'zh-CN': [], en: [] };
      for (const limit of [48, 96, 144]) {
        for (const language of ['zh-CN', 'en']) totals[language].push((await search(tokens, limit, { language })).total);
      }
      assert.deepEqual(totals['zh-CN'].at(-1), tokens[0].type === 'person' ? 110 : 100);
      assert.deepEqual(totals.en, totals['zh-CN']);
    }
  });

  test('a call that the other language cuts off is made again', async () => {
    await start(['a', 'b']);
    herPages();
    let answer;
    site.holds = { 'a /actresses/hanako': new Promise((resolve) => (answer = resolve)) };
    const waiting = search([person('山田花子')], 48, { language: 'zh-CN' });
    while (asked.length < 2) await new Promise((resolve) => setImmediate(resolve));
    site.language = 'en';
    answer();
    const { total, unanswered } = await waiting;
    assert.deepEqual([total, unanswered], [46, false]);
    assert.deepEqual(asked, ['a /actresses/hanako', 'b /models/17', 'a /actresses/hanako']);
  });

  test('a page has an address in each of them: the one of the interface is asked, but a list goes on where it was begun', async () => {
    page('person', 'a', '/cn/actresses/hanako', '山田花子');
    site.pages = { 'a /cn/actresses/hanako': films(101, 200), 'a /en/actresses/hanako': films(101, 200) };
    await search([person('山田花子')], 48, { language: 'en' });
    assert.deepEqual(asked, ['a /cn/actresses/hanako'], 'where it is in English is not known');
    page('person', 'a', '/en/actresses/hanako', 'Hanako Yamada');
    const { total } = await search([person('Hanako Yamada')], 144, { language: 'en' });
    assert.deepEqual([asked, total], [['a /cn/actresses/hanako more', 'a /cn/actresses/hanako more'], 100]);
    now += 11 * 60_000;
    await search([person('山田花子')], 48, { language: 'en' });
    assert.deepEqual(asked, ['a /en/actresses/hanako']);
    await search([person('山田花子')], 48, { language: 'zh-CN' });
    assert.deepEqual(asked, ['a /cn/actresses/hanako']);
  });
});

describe('what is not wanted', () => {
  test('is read to its end, however much there is of it', async () => {
    page('series', 'a', '/series/one', '系列一');
    site.genres = { a: [['/genres/1', '剧情']] };
    site.pages = { 'a /series/one': films(101, 130), 'a /genres/1': films(1, 120) };
    const { ids, hasMore } = await search([series('系列一'), not(genre('剧情'))]);
    same(ids, codes(films(121, 130)));
    assert.equal(hasMore, false);
  });

  test('is searched for in the same words whatever it is called', async () => {
    // No source lists its genres; one title tells that ドラマ is what the table calls 剧情.
    page('series', 'a', '/series/one', '系列一');
    page('genre', 'b', '/genres/drama', 'ドラマ', '剧情');
    site.pages = { 'a /series/one': films(101, 130) };
    site.finds = { 剧情: { a: [101] }, Drama: { b: [102] }, ドラマ: { c: [103] } };
    const answers = [];
    for (const name of ['剧情', 'Drama', 'ドラマ']) answers.push((await search([series('系列一'), not(genre(name))])).ids);
    same(answers[0], codes(films(103, 130)));
    assert.deepEqual([answers[1], answers[2]], [answers[0], answers[0]]);
  });
});

test('a source that could not say which genres it has is asked again in a while, though another has the genre', async () => {
  site.genres = { a: [['/genres/1', '剧情']], b: [['/tags/drama', 'Drama']] };
  site.pages = { 'a /genres/1': films(101, 110), 'b /tags/drama': films(201, 210) };
  site.fails = { 'b genres': 'HTTP' };
  assert.equal((await search([genre('剧情')])).total, 10);
  site.fails = {};
  assert.equal((await search([genre('Drama')])).total, 10, 'not at once');
  now += RETRY_MS;
  await search([genre('剧情')]);
  assert.equal((await search([genre('剧情')])).total, 20);
});

test('a genre with two pages at one source has the films of both in every language', async () => {
  await start(['a']);
  site.genres = { 'a zh-CN': [['/cn/genres/1', '泳装'], ['/cn/genres/2', '水着']], 'a en': [['/en/genres/1', 'Swimsuit'], ['/en/genres/2', 'Swimsuit']] };
  site.pages = { 'a /cn/genres/1': films(101, 120), 'a /cn/genres/2': films(116, 135), 'a /en/genres/1': films(101, 120), 'a /en/genres/2': films(116, 135) };
  for (const [language, name] of [['zh-CN', '泳装'], ['en', 'Swimsuit']]) same((await search([genre(name)], 48, { language })).ids, codes(films(101, 135)), language);
});

describe('what a list has shown stays in it, at its place, and what is new comes after it', () => {
  const ORDERS = ['popular', 'relevance', 'newest', 'longest', 'shortest'];
  const MINUTE = 60_000;
  /** A list as 显示更多 takes it on: it says what it shows, and has as many as were asked for. `between`: what happens before each further request. */
  const grow = async (tokens, sort, limits, between = () => {}) => {
    let shown = [];
    for (const limit of limits) {
      if (shown.length) between();
      const { ids } = await search(tokens, limit, { sort, shown });
      const which = [tokens[0].type, sort, limit].join(' ');
      assert.deepEqual(ids.slice(0, shown.length), shown, which);
      if (shown.length) assert.equal(ids.length, limit, which);
      shown = ids;
    }
    return shown;
  };

  test('when the page of somebody becomes known after the names were searched for', async () => {
    site.finds = { 系列三: { a: films(101, 160), b: films(151, 200) } };
    for (const n of films(101, 200)) site.titles[n] = '系列三 第' + n + '集';
    const { ids: shown } = await search([series('系列三')]);
    const before = await search([series('系列三')], 144, { shown });
    assert.deepEqual([before.total, before.hasMore], [100, false]);
    // One of them is opened.
    page('series', 'a', '/series/3', '系列三', 'Series Three');
    site.pages = { 'a /series/3': films(140, 210) };
    const after = await search([series('系列三')], 144, { shown: before.ids });
    assert.deepEqual(after.ids.slice(0, 100), before.ids);
    same((await search([series('Series Three')], 192, { shown: after.ids })).ids, codes(films(101, 210)));
  });

  test('when more is loaded: in every order, at once or after what was read is forgotten, with new films at the top of the sources by then', async () => {
    const [a, b] = [films(501, 660), films(1501, 1660)];
    // Neither their dates nor their lengths are in the order the sources have them in.
    for (const n of [...films(101, 660), ...films(1101, 1660)]) {
      site.facts[n] = { releaseDate: new Date(Date.UTC(2025, 11, 28 - ((n * 7919) % 1500))).toISOString().slice(0, 10), durationSeconds: 60 * (60 + ((n * 37) % 120)) };
    }
    herPages();
    site.genres = { a: [['/genres/1', '剧情']], b: [['/tags/drama', '剧情']] };
    site.pages = { 'a /actresses/hanako': a, 'b /models/17': b, 'a /genres/1': a, 'b /tags/drama': b };
    site.finds = { 海边: { a, b } };
    const later = () => {
      now += 11 * MINUTE;
      for (const list of [a, b]) list.unshift(...films(list[0] - 6, list[0] - 1));
    };
    for (const token of [person('山田花子'), genre('剧情'), keyword('海边')]) {
      for (const sort of ORDERS) {
        later();
        await grow([token], sort, [48, 96, 144]);
        later();
        await grow([token], sort, [48, 96, 144], later);
      }
    }
    // Opened anew it says nothing of that, and has the order of the sources.
    later();
    const [first, second] = (await search([keyword('海边')], 48, { sort: 'popular' })).ids;
    same([first, second], codes([a[0], b[0]]));
  });

  test('when what was read of one source is forgotten before what was read of the other', async () => {
    herPages();
    site.pages = { 'a /actresses/hanako': films(101, 170), 'b /models/17': films(301, 500) };
    // The one at a is read to its end by the second request, the one at b goes on.
    const shown = await grow([person('山田花子')], 'popular', [48, 96, 144, 192, 240, 270], () => (now += 6 * MINUTE));
    same(shown, codes([...films(101, 170), ...films(301, 500)]));
  });

  test('when all of it has to be read again first', async () => {
    page('person', 'a', '/actresses/hanako', '山田花子');
    site.genres = { a: [['/genres/1', '剧情']] };
    site.pages = { 'a /actresses/hanako': films(101, 700), 'a /genres/1': films(101, 700) };
    site.finds = { 海边: { a: films(101, 700) } };
    for (const token of [person('山田花子'), genre('剧情'), keyword('海边')]) {
      const shown = await grow([token], 'popular', [48, 96, 144, 192, 240, 288], () => (now += 11 * MINUTE));
      // Back to it, after another while: it is as it was left, and each source is asked for one page.
      now += 11 * MINUTE;
      assert.deepEqual((await search([token], 288, { sort: 'popular', shown })).ids, shown);
      assert.ok(asked.length <= 3, asked.join(', '));
    }
  });
});

test('titles like those of somebody are the same under each name', async () => {
  herPages();
  site.pages = { 'a /actresses/hanako': [101, 102], 'b /models/17': [103] };
  jfox.titles.absorb([{ ...item('a', 101), series: '系列一', actors: ['山田花子'] }, { ...item('a', 104), series: '系列一' }], 2);
  const like = (value) => search([{ type: 'similarTo', value }]);
  const first = await like('山田花子');
  same(asked, ['a /actresses/hanako', 'b /models/17']);
  assert.deepEqual([first.ids, first.hasMore], [codes([101, 104]), false]);
  assert.deepEqual([await like('Hanako Yamada'), asked], [first, []]);
});

test('a page is asked for once in a while only when there is nothing on it', async () => {
  herPages();
  site.pages['a /actresses/hanako'] = [];
  await search([person('山田花子')]);
  now += RETRY_MS;
  await search([person('山田花子')], 49);
  assert.deepEqual(asked, ['a /actresses/hanako']);
});

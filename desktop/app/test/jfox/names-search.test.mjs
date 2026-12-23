// A search for a person, series, director, studio or genre gives the same titles under any
// of its names, and what was asked for one name is not asked again for another (R7). More
// titles like one are looked for by its people and genres in the same way (R6b).
import assert from 'node:assert/strict';
import { after, afterEach, before, beforeEach, describe, test } from 'node:test';
import { startMockSource } from '../../../tools/mock-source/src/index.mjs';
import { RETRY_MS, WORD_TTL_MS } from '../../dist/jfox/service.js';
import { installFromMock, jfoxClient, sleep } from './client.mjs';
import { startTestBackend } from './harness.mjs';
import { codes, films, KEYS, same, startSite } from './site.mjs';

const SEARCH = '/api/v1/jfox/titles/search';

const person = (value) => ({ type: 'person', value });
const genre = (value) => ({ type: 'genre', value });
const keyword = (value) => ({ type: 'keyword', value });
const not = (token) => ({ ...token, negated: true });

let mock;
before(async () => {
  mock = await startMockSource();
});
after(() => mock?.close());

describe('people, series, directors, studios and genres are searched for under all their names', () => {
  let started, api, jfox, now, site, asked, item, page;

  beforeEach(async () => {
    now = Date.UTC(2026, 0, 15);
    started = await startSite({ mock, now: () => now });
    ({ api, jfox, site, asked, item, page } = started);
  });
  afterEach(() => started?.stop());

  /** 山田花子 with two pages at a, one for each of two names, and one at b that has both. */
  const twoPages = () => {
    page('person', 'a', '/actresses/hanako', '山田花子');
    page('person', 'a', '/actresses/hana', '山田はな');
    page('person', 'b', '/models/17', '山田花子', '山田はな');
  };
  /** 佐藤一, of whom no source has a page: two sources name the only person of one title. */
  const noPage = () => {
    jfox.entities.absorbWorkDetail('JFX-900', 'a', { actors: ['佐藤一'] });
    jfox.entities.absorbWorkDetail('JFX-900', 'b', { actors: ['Hajime Sato'] });
  };

  /** R7: the titles, how many there are in all, and whether the sources have more. */
  const search = async (tokens, query = {}) => {
    asked.length = 0;
    const { status, text, json } = await api.post(SEARCH, { tokens, kind: 'live-action', ...query });
    assert.equal(status, 200, text);
    return { ids: json.titles.map(({ id }) => id), total: json.total, hasMore: json.hasMore === true };
  };

  test('a person: the same titles, order, total and hasMore, whichever name is first, and only the first asks the sources', async () => {
    page('person', 'a', '/cn/actresses/hanako', '山田花子');
    page('person', 'a', '/en/actresses/hanako', 'Hanako Yamada');
    page('person', 'b', '/models/17', '山田花子', '山田はな');
    site.pages = { 'a /cn/actresses/hanako': films(101, 150), 'b /models/17': films(140, 160) };
    const names = ['山田花子', 'Hanako Yamada', '山田はな', '山田花子 (山田はな)', 'HANAKO  yamada'];
    for (const sort of [undefined, 'popular', 'newest', 'relevance', 'longest']) {
      let expected;
      for (const first of names) {
        jfox.words.clear();
        const found = await search([person(first)], { sort });
        assert.deepEqual(asked, ['a /cn/actresses/hanako', 'b /models/17'].map((line) => line + (sort === 'popular' ? ' saved' : '')));
        expected ??= found;
        assert.deepEqual(found, expected, sort + ', ' + first + ' first');
        for (const value of names) assert.deepEqual([await search([person(value)], { sort }), asked], [expected, []], sort + ', ' + value + ' after ' + first);
      }
      assert.deepEqual([expected.ids.length, expected.total, expected.hasMore], [57, 57, true], sort);
    }
  });

  test('a studio, a series and a director likewise', async () => {
    for (const [type, names] of [['studio', ['片商一', 'Studio One', 'STUDIO-ONE']], ['series', ['系列一', 'Series One']], ['director', ['监督甲', 'Director Ko']]]) {
      page(type, 'a', '/pages/' + type, names[0], names[1]);
      site.pages = { ['a /pages/' + type]: films(101, 103) };
      for (const first of names) {
        jfox.words.clear();
        const expected = await search([{ type, value: first }]);
        assert.deepEqual([expected.ids, asked], [codes([101, 102, 103]), ['a /pages/' + type]], first);
        for (const value of names) assert.deepEqual([await search([{ type, value }]), asked], [expected, []], value + ' after ' + first);
      }
    }
  });

  test('a genre: the pages of every source in any language, and each title is labelled as its page is', async () => {
    site.genres = {
      a: [['/genres/1', '中文字幕'], ['/genres/2', '剧情']],
      b: [['/tags/zh', 'Chinese Subtitles'], ['/tags/zh-2', 'Chinese Subtitle'], ['/tags/other', 'Drama']],
    };
    site.pages = { 'a /genres/1': [101, 102], 'b /tags/zh': [103], 'b /tags/zh-2': [104] };
    site.finds = { film: { a: films(101, 106) } };
    const names = ['中文字幕', 'Chinese Subtitles', 'chinese subtitle'];
    for (const first of names) {
      jfox.words.clear();
      const expected = await search([genre(first)]);
      same(expected.ids, codes(films(101, 104)));
      assert.deepEqual(asked, ['a /genres/1', 'b /tags/zh', 'b /tags/zh-2'], first);
      for (const value of names) assert.deepEqual([await search([genre(value)]), asked], [expected, []], value + ' after ' + first);
    }
    const { titles } = (await api.post(SEARCH, { tokens: [genre('中文字幕')] })).json;
    assert.deepEqual(titles.map(({ editions }) => editions), titles.map(() => ['中字']));

    const without = await search([keyword('film'), not(genre('中文字幕'))]);
    same(without.ids, codes([105, 106]));
    assert.deepEqual([await search([keyword('film'), not(genre('Chinese Subtitles'))]), asked], [without, []]);
  });

  test('a name two people share finds the titles of both; neither of them finds the other\'s', async () => {
    page('person', 'a', '/models/17', '山田花子', 'Hanako');
    page('person', 'a', '/models/18', '佐藤花子', 'Hanako');
    site.pages = { 'a /models/17': [101], 'a /models/18': [102] };
    same((await search([person('Hanako')])).ids, codes([101, 102]));
    assert.deepEqual((await search([person('山田花子')])).ids, codes([101]));
    assert.deepEqual((await search([person('佐藤花子')])).ids, codes([102]));
  });

  test('two names of one person in one request are one condition, asked for once', async () => {
    page('person', 'a', '/actresses/hanako', '山田花子', 'Hanako Yamada');
    site.pages = { 'a /actresses/hanako': [101, 102] };
    const both = await search([person('山田花子'), person('Hanako Yamada')]);
    assert.deepEqual([both.ids, asked], [codes([101, 102]), ['a /actresses/hanako']]);
    assert.deepEqual((await search([person('山田花子'), not(person('Hanako Yamada'))])).ids, []);
  });

  test('unwanted: every title goes that is on a page, or that a search for any of the names finds', async () => {
    twoPages();
    site.pages = { 'a /actresses/hana': [101], 'a /actresses/hanako': [102], 'b /models/17': [103] };
    site.finds = { film: { a: films(101, 110) }, 山田花子: { a: [104] }, 山田はな: { b: [105, 106] } };
    const expected = await search([keyword('film'), not(person('山田花子'))]);
    same(expected.ids, codes(films(107, 110)));
    // Which of the names comes first is of no matter.
    const requests = asked.map((line) => line.replace('山田花子 | 山田はな', '山田はな | 山田花子'));
    same(requests, ['a,b,c film', 'a,b,c 山田はな | 山田花子', 'a /actresses/hana', 'a /actresses/hanako', 'b /models/17']);
    for (const value of ['山田はな', '山田花子（山田はな）']) assert.deepEqual([await search([keyword('film'), not(person(value))]), asked], [expected, []], value);
  });

  test('a name learnt between two searches changes nothing; a page learnt is asked for too', async () => {
    page('person', 'a', '/actresses/hanako', '山田花子');
    site.pages = { 'a /actresses/hanako': films(101, 103), 'b /models/17': [104] };
    const expected = await search([person('山田花子')]);
    page('person', 'a', '/actresses/hanako', 'Hanako Yamada');
    assert.deepEqual([await search([person('Hanako Yamada')]), asked], [expected, []]);
    page('person', 'b', '/models/17', 'Hanako Yamada');
    same((await search([person('山田花子')])).ids, codes(films(101, 104)));
  });

  test('another name reads on where the first stopped, on two pages of one source by a cursor each', async () => {
    twoPages();
    site.pages = { 'a /actresses/hana': films(201, 240), 'a /actresses/hanako': films(101, 200), 'b /models/17': films(301, 310) };
    const first = await search([person('山田花子')], { limit: 48 });
    assert.deepEqual(asked, ['a /actresses/hana', 'a /actresses/hanako', 'b /models/17']);
    assert.deepEqual([first.total, first.hasMore], [82, true]);

    const second = await search([person('山田はな')], { limit: 96 });
    assert.deepEqual(asked, ['a /actresses/hana more', 'a /actresses/hanako more']);
    assert.deepEqual([second.total, second.hasMore], [122, true]);
    assert.deepEqual([await search([person('山田花子')], { limit: 96 }), asked], [second, []]);

    const third = await search([person('山田花子')], { limit: 144 });
    assert.deepEqual(asked, ['a /actresses/hanako more']);
    assert.deepEqual([third.total, third.hasMore], [150, false]);
    assert.deepEqual([(await search([person('山田はな')], { limit: 192 })).total, asked], [150, []], 'all is read');
  });

  test('only the same request reads nothing more, under any name; with another condition the page is read on', async () => {
    page('person', 'a', '/actresses/hanako', '山田花子', 'Hanako Yamada');
    site.pages = { 'a /actresses/hanako': films(101, 200) };
    site.finds = { beach: { a: films(170, 180) } };
    await search([person('山田花子')]);
    assert.deepEqual(asked, ['a /actresses/hanako']);
    await search([person('Hanako Yamada')]);
    assert.deepEqual(asked, []);

    const expected = await search([person('Hanako Yamada'), keyword('beach')]);
    same(expected.ids, codes([170, 171, 172]), 'the first of them are on the second page');
    same(asked, ['a,b,c beach', 'a /actresses/hanako more']);
    assert.deepEqual([await search([person('山田花子'), keyword('beach')]), asked], [expected, []]);
  });

  test('each page of a genre is read as far as titles are wanted, and together they have one say in the order', async () => {
    site.genres = { a: [['/genres/1', '剧情']], b: [['/tags/drama', 'Drama']] };
    site.pages = { 'a /genres/1': films(101, 190), 'b /tags/drama': films(148, 237) };
    const first = await search([genre('剧情')], { sort: 'popular', limit: 40 });
    assert.deepEqual([first.ids, first.total, first.hasMore], [codes(films(101, 140)), 95, true], 'JFX-148, on both, is not the first');
    const second = await search([genre('Drama')], { sort: 'popular', limit: 80 });
    assert.deepEqual([asked, second.total, second.hasMore], [['a /genres/1 more', 'b /tags/drama more'], 137, false]);
  });

  test('a page whose cursor upstream has lost is begun again, and the search goes on', async () => {
    twoPages();
    site.pages = { 'a /actresses/hana': [201], 'a /actresses/hanako': films(101, 200), 'b /models/17': [301] };
    await search([person('山田花子')], { limit: 48 });
    site.cursors.clear();
    const { total, hasMore } = await search([person('山田はな')], { limit: 96 });
    assert.deepEqual(asked, ['a /actresses/hanako more', 'a /actresses/hanako', 'a /actresses/hanako more']);
    assert.deepEqual([total, hasMore], [74, true]);
  });

  test('three pages at each of three sources, and many words beside them, stay within the calls of one request', async () => {
    // Pages named after the person, one for each stage name. As each source has a page for each, two titles have to tell that two names are one person's.
    const names = ['山田はな', '山田花子', '花山はな'];
    const pages = KEYS.flatMap((source) => names.map((name) => source + ' /actresses/' + name));
    pages.forEach((at, index) => {
      const [source, address] = at.split(' ');
      page('person', source, address, names[index % 3]);
      site.pages[at] = films(1001 + (index % 3) * 200, 1200 + (index % 3) * 200);
    });
    for (const [title, two] of [['JFX-901', names.slice(0, 2)], ['JFX-902', names.slice(1)], ['JFX-903', names.slice(0, 2)], ['JFX-904', names.slice(1)]]) {
      two.forEach((name, index) => jfox.entities.absorbWorkDetail(title, KEYS[index], { actors: [name] }));
    }
    const first = await search([person('山田花子')], { limit: 2000 });
    assert.deepEqual([asked, first.total, first.hasMore], [pages, 3 * 36, true]);

    // Three rounds more, the third as far as 24 calls go. What is left out then comes first the next time.
    const [early, late] = [pages.slice(0, 6), pages.slice(6)];
    const more = (...lines) => lines.flat().map((line) => line + ' more');
    const second = await search([person('花山はな')], { limit: 1999 });
    assert.deepEqual([asked, second.total, second.hasMore], [more(pages, pages, early), 3 * 4 * 36, true]);
    const third = await search([person('山田はな')], { limit: 1998 });
    assert.deepEqual([asked, third.total, third.hasMore], [more(late, early, late, early, late), 600, false]);

    jfox.words.clear();
    const words = Array.from({ length: 8 }, (_, index) => 'word ' + index);
    await search([person('山田花子'), not(person('佐藤一')), ...words.map(keyword)], { sort: 'popular' });
    assert.ok(asked.length <= 24, asked.length + ' calls');
    for (const word of words) assert.ok(asked.some((line) => line.includes(word)), word);
  });

  test('a person without a page: found by all the names at once, where a title has one of them in its own name', async () => {
    noPage();
    site.titles = { 101: '佐藤一 1', 102: 'Hajime Sato 2', 103: 'Somebody else' };
    site.finds = { 佐藤一: { a: [101] }, 'Hajime Sato': { b: [102, 103], c: [101] } };
    const names = ['佐藤一', 'Hajime Sato', 'hajime sato'];
    for (const first of names) {
      jfox.words.clear();
      jfox.entityProbeAt.clear();
      const expected = await search([person(first)]);
      same(expected.ids, codes([101, 102]), first);
      // A small search for a page of theirs, of which the details say nothing; then the search itself.
      assert.deepEqual(asked, ['a,b,c Hajime Sato | 佐藤一', 'a details of w101', 'c details of w101', 'b details of w102', 'a,b,c Hajime Sato | 佐藤一'], first);
      for (const value of names) assert.deepEqual([await search([person(value)]), asked], [expected, []], value + ' after ' + first);
    }
  });

  test('a page is looked for once in ten minutes for all the names of a person, not once for each', async () => {
    noPage();
    await search([person('佐藤一')]);
    assert.equal(asked.length, 2);
    jfox.words.clear();
    await search([person('Hajime Sato')]);
    assert.equal(asked.length, 1, 'no small search before the other');
    now += WORD_TTL_MS;
    await search([person('Hajime Sato')]);
    assert.equal(asked.length, 2);
  });

  test('when a source changes while a page is looked for, the next search looks again', async () => {
    noPage();
    site.finds = { 佐藤一: { a: [101] } };
    site.details = {
      get 'a w101'() {
        jfox.invalidate('b');
        return {};
      },
    };
    for (const value of ['佐藤一', 'Hajime Sato']) {
      await search([person(value)]);
      assert.deepEqual(asked, ['a,b,c Hajime Sato | 佐藤一', 'a details of w101', 'a,b,c Hajime Sato | 佐藤一'], value);
    }
  });

  test('a page found through one name serves the others', async () => {
    noPage();
    site.finds = { 'Hajime Sato': { b: [102] } };
    site.details = { 'b w102': { tags: [{ namespace: 'actor', label: 'Hajime Sato', filters: { category: '/actresses/hajime' } }] } };
    site.pages = { 'b /actresses/hajime': [102, 104] };
    const expected = await search([person('佐藤一')]);
    same(expected.ids, codes([102, 104]));
    assert.deepEqual(asked, ['a,b,c Hajime Sato | 佐藤一', 'b details of w102', 'b /actresses/hajime']);
    assert.deepEqual([await search([person('Hajime Sato')]), asked], [expected, []]);
  });

  test('where one spelling of a name nobody knows finds nothing, another is tried; what is found serves both', async () => {
    site.titles = { 101: '瀬戸花子 1' };
    site.finds = { 瀬戸花子: { a: [101] } };
    assert.deepEqual((await search([person('濑户花子')])).ids, []);
    const expected = await search([person('瀬戸花子')]);
    assert.deepEqual([expected.ids, asked], [codes([101]), ['a,b,c 瀬戸花子']]);
    assert.deepEqual([await search([person('濑户花子')]), asked], [expected, []]);
  });

  test('two names are found to be one in either order: of the titles found, one that two sources have is read at both', async () => {
    const shown = (label, category) => ({ actors: [label], tags: [{ namespace: 'actor', label, filters: { category } }] });
    for (const n of [101, 102, 103]) {
      site.details['a w' + n] = shown('山田花子', '/actresses/hanako');
      site.details['b w' + n] = shown('Hanako Yamada', '/models/17');
    }
    site.finds = { 'Hanako Yamada': { b: [102, 103] }, 山田花子: { a: [101, 102] } };
    site.pages = { 'a /actresses/hanako': [101, 102, 104], 'b /models/17': [102, 103] };
    same((await search([person('Hanako Yamada')])).ids, codes([102, 103]));
    same((await search([person('山田花子')])).ids, codes([101, 102, 103, 104]));
    same(asked.filter((line) => line.includes('details')), ['a details of w102', 'b details of w102']);
    same((await search([person('Hanako Yamada')])).ids, codes([101, 102, 103, 104]));
  });

  test('the films of 佐藤桜 (はな) are not those of another はな', async () => {
    page('person', 'a', '/actresses/hana', 'はな');
    page('person', 'a', '/actresses/sakura', '佐藤桜');
    page('series', 'a', '/series/one', '系列一');
    site.pages = { 'a /actresses/hana': [101], 'a /actresses/sakura': [102], 'a /series/one': [101, 102] };
    jfox.titles.absorb([{ ...item('a', 102), actors: ['佐藤桜 (はな)'] }], 2);
    assert.deepEqual((await search([person('はな')])).ids, codes([101]));
    assert.deepEqual((await search([{ type: 'series', value: '系列一' }, not(person('はな'))])).ids, codes([102]));
    assert.deepEqual((await search([{ type: 'series', value: '系列一' }, not(person('佐藤桜'))])).ids, codes([101]));
  });

  test('somebody without a page whom one source calls by a single word is not looked for by that word', async () => {
    // Of a name of one word, two titles have to tell whose it is.
    for (const title of ['JFX-900', 'JFX-901']) {
      jfox.entities.absorbWorkDetail(title, 'a', { actors: ['山田花子'] });
      jfox.entities.absorbWorkDetail(title, 'b', { actors: ['Hana'] });
    }
    page('series', 'a', '/series/one', '系列一');
    site.pages = { 'a /series/one': [101, 102, 103] };
    site.finds = { 山田花子: { a: [101] }, Hana: { b: [102, 103] } };
    site.titles = { 101: '山田花子 最新作', 102: 'Hanabi in summer', 103: 'Hana and the sea' };
    for (const value of ['山田花子', 'Hana']) {
      jfox.words.clear();
      assert.deepEqual((await search([person(value)])).ids, codes([101]), value);
      assert.ok(asked.includes('a,b,c 山田花子') && !asked.some((line) => line.includes('Hana')), asked.join('; '));
      same((await search([{ type: 'series', value: '系列一' }, not(person(value))])).ids, codes([102, 103]), 'without ' + value);
    }
  });

  test('a page with nothing on it is asked for again the next time; until then its source is searched for the names', async () => {
    const names = ['山田花子', 'Hanako Yamada'];
    page('person', 'a', '/actresses/hanako', ...names);
    page('person', 'b', '/models/17', ...names);
    page('series', 'a', '/series/one', '系列一', 'Series One');
    site.pages = { 'a /actresses/hanako': [], 'b /models/17': [102], 'a /series/one': [] };
    site.finds = { 山田花子: { a: [103, 104], b: [105] }, 'Series One': { a: [106] } };
    // Only her name in it tells that she is in a title a search found.
    site.titles = { 103: '山田花子 最新作', 105: '山田花子 旧作' };
    same((await search([person('山田花子')])).ids, codes([102, 103]));
    assert.deepEqual(asked, ['a /actresses/hanako', 'b /models/17', 'a Hanako Yamada | 山田花子']);
    same((await search([person('Hanako Yamada')])).ids, codes([102, 103]));
    assert.deepEqual(asked, []);
    assert.deepEqual((await search([{ type: 'series', value: '系列一' }])).ids, codes([106]));

    site.pages['a /actresses/hanako'] = [103, 104, 107];
    now += RETRY_MS;
    same((await search([person('Hanako Yamada')])).ids, codes([102, 103, 104, 107]));
    assert.deepEqual(asked, ['a /actresses/hanako', 'b /models/17']);
  });

  test('a page that is not there is asked for once and forgotten; the next one seen is used', async () => {
    page('person', 'a', '/actresses/moved', '山田花子', 'Hanako Yamada');
    page('person', 'b', '/models/17', '山田花子', 'Hanako Yamada');
    site.pages = { 'b /models/17': [102], 'a /actresses/hanako': [103] };
    assert.deepEqual((await search([person('山田花子')])).ids, codes([102]));
    assert.deepEqual(asked, ['a /actresses/moved', 'b /models/17', 'a Hanako Yamada | 山田花子']);
    assert.deepEqual((await search([person('Hanako Yamada')])).ids, codes([102]));
    assert.deepEqual(asked, ['b /models/17']);

    page('person', 'a', '/actresses/hanako', 'Hanako Yamada');
    same((await search([person('山田花子')])).ids, codes([102, 103]));
    assert.deepEqual(asked, ['a /actresses/hanako', 'b /models/17']);
  });

  test('a page is kept when its source could not answer, and the search fails alike for either name', async () => {
    page('person', 'a', '/actresses/hanako', '山田花子', 'Hanako Yamada');
    site.pages = { 'a /actresses/hanako': [101] };
    for (const code of ['VERIFICATION_REQUIRED', 'LOGIN_REQUIRED', 'RATE_LIMITED', 'TIMEOUT', 'NETWORK', 'HTTP', 'PARSE']) {
      site.fails = { 'a /actresses/hanako': code };
      const answers = [];
      for (const value of ['山田花子', 'Hanako Yamada']) {
        asked.length = 0;
        const { status, error } = await api.post(SEARCH, { tokens: [person(value)] });
        assert.ok(status >= 400, code);
        assert.deepEqual(asked, ['a /actresses/hanako'], code);
        answers.push([status, error.code]);
      }
      assert.deepEqual(answers[1], answers[0], code);
    }
    site.fails = {};
    assert.deepEqual((await search([person('Hanako Yamada')])).ids, codes([101]));
  });

  describe('more titles like one (R6b)', () => {
    /** The title they are like: JFX-100. */
    const title = (fields) => jfox.titles.absorb([{ ...item('a', 100), ...fields }], 2);
    const more = async (body = {}) => {
      asked.length = 0;
      const { status, text, json } = await api.post('/api/v1/jfox/titles/JFX-100/similar/more', body);
      assert.equal(status, 200, text);
      return { ...json, found: json.items.map(({ title: { id }, match }) => [id, match]) };
    };

    test('by two different people, and by genres whatever a source calls them; the reason is as the title has it', async () => {
      page('person', 'a', '/actresses/hanako', '山田花子', 'Hanako Yamada');
      page('person', 'b', '/models/18', 'Hajime Sato', '佐藤一');
      site.genres = { a: [['/genres/1', 'Chinese Subtitles'], ['/genres/2', 'Romance']] };
      site.pages = { 'a /actresses/hanako': [101, 102], 'b /models/18': [103], 'a /genres/1': [104], 'a /genres/2': [105] };
      title({ actors: ['山田花子', 'Hanako Yamada', '佐藤一', '演员甲'], tags: ['中文字幕', '恋爱'].map((label) => ({ namespace: 'genre', label })) });
      const { found, hasMore, items } = await more();
      assert.deepEqual(found, [
        ['JFX-101', { kind: 'sameCast', name: '山田花子' }],
        ['JFX-102', { kind: 'sameCast', name: '山田花子' }],
        ['JFX-103', { kind: 'sameCast', name: '佐藤一' }],
        // Subtitles say little about a film: that genre comes last.
        ['JFX-105', { kind: 'sameGenres', genre: '恋爱' }],
        ['JFX-104', { kind: 'sameGenres', genre: '中文字幕' }],
      ]);
      assert.equal(hasMore, false);
      assert.deepEqual(items.at(-1).title.editions, ['中字']);
    });

    test('a genre brings the films of every source that has it, whichever of them told its genres first', async () => {
      site.genres = { a: [['/genres/2', '恋爱']], b: [['/tags/romance', 'Romance']] };
      site.pages = { 'a /genres/2': [101, 102], 'b /tags/romance': [102, 103] };
      title({ tags: [{ namespace: 'genre', label: '恋爱' }] });
      for (const slower of ['a genres', 'b genres']) {
        jfox.categoryCache = null;
        site.holds = { [slower]: sleep(40) };
        const { found } = await more();
        assert.deepEqual([found, asked], [codes([101, 102, 103]).map((id) => [id, { kind: 'sameGenres', genre: '恋爱' }]), ['a /genres/2', 'b /tags/romance']], slower);
      }
    });

    test('what one answer has no room for comes first in the next, without asking again', async () => {
      page('person', 'a', '/actresses/hanako', '山田花子');
      page('person', 'b', '/models/18', '佐藤一');
      site.pages = { 'a /actresses/hanako': [101, 102, 103, 104, 105], 'b /models/18': [105, 106] };
      title({ actors: ['山田花子', '佐藤一'] });
      const by = (name, ...films) => codes(films).map((id) => [id, { kind: 'sameCast', name }]);
      const first = await more({ limit: 2 });
      assert.deepEqual([first.found, first.hasMore, asked], [by('山田花子', 101, 102), true, ['a /actresses/hanako saved']]);
      // 104 is on the page of the title already.
      const second = await more({ limit: 1, cursor: first.nextCursor, exclude: codes([104]) });
      assert.deepEqual([second.found, second.hasMore, asked], [by('山田花子', 103), true, []]);
      const last = await more({ limit: 2, cursor: second.nextCursor });
      assert.deepEqual([last.found, last.hasMore, asked], [[...by('山田花子', 105), ...by('佐藤一', 106)], false, ['b /models/18 saved']]);
    });

    test('a person without a page is searched for under every name', async () => {
      noPage();
      site.finds = { 佐藤一: { a: [101] }, 'Hajime Sato': { b: [102] } };
      title({ actors: ['Hajime Sato'] });
      const { found } = await more();
      assert.deepEqual(found, codes([101, 102]).map((id) => [id, { kind: 'sameCast', name: 'Hajime Sato' }]));
      assert.deepEqual(asked, ['a,b,c Hajime Sato | 佐藤一']);
    });

    test('two pages of one source go on by a cursor each, and begin again where upstream has lost it', async () => {
      twoPages();
      site.pages = { 'a /actresses/hana': films(201, 230), 'a /actresses/hanako': films(101, 150), 'b /models/17': [301] };
      title({ actors: ['山田はな'] });
      const first = await more({ limit: 48 });
      assert.deepEqual(asked, ['a /actresses/hana saved', 'a /actresses/hanako saved', 'b /models/17 saved']);
      assert.deepEqual([first.found.length, first.hasMore], [48, true]);
      site.cursors.clear();
      const second = await more({ limit: 48, cursor: first.nextCursor });
      assert.deepEqual(asked.slice(0, 4), ['a /actresses/hana saved more', 'a /actresses/hanako saved more', 'a /actresses/hana saved', 'a /actresses/hanako saved']);
      const ids = [...first.found, ...second.found].map(([id]) => id);
      assert.equal(new Set(ids).size, ids.length, 'none twice');
    });
  });
});

describe('with the sources of the mock', () => {
  let t, api;
  before(async () => {
    t = await startTestBackend({ mock });
    api = jfoxClient(t.origin, t.gate);
    await installFromMock(api, mock, ['jfoxmock', 'jfoxmock-meta']);
  });
  after(() => t?.stop());

  test('upstream searches for all the names of a person at once, and the other name asks nothing', async () => {
    t.backend.jfox.entities.recordTaxonomyBatch(['架空 みどり', 'Midori Kaku'].map((label) => ({ kind: 'person', label, source: 'jfoxmock', category: '/actresses/midori' })));
    const search = async (value) => {
      const calls = t.backend.hooks.innerCalls();
      const { titles, total } = (await api.post(SEARCH, { tokens: [person(value)] })).json;
      return { ids: titles.map(({ id }) => id), total, calls: t.backend.hooks.innerCalls() - calls };
    };
    const expected = { ids: ['TEST-202', 'MOCK-110', 'MOCK-108', 'MOCK-107'], total: 4 };
    assert.deepEqual(await search('Midori Kaku'), { ...expected, calls: 2 }, 'one call for the videos, one for the metadata');
    assert.deepEqual(await search('架空 みどり'), { ...expected, calls: 0 });
  });
});

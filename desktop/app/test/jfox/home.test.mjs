// The lists of Home by genre and by feed (R4): every film of every source exactly once, in
// one order, and without waiting for a source that is slow or does not answer at all.
import assert from 'node:assert/strict';
import { after, afterEach, before, beforeEach, describe, test } from 'node:test';
import { startMockSource } from '../../../tools/mock-source/src/index.mjs';
import { WORD_TTL_MS } from '../../dist/jfox/service.js';
import { sleep } from './client.mjs';
import { codes, films, same, startSite } from './site.mjs';

let mock;
before(async () => {
  mock = await startMockSource();
});
after(() => mock?.close());

describe('Home by genre and by feed', () => {
  let started, api, jfox, now, site, asked, item;

  beforeEach(async () => {
    now = Date.UTC(2026, 0, 15);
    started = await startSite({ mock, now: () => now });
    ({ api, jfox, site, asked, item } = started);
    site.genres = { a: [['/genres/1', '剧情']], b: [['/tags/drama', 'Drama']] };
  });
  afterEach(() => started?.stop());

  /** From here on a source answers this only when the returned function is called (or after five seconds, so that whoever waits for it fails). */
  const hold = (at) => {
    let release;
    site.holds[at] = new Promise((resolve) => {
      release = resolve;
      setTimeout(resolve, 5_000).unref();
    });
    return release;
  };
  const read = async (query, headers) => {
    const { status, text, json } = await api.get('/api/v1/jfox/home?' + new URLSearchParams({ kind: 'live-action', ...query }), headers);
    assert.equal(status, 200, text);
    return { ids: json.latest.map(({ id }) => id), next: json.nextCursor };
  };
  const more = ({ next }) => read({ cursor: next });
  /** The page, or undefined when it takes longer than a slow source is given. */
  const soon = (page) => Promise.race([page, sleep(2_000)]);
  /** What a and b were asked for; c has nothing to give. */
  const requests = () => asked.filter((line) => !line.startsWith('c'));
  /** The rest of a list, page by page. */
  const toTheEnd = async (page) => {
    const ids = [...page.ids];
    for (let last = page; last.next; ids.push(...last.ids)) last = await more(last);
    return ids;
  };

  for (const [what, query, at] of [['a genre', { category: '剧情' }, ['a /genres/1', 'b /tags/drama']], ['a feed', { feed: 'new' }, ['a new', 'b new']]]) {
    describe(what, () => {
      test('every film of both sources once, whichever answers first; each page is asked for once', async () => {
        site.pages = { [at[0]]: films(101, 200), [at[1]]: films(181, 290) };
        const expected = [...codes(films(101, 148)), ...codes(films(181, 228)), ...codes(films(149, 180)), ...codes(films(229, 290))];
        for (const slower of at) {
          site.holds = { [slower]: sleep(40) };
          asked.length = 0;
          const first = await read(query);
          assert.deepEqual(first.ids, codes(films(101, 148)));
          assert.deepEqual(await toTheEnd(first), expected, slower + ' second');
          same(requests(), at.flatMap((page) => [page, page + ' more', page + ' more']));
        }
      });

      test('what the first pages have beyond 48 films follows, also when no source has another page', async () => {
        site.pages = { [at[0]]: films(101, 140), [at[1]]: films(131, 170) };
        asked.length = 0;
        const first = await read(query);
        assert.deepEqual(first.ids, codes(films(101, 148)));
        const second = await more(first);
        assert.deepEqual([second.ids, second.next, requests()], [codes(films(149, 170)), undefined, at]);
      });

      test('a slow source is not waited for: its films are on the next page, and it is asked once', async () => {
        site.pages = { [at[0]]: films(101, 130), [at[1]]: films(121, 150) };
        const release = hold(at[1]);
        asked.length = 0;
        const first = await soon(read(query));
        assert.deepEqual(first?.ids, codes(films(101, 130)));
        release();
        const second = await more(first);
        assert.deepEqual([second.ids, second.next, requests()], [codes(films(131, 150)), undefined, at]);
      });

      test('a source that fails after all is left out, and the list goes on to its end', async () => {
        site.pages = { [at[0]]: films(101, 200) };
        site.fails = { [at[1]]: 'TIMEOUT' };
        const release = hold(at[1]);
        const first = await read(query);
        release();
        await sleep(50);
        assert.equal(jfox.health.get('b').health, 'error');
        assert.deepEqual(await toTheEnd(first), codes(films(101, 200)));
      });

      test('while no source has answered, the answer waits', async () => {
        site.pages = { [at[0]]: [], [at[1]]: [101] };
        const release = hold(at[1]);
        const page = read(query);
        assert.equal(await soon(page), undefined);
        release();
        assert.deepEqual((await page).ids, codes([101]));
      });
    });
  }

  test('a list that is being read goes on after a change of language, and without the films of a source that is removed', async () => {
    site.pages = { 'a new': films(101, 160), 'b new': films(201, 230) };
    const first = await read({ feed: 'new' });
    assert.deepEqual(first.ids, codes(films(101, 148)));

    const sources = jfox.sources();
    const a = sources.get('a');
    sources.set('a', { ...a, manifest: { ...a.manifest, settings: [{ key: 'language' }] } });
    const written = ['cn'];
    jfox.core.host.getSettings = async () => ({ version: 1, settings: { language: written.at(-1) } });
    jfox.core.host.updateSettings = async (_source, { language }) => written.push(language);
    const second = await read({ cursor: first.next }, { 'x-jfox-locale': 'en' });
    assert.deepEqual([written, second.ids], [['cn', 'en'], codes(films(201, 224))]);

    sources.delete('b');
    jfox.invalidate('b');
    jfox.titles.removeSource('b');
    const third = await more(second);
    assert.deepEqual([third.ids, third.next], [codes(films(149, 160)), undefined]);
  });

  test('a genre in the list of genres does not wait for a newer list', async () => {
    site.pages = { 'a /genres/1': [101], 'b /tags/drama': [102] };
    assert.deepEqual((await read({ category: 'Drama' })).ids, codes([101, 102]));
    hold('a genres');
    hold('b genres');
    now += WORD_TTL_MS;
    assert.deepEqual((await soon(read({ category: 'Drama' })))?.ids, codes([101, 102]), 'the list is old');
    jfox.health.failed('b', { kind: 'problem', problem: 'timeout' });
    assert.deepEqual((await soon(read({ category: 'Drama' })))?.ids, codes([101, 102]), 'a source did not answer meanwhile');
  });

  test('a genre no source has a page of: every title known to be of it', async () => {
    jfox.titles.absorb(films(101, 170).map((n) => ({ ...item('a', n), tags: [{ namespace: 'genre', label: '纪录片' }] })), 2);
    const first = await read({ category: 'Documentary' });
    assert.equal(first.ids.length, 48);
    assert.deepEqual(await toTheEnd(first), codes(films(101, 170)));
  });

  test('a shelf has every film of its first pages too', async () => {
    site.pages = { 'a new': films(101, 140), 'b new': films(201, 240) };
    const { shelves } = (await api.get('/api/v1/jfox/home/shelves?kind=live-action')).json;
    const shelf = shelves.find(({ id }) => id === 'feed:new');
    same(await toTheEnd({ ids: shelf.titles.map(({ id }) => id), next: shelf.nextCursor }), codes([...films(101, 140), ...films(201, 240)]));
  });
});

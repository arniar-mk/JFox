import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import type { Api } from '../../data/api';
import { ApiProvider } from '../../data/ApiContext';
import { fixtureSummary } from '../../data/fixtures/catalog';
import type { FilterToken, TitleQuery } from '../../data/types';
import type { FindSort } from './request';
import { useTitleSearch, type TitleSearch } from './useTitleSearch';

/* There is no page here. A component that draws nothing runs all the same once React finds the little it looks at. */
const quiet = { addEventListener() {}, removeEventListener() {} };
const page = { ...quiet, nodeType: 9, activeElement: null };
beforeAll(() => {
  vi.stubGlobal('window', { ...quiet, document: page, HTMLIFrameElement: class {} });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
});
afterAll(() => void vi.unstubAllGlobals());

const numbers = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => `T-${from + i}`);

/** What the sources have, best first; it changes under the list. */
let catalogue: readonly string[];
let on: readonly string[];
let queries: TitleQuery[];
const api = {
  getSources: async () => on.map((id) => ({ id, enabled: true })),
  searchTitles: async (query: TitleQuery) => {
    queries.push(query);
    const ids = [...new Set([...(query.shown ?? []), ...catalogue])];
    return {
      titles: ids.slice(0, query.limit).map((id) => ({ ...fixtureSummary('JFX-204'), id })),
      total: ids.length,
    };
  },
} as unknown as Api;
beforeEach(() => {
  catalogue = numbers(101, 400);
  on = ['a', 'b'];
  queries = [];
});

/** The search of a screen that is opened on it; opened a second time, it is the same place in the history. */
async function open(name: string, sort: FindSort = 'newest') {
  const tokens: readonly FilterToken[] = [{ type: 'person', value: name }];
  let search!: TitleSearch;
  const Screen = ({ asked, sort }: { asked: { tokens: readonly FilterToken[] }; sort: FindSort }) => {
    search = useTitleSearch(asked, 'live-action', sort);
    return null;
  };
  const root = createRoot({
    ...quiet,
    nodeType: 1,
    nodeName: 'DIV',
    tagName: 'DIV',
    ownerDocument: page,
  } as unknown as Element);
  const show = (asked: { tokens: readonly FilterToken[] }, sort: FindSort) =>
    act(async () =>
      root.render(createElement(ApiProvider, { api, mode: 'mock', children: createElement(Screen, { asked, sort }) })),
    );
  await show({ tokens }, sort);
  return {
    ids: () => search.titles.data?.titles.map(({ id }) => id),
    more: () => act(async () => search.loadMore()),
    sort: (sort: FindSort) => show({ tokens }, sort),
    /** More is known of a name in it. */
    learn: () => show({ tokens }, sort),
    leave: () => act(async () => root.unmount()),
  };
}

it('puts what 显示更多 brings after what is there, whatever the sources have first by now', async () => {
  const list = await open('grows');
  expect([list.ids(), queries[0]?.shown]).toEqual([numbers(101, 148), undefined]);

  catalogue = [...numbers(1, 12), ...catalogue];
  await list.more();
  expect(queries.at(-1)).toMatchObject({ limit: 96, shown: numbers(101, 148) });
  expect(list.ids()).toEqual([...numbers(101, 148), ...numbers(1, 12), ...numbers(149, 184)]);

  catalogue = [...numbers(21, 30), ...catalogue];
  const before = list.ids()!;
  await list.more();
  expect(list.ids()).toEqual([...before, ...numbers(21, 30), ...numbers(185, 222)]);

  // Asked again for the same: nothing moves.
  await list.learn();
  expect(queries.at(-1)?.limit).toBe(144);
  expect(list.ids()).toEqual([...before, ...numbers(21, 30), ...numbers(185, 222)]);
});

it('finds the list as it was left, and goes on from there', async () => {
  const list = await open('left');
  await list.more();
  const before = list.ids()!;
  await list.leave();
  catalogue = [...numbers(1, 12), ...catalogue];
  const again = await open('left');
  expect(queries.at(-1)).toMatchObject({ limit: 96, shown: before });
  expect(again.ids()).toEqual(before);
});

it('starts over with other sources, and has a list for each order', async () => {
  const list = await open('others');
  catalogue = [...numbers(1, 12), ...catalogue];
  await list.sort('longest');
  expect([list.ids(), queries.at(-1)?.shown]).toEqual([catalogue.slice(0, 48), undefined]);
  await list.sort('newest');
  expect(list.ids()).toEqual(numbers(101, 148));

  on = ['a', 'b', 'c'];
  await list.more();
  expect([list.ids(), queries.at(-1)?.shown]).toEqual([catalogue.slice(0, 96), undefined]);
});

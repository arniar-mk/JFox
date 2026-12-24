import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import type { Api } from '../../data/api';
import { ApiProvider } from '../../data/ApiContext';
import { fixtureSummary } from '../../data/fixtures/catalog';
import type { Recommendation, TitleDetail } from '../../data/types';
import { useSimilar } from './useSimilar';

/* There is no page here. A component that draws nothing runs all the same once React finds the little it looks at. */
const quiet = { addEventListener() {}, removeEventListener() {} };
const page = { ...quiet, nodeType: 9, activeElement: null };
beforeAll(() => {
  vi.stubGlobal('window', { ...quiet, document: page, HTMLIFrameElement: class {} });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
});
afterAll(() => void vi.unstubAllGlobals());

const ids = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => `T-${from + i}`);
const like = (id: string): Recommendation => ({
  title: { ...fixtureSummary('JFX-204'), id },
  reason: { kind: 'sameCast', name: '演员甲' },
});

/** The film's page, read with these similar titles; read again, it may come with others. */
async function open(id: string, first: readonly string[], sources: string | null = 'a b') {
  let next = 201;
  let fails = false;
  const asked: Array<readonly string[]> = [];
  const api = {
    getMoreSimilar: async ({ exclude, limit }: { exclude: readonly string[]; limit: number }) => {
      asked.push(exclude);
      if (fails) throw new Error('no answer');
      const items = ids(next, next + limit - 1).map(like);
      next += limit;
      return { items, hasMore: next < 225, nextCursor: 'more' };
    },
  } as unknown as Api;
  let list!: ReturnType<typeof useSimilar>;
  const Film = (props: { similar: readonly string[]; hidden: readonly string[]; sources: string | null }) => {
    const title = { id, kind: 'live-action', similar: props.similar.map(like), hasMoreSimilar: true };
    list = useSimilar(title as unknown as TitleDetail, props.hidden, props.sources);
    return null;
  };
  const root = createRoot({
    ...quiet,
    nodeType: 1,
    nodeName: 'DIV',
    tagName: 'DIV',
    ownerDocument: page,
  } as unknown as Element);
  const read = (similar: readonly string[], hidden: readonly string[] = [], on = sources) =>
    act(async () =>
      root.render(
        createElement(ApiProvider, {
          api,
          mode: 'mock',
          children: createElement(Film, { similar, hidden, sources: on }),
        }),
      ),
    );
  await read(first);
  return {
    read,
    asked,
    ids: () => list.similar.map(({ title }) => title.id),
    failed: () => list.more?.failed,
    press: (works = true) => {
      fails = !works;
      return act(async () => list.more?.onMore());
    },
    ends: () => list.more === null,
  };
}

it('comes with others while it was not pressed, and grows at its end from then on', async () => {
  const film = await open('grows', ids(101, 112));
  await film.read(ids(111, 122));
  expect(film.ids()).toEqual(ids(111, 122));

  await film.press();
  expect(film.asked).toEqual([ids(111, 122)]);
  // By now more is known, and the film comes with others again.
  await film.read(ids(208, 219));
  expect(film.ids()).toEqual([...ids(111, 122), ...ids(201, 212)]);
  await film.press();
  expect([film.ids(), film.ends()]).toEqual([[...ids(111, 122), ...ids(201, 224)], true]);
});

it('stays as it is when nothing could be read, and is there again for Back', async () => {
  const film = await open('fails', ids(101, 112));
  await film.press(false);
  await film.read(ids(111, 122));
  expect([film.ids(), film.failed()]).toEqual([ids(101, 112), true]);
  await film.press();
  expect(film.failed()).toBe(false);

  const again = await open('fails', ids(121, 132));
  expect(again.ids()).toEqual([...ids(101, 112), ...ids(201, 212)]);
  // A title the user hides leaves it; shown again, it is where it was.
  await again.read(ids(121, 132), ['T-105']);
  expect(again.ids()).toEqual([...ids(101, 104), ...ids(106, 112), ...ids(201, 212)]);
  await again.read(ids(121, 132));
  expect(again.ids()).toEqual([...ids(101, 112), ...ids(201, 212)]);
});

it('starts over with other sources', async () => {
  const film = await open('others', ids(101, 112));
  await film.press();
  await film.read(ids(111, 122), [], null);
  expect(film.ids()).toHaveLength(24);
  await film.read(ids(111, 122), [], 'a');
  expect(film.ids()).toEqual(ids(111, 122));
});

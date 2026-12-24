import { describe, expect, it } from 'vitest';
import { fixtureSummary } from '../../data/fixtures/catalog';
import type { HomeFeed, HomeShelfSection, HomeShelves, TitleSummary } from '../../data/types';
import { firstPage, homeLayout } from './layout';

const title = (id: string) => fixtureSummary(id);
const latest = ['JFX-251', 'JFX-240', 'JFX-231', 'JFX-209', 'JFX-204', 'JFX-188'].map(title);
const feed: HomeFeed = { recommendations: [], fromFollows: [], chart: [], latest };
const empty: HomeShelves = { todayHot: [], shelves: [], studios: [] };
const category = (key: string, titles: readonly TitleSummary[]): HomeShelfSection => ({
  key,
  id: key,
  kind: 'category',
  title: key,
  titles,
});

describe('home layout', () => {
  it('retains the same five ranked titles with or without a resume or spotlight in the chart', () => {
    const shelves = { ...empty, todayHot: latest };
    for (const resume of [null, title('JFX-204'), title('JFX-117')]) {
      const layout = homeLayout(feed, shelves, resume, {});
      expect(layout.spotlight).toEqual(resume ?? latest[0]);
      expect(layout.topFive).toEqual(latest.slice(0, 5));
    }
  });

  it('never assigns a daily rank to an unranked discovery result', () => {
    const layout = homeLayout(feed, empty, null, {});
    expect(layout.topFive).toEqual([]);
    expect(layout.spotlight).toEqual(latest[0]);
  });

  it('uses the first recommendation unless resuming, and avoids repeating personal picks in other shelves', () => {
    const personal: HomeFeed = {
      ...feed,
      recommendations: ['JFX-209', 'JFX-188'].map((id) => ({
        title: title(id),
        reason: { kind: 'sameCast', name: '演员戊' },
      })),
      fromFollows: [{ title: title('JFX-188'), follow: { kind: 'person', name: '演员戊' } }],
    };
    const layout = homeLayout(personal, empty, null, {});
    expect(layout.spotlight?.id).toBe('JFX-209');
    expect(layout.recommendations.map((r) => r.title.id)).toEqual(['JFX-188']);
    expect(layout.fromFollows).toEqual([]);
    expect(layout.seen).toEqual(new Set(['JFX-209', 'JFX-188']));
    expect(homeLayout(personal, empty, title('JFX-117'), {}).recommendations).toEqual(personal.recommendations);
  });

  it('repeats nothing that is listed to go on with', () => {
    const personal: HomeFeed = {
      ...feed,
      recommendations: ['JFX-209', 'JFX-188', 'JFX-117'].map((id) => ({
        title: title(id),
        reason: { kind: 'sameCast', name: '演员戊' },
      })),
      fromFollows: [{ title: title('JFX-240'), follow: { kind: 'person', name: '演员戊' } }],
    };
    const shelf = category('full', latest);
    const layout = homeLayout(
      personal,
      { ...empty, todayHot: latest, shelves: [shelf] },
      title('JFX-204'),
      {},
      [],
      ['JFX-188', 'JFX-240'],
    );
    expect(layout.recommendations.map((r) => r.title.id)).toEqual(['JFX-209', 'JFX-117']);
    expect(layout.fromFollows).toEqual([]);
    // The ranking is a ranking: it keeps its five.
    expect(layout.topFive).toEqual(latest.slice(0, 5));
    expect(layout.seen.has('JFX-188')).toBe(true);
  });

  it('keeps short categories as shortcuts, listing each of their unique titles once', () => {
    const a = category('a', [title('JFX-251'), title('JFX-240')]);
    const b = category('b', [title('JFX-240'), title('JFX-231')]);
    const layout = homeLayout(feed, { ...empty, shelves: [a, b] }, null, {});
    expect(layout.curated).toEqual([]);
    expect(layout.categories).toEqual([a, b]);
    expect(layout.discovery.map((t) => t.id)).toEqual(['JFX-240', 'JFX-231']);
  });

  it('keeps full shelves and a next page reachable even when every first-page item was already shown', () => {
    const full = category('full', latest);
    const paged = { ...category('paged', latest), nextCursor: 'next' };
    const shelves = { ...empty, shelves: [full, paged] };
    const layout = homeLayout(feed, shelves, null, {});
    expect(layout.curated.map((s) => s.items.length)).toEqual([5, 0]);
    expect(layout.curated[1]?.page.cursor).toBe('next');
    const next = homeLayout(feed, shelves, null, {
      paged: { ...firstPage(paged), cursor: undefined, titles: [title('JFX-117')] },
    });
    expect(next.curated[1]?.items.map((t) => t.id)).toEqual(['JFX-117']);
  });

  it('leaves a shelf as it is once more of it was loaded, whatever comes first when the shelves are read again', () => {
    const [a, b, c, d, e, f] = latest as [TitleSummary, ...TitleSummary[]];
    const above = category('above', [a!]);
    const shelf = { ...category('paged', [b!, c!, d!, e!]), nextCursor: 'first' };
    const titles = [b!, c!, d!, e!, title('JFX-117')];
    const paging = { paged: { ...firstPage(shelf), cursor: 'second', titles } };
    // New at the front of both: one the shelf shows further down, and one that is nowhere yet.
    const again = {
      ...empty,
      todayHot: [d!],
      shelves: [
        { ...above, titles: [title('JFX-117'), a!, b!] },
        { ...shelf, titles: [f!, b!, c!], nextCursor: 'another' },
      ],
    };
    const layout = homeLayout({ ...feed, latest: [] }, again, null, paging);
    expect(layout.curated.map(({ items }) => items.map((t) => t.id))).toEqual([titles.map((t) => t.id)]);
    expect(layout.curated[0]?.page.cursor).toBe('second');
    // The others have what it does not show.
    expect(layout.discovery).toEqual([a]);
    // What the user hides leaves it all the same.
    const [hidden] = homeLayout({ ...feed, latest: [] }, again, null, paging, [c!.id]).curated;
    expect(hidden?.items).toEqual([b, d, e, title('JFX-117')]);
  });
});

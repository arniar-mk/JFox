import { describe, expect, it } from 'vitest';
import { FeaturesPools, VocabularyCache } from './cache';
import type { ContentKind } from '../types';
import type { TitleFeaturesWire, VocabularyResponse } from './wire';

const KIND = 'live-action';
const title = (id: string, series: string | null = null): TitleFeaturesWire => ({
  id,
  cast: [],
  series,
  studio: null,
  director: null,
  genres: [],
  releaseDate: null,
  hasSubtitles: false,
});
const ids = (pools: FeaturesPools) =>
  pools
    .titles(KIND)
    .map((t) => t.id)
    .sort();

describe('features pool (R2)', () => {
  it('starts empty, takes the whole pool, then merges changes and ignores unchanged answers', () => {
    const pools = new FeaturesPools();
    expect(pools.since(KIND)).toBeNull();
    expect(pools.titles(KIND)).toEqual([]);
    pools.apply(KIND, { revision: 4, kind: KIND, mode: 'full', titles: [title('A'), title('B'), title('C')] });
    expect([pools.since(KIND), ids(pools)]).toEqual([4, ['A', 'B', 'C']]);
    pools.apply(KIND, {
      revision: 6,
      kind: KIND,
      mode: 'changes',
      upserted: [title('B', '夜话'), title('D')],
      removed: ['A', 'never-held'],
    });
    expect([pools.since(KIND), ids(pools)]).toEqual([6, ['B', 'C', 'D']]);
    expect(pools.titles(KIND).find((t) => t.id === 'B')?.series).toBe('夜话');
    expect(pools.has(KIND, 'B')).toBe(true);
    expect(pools.has(KIND, 'A')).toBe(false);
    pools.apply(KIND, { revision: 6, kind: KIND, mode: 'unchanged' });
    expect([pools.since(KIND), ids(pools)]).toEqual([6, ['B', 'C', 'D']]);
    // A full answer replaces everything held.
    pools.apply(KIND, { revision: 9, kind: KIND, mode: 'full', titles: [title('Z')] });
    expect([pools.since(KIND), ids(pools)]).toEqual([9, ['Z']]);
    expect(pools.since('animation')).toBeNull();
  });

  it('never puts an older answer back over a newer one', () => {
    const pools = new FeaturesPools();
    pools.apply(KIND, { revision: 7, kind: KIND, mode: 'full', titles: [title('A'), title('B')] });
    pools.apply(KIND, { revision: 5, kind: KIND, mode: 'changes', upserted: [title('OLD')], removed: ['A'] });
    pools.apply(KIND, { revision: 6, kind: KIND, mode: 'full', titles: [] });
    expect([pools.since(KIND), ids(pools)]).toEqual([7, ['A', 'B']]);
  });

  it('keeps one recommender per kind: built once per revision, the old one dropped with its revision', () => {
    const pools = new FeaturesPools();
    expect(pools.heldRecommenders()).toBe(0);
    const built = [];
    for (let revision = 1; revision <= 3; revision++) {
      pools.apply(KIND, {
        revision,
        kind: KIND,
        mode: revision === 1 ? 'full' : 'changes',
        ...(revision === 1
          ? { titles: [title('A', 'S'), title('B', 'S')] }
          : { upserted: [title(`N${revision}`, 'S')], removed: [] }),
      } as Parameters<FeaturesPools['apply']>[1]);
      const recommender = pools.recommender(KIND);
      expect(pools.recommender(KIND)).toBe(recommender);
      built.push(recommender);
    }
    expect(new Set(built).size).toBe(3);
    expect(pools.heldRecommenders()).toBe(1);
    // The recommender sees the pool of its revision.
    expect(
      built[2]!
        .similarTo('A', { limit: 10 })
        .map((s) => s.id)
        .sort(),
    ).toEqual(['B', 'N2', 'N3']);
    pools.apply('animation', { revision: 1, kind: 'animation', mode: 'full', titles: [title('X')] });
    pools.recommender('animation');
    expect(pools.heldRecommenders()).toBe(2);
  });

  it('answers a kind it holds nothing of with a recommender over nothing, and keeps none', () => {
    const pools = new FeaturesPools();
    expect(pools.recommender(KIND).similarTo('A')).toEqual([]);
    expect(pools.heldRecommenders()).toBe(0);
    expect(pools.since(KIND)).toBeNull();
  });
});

describe('vocabulary (R3)', () => {
  const names = (revision: number, people: string[], kinds: readonly ContentKind[] = [KIND]): VocabularyResponse => ({
    revision,
    unchanged: false,
    people,
    series: ['夜话'],
    directors: [],
    studios: [],
    genres: [],
    codeLabels: ['JFX'],
    kinds,
  });

  it('keeps the names by revision, ignores unchanged and older answers, and merges kinds', () => {
    const cache = new VocabularyCache();
    expect(cache.since(KIND)).toBeNull();
    cache.apply(KIND, names(3, ['甲']));
    const first = cache.merged([KIND]);
    expect(first.vocabulary).toMatchObject({ people: ['甲'], series: ['夜话'], codeLabels: ['JFX'], kinds: [KIND] });
    cache.apply(KIND, { revision: 3, unchanged: true });
    cache.apply(KIND, names(2, ['旧']));
    expect(cache.merged([KIND])).toEqual(first);
    cache.apply(KIND, names(5, ['甲', '乙']));
    const next = cache.merged([KIND]);
    expect(next.key).not.toBe(first.key);
    expect(next.vocabulary.people).toEqual(['甲', '乙']);
    cache.apply('animation', names(1, ['乙', '丙'], ['animation']));
    expect(cache.merged([KIND, 'animation']).vocabulary).toMatchObject({
      people: ['甲', '乙', '丙'],
      series: ['夜话'],
      kinds: [KIND, 'animation'],
    });
  });
});

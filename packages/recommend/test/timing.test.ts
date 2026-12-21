import { describe, expect, it } from 'vitest';
import { createRecommender, type Recommender, type Signals, type TitleFeatures } from '../src/index';
import { createRng, makeCatalogue, measure, once, report, shape, type Catalogue } from './helpers';

/*
 * The budget is 50 ms for one ranking of 5,000 titles. Each figure held to it
 * is the best of several runs, so that a busy machine does not fail the test;
 * the real numbers are far below the budget (README, "Measured"). The first
 * calls of a fresh worker are measured too, once each, and only reported.
 */

const BUDGET_MS = 50;

/** A user with `count` title signals, in the proportions of someone who has used the app for a while. */
function userWith(catalogue: Catalogue, count: number, seed: number): Required<Signals> {
  const rng = createRng(seed);
  const ids = rng.sample(catalogue.titles, count).map((title) => title.id);
  const cut = (from: number, to: number) => ids.slice(Math.round(count * from), Math.round(count * to));
  return {
    favourites: cut(0, 0.15),
    finished: cut(0.15, 0.8),
    abandoned: cut(0.8, 0.88),
    hidden: cut(0.88, 0.95),
    inProgress: cut(0.95, 1),
    follows: [
      ...rng.sample(catalogue.people, 8).map((name) => ({ kind: 'person' as const, name })),
      ...rng.sample(catalogue.seriesNames, 4).map((name) => ({ kind: 'series' as const, name })),
    ],
  };
}

const catalogue = makeCatalogue(5000, 5000);
const options = { popularity: catalogue.popularity };
const typical = userWith(catalogue, 100, 1);
const heavy = userWith(catalogue, 1500, 2);

/*
 * What the interface pays the first time it opens Home: the first calls in
 * this worker, before anything has warmed the code up. This runs as the file
 * is loaded, ahead of every other call.
 */
const first = (() => {
  let fresh: Recommender | null = null;
  const build = once(() => {
    fresh = createRecommender(catalogue.titles);
  });
  const rank = once(() => void fresh!.recommend(heavy, options));
  return { build, rank };
})();

describe('timing on 5,000 titles', () => {
  const recommender = createRecommender(catalogue.titles);
  const rows: Array<Record<string, string | number>> = [
    { what: 'first call: createRecommender', 'best ms': first.build, 'median ms': first.build },
    { what: 'first call: recommend, 1,500 signals, 20 results', 'best ms': first.rank, 'median ms': first.rank },
  ];
  const timed = (what: string, run: () => void, runs?: number) => {
    const { best, median } = measure(run, runs);
    rows.push({ what, 'best ms': best, 'median ms': median });
    return best;
  };

  it('has the catalogue it claims to', () => {
    expect(recommender.size).toBe(5000);
    const { perTitle, names } = shape(catalogue.titles);
    expect(perTitle.toFixed(1)).toBe('6.7');
    expect(names).toBe(1061);
    expect(typical.finished.length + typical.favourites.length).toBe(80);
    expect(typical.follows).toHaveLength(12);
    expect(heavy.finished.length).toBe(975);
    const { favourites, finished, abandoned, hidden, inProgress } = heavy;
    expect([favourites, finished, abandoned, hidden, inProgress].flat()).toHaveLength(1500);
    expect(recommender.recommend(typical, options).items).toHaveLength(20);
    expect(first.build).toBeGreaterThan(0);
  });

  it('ranks for a new user, a typical user and a heavy user within the budget', () => {
    expect(timed('recommend, new user (popularity only)', () => void recommender.recommend({}, options))).toBeLessThan(
      BUDGET_MS,
    );
    expect(
      timed('recommend, 100 signals, 20 results', () => void recommender.recommend(typical, options)),
    ).toBeLessThan(BUDGET_MS);
    expect(
      timed('recommend, 1,500 signals, 20 results', () => void recommender.recommend(heavy, options)),
    ).toBeLessThan(BUDGET_MS);
    expect(
      timed(
        'recommend, 1,500 signals, 200 results',
        () => void recommender.recommend(heavy, { ...options, limit: 200 }),
      ),
    ).toBeLessThan(BUDGET_MS);
  });

  it('ranks within the budget even when the catalogue has to be prepared first', () => {
    const cold = () => void createRecommender(catalogue.titles).recommend(typical, options);
    expect(timed('createRecommender + recommend, from nothing', cold, 9)).toBeLessThan(BUDGET_MS);
    expect(timed('createRecommender alone', () => void createRecommender(catalogue.titles), 9)).toBeLessThan(BUDGET_MS);
  });

  it('finds similar titles and explains a score within the budget', () => {
    const id = catalogue.titles.find((title) => title.series != null)!.id;
    expect(timed('similarTo, 12 results', () => void recommender.similarTo(id))).toBeLessThan(BUDGET_MS);
    expect(timed('explain, 1,500 signals', () => void recommender.explain(heavy, id))).toBeLessThan(BUDGET_MS);
    report('Timing, 5,000 titles', rows);
  });
});

/**
 * A catalogue heavier than a real one is likely to be: about twelve features
 * a title and some 7,500 different names.
 */
function denseCatalogue(size: number, seed: number): TitleFeatures[] {
  const rng = createRng(seed);
  return Array.from({ length: size }, (_, n) => ({
    id: `JFX-${String(n).padStart(4, '0')}`,
    series: rng.chance(0.6) ? `系列${rng.int(size / 5)}` : null,
    cast: Array.from({ length: 2 + rng.int(5) }, () => `演员${rng.int(size)}`),
    director: `导演${rng.int(size / 4)}`,
    studio: `片商${rng.int(150)}`,
    genres: Array.from({ length: 3 + rng.int(6) }, () => `题材${rng.int(300)}`),
  }));
}

describe('timing on 5,000 titles with nearly twice the metadata', () => {
  const titles = denseCatalogue(5000, 77);
  const recommender = createRecommender(titles);
  const rng = createRng(78);
  const ids = rng.sample(titles, 1500).map((title) => title.id);
  const signals: Signals = {
    favourites: ids.slice(0, 200),
    finished: ids.slice(200, 1200),
    abandoned: ids.slice(1200, 1350),
    hidden: ids.slice(1350, 1500),
    follows: rng.sample(titles, 12).map((title) => ({ kind: 'person' as const, name: title.cast![0]! })),
  };
  const popularity = rng.sample(titles, 1000).map((title) => title.id);

  it('is heavier than the other catalogue', () => {
    const { perTitle, names } = shape(titles);
    expect(perTitle.toFixed(1)).toBe('12.1');
    expect(names).toBe(7535);
    const { favourites, finished, abandoned, hidden, follows } = signals;
    expect([favourites, finished, abandoned, hidden, follows].map((list) => list!.length)).toEqual([
      200, 1000, 150, 150, 12,
    ]);
  });

  it('prepares, ranks, finds similar titles and explains within the budget', () => {
    const rows: Array<Record<string, string | number>> = [];
    const timed = (what: string, run: () => void, runs?: number) => {
      const { best, median } = measure(run, runs);
      rows.push({ what, 'best ms': best, 'median ms': median });
      return best;
    };
    expect(recommender.recommend(signals, { popularity }).items).toHaveLength(20);
    expect(timed('createRecommender alone', () => void createRecommender(titles), 9)).toBeLessThan(BUDGET_MS);
    expect(
      timed('recommend, 1,500 signals, 20 results', () => void recommender.recommend(signals, { popularity })),
    ).toBeLessThan(BUDGET_MS);
    expect(
      timed(
        'createRecommender + recommend, from nothing',
        () => void createRecommender(titles).recommend(signals, { popularity }),
        9,
      ),
    ).toBeLessThan(BUDGET_MS);
    expect(timed('similarTo, 12 results', () => void recommender.similarTo(titles[0]!.id))).toBeLessThan(BUDGET_MS);
    expect(timed('explain, 1,500 signals', () => void recommender.explain(signals, titles[0]!.id))).toBeLessThan(
      BUDGET_MS,
    );
    report('Timing, 5,000 titles with nearly twice the metadata', rows);
  });
});

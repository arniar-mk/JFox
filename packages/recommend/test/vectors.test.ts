import { describe, expect, it } from 'vitest';
import { FIELD_WEIGHTS, createRecommender, type ScoreTerm, type TitleFeatures } from '../src/index';
import { TITLES } from './fixture';
import { createRng, makeCatalogue } from './helpers';

/** The terms of a title, by `field:name`. With no signals they show the vector itself. */
function vector(titles: readonly TitleFeatures[], id: string, options = {}): Map<string, ScoreTerm> {
  const breakdown = createRecommender(titles, options).explain({}, id);
  if (!breakdown) throw new Error(`unknown title ${id}`);
  return new Map(breakdown.terms.map((term) => [`${term.field}:${term.name}`, term]));
}

const squares = (terms: Iterable<ScoreTerm>) => {
  let sum = 0;
  for (const term of terms) sum += term.weight * term.weight;
  return sum;
};

describe('title vectors', () => {
  it('weighs a feature by how rare it is: ln((N + 1) / (n + 1)) + 1', () => {
    const terms = vector(TITLES, 'JFX-188');
    const n = TITLES.length;
    // Five titles of the series, three with the performer, eight from the studio.
    expect(terms.get('series:夜话系列')!.idf).toBeCloseTo(Math.log((n + 1) / 6) + 1, 12);
    expect(terms.get('person:演员甲')!.idf).toBeCloseTo(Math.log((n + 1) / 4) + 1, 12);
    expect(terms.get('studio:片商一')!.idf).toBeCloseTo(Math.log((n + 1) / 9) + 1, 12);
    expect(terms.get('person:演员甲')!.idf).toBeGreaterThan(terms.get('studio:片商一')!.idf);
  });

  it('gives a feature every title has an idf of exactly 1, never 0', () => {
    const titles = [1, 2, 3].map((n) => ({ id: `JFX-00${n}`, studio: '片商一', genres: [`题材${n}`] }));
    expect(vector(titles, 'JFX-001').get('studio:片商一')!.idf).toBe(1);
  });

  it('multiplies by the field weight and scales the title to length 1', () => {
    const terms = vector(TITLES, 'JFX-209');
    expect(squares(terms.values())).toBeCloseTo(1, 12);
    const series = terms.get('series:夜话系列')!;
    const director = terms.get('director:导演乙')!;
    // Same rarity (five titles each), so the components differ by the field weights alone.
    expect(series.idf).toBe(director.idf);
    expect(director.weight / series.weight).toBeCloseTo(FIELD_WEIGHTS.director / FIELD_WEIGHTS.series, 12);
  });

  it('has length 1 for every title that has any feature, whatever the catalogue', () => {
    for (const [seed, size] of [
      [1, 50],
      [2, 400],
    ] as const) {
      const { titles } = makeCatalogue(seed, size);
      const recommender = createRecommender(titles);
      for (const title of titles) {
        const { terms } = recommender.explain({}, title.id)!;
        if (terms.length === 0) continue;
        expect(squares(terms)).toBeCloseTo(1, 10);
        for (const term of terms) expect(term.weight).toBeGreaterThan(0);
      }
    }
  });

  it('lists, with no signals, the features of a title heaviest first', () => {
    // 演员甲 is in three titles, 夜话系列 in five: the performer is rarer, so heavier, though a series is more
    // specific. 夜晚 (six titles, genre 0.8) outweighs 导演乙 (five titles, director 0.7).
    const { terms } = createRecommender(TITLES).explain({}, 'JFX-188')!;
    expect(terms.map((term) => term.name)).toEqual(['演员甲', '夜话系列', '剧情', '夜晚', '导演乙', '片商一']);
    for (let i = 1; i < terms.length; i++) expect(terms[i]!.weight).toBeLessThanOrEqual(terms[i - 1]!.weight);
  });

  it('lists nothing for a title nothing is known of', () => {
    expect(createRecommender(TITLES).explain({}, 'JFX-281')).toEqual({
      id: 'JFX-281',
      score: 0,
      excluded: null,
      terms: [],
    });
  });

  it('trims names, ignores blank ones and counts a repeated name once', () => {
    const tidy: TitleFeatures[] = [
      { id: 'JFX-001', cast: ['演员甲', '演员乙'], series: '夜话系列', genres: ['夜晚'] },
      { id: 'JFX-002', cast: ['演员甲'], genres: ['夜晚'] },
    ];
    const untidy: TitleFeatures[] = [
      {
        id: 'JFX-001',
        cast: [' 演员甲', '演员乙　', '演员甲', '', '   '],
        series: '夜话系列 ',
        studio: '  ',
        director: '',
        genres: ['夜晚', '夜晚 '],
      },
      { id: 'JFX-002', cast: ['演员甲\n'], series: null, genres: ['\t夜晚'] },
    ];
    expect(createRecommender(untidy).explain({}, 'JFX-001')).toEqual(createRecommender(tidy).explain({}, 'JFX-001'));
    expect(createRecommender(untidy).similarTo('JFX-001')).toEqual(createRecommender(tidy).similarTo('JFX-001'));
  });

  it('keeps the first of two titles with one id', () => {
    const recommender = createRecommender([
      { id: 'JFX-001', genres: ['夜晚'] },
      { id: 'JFX-001', genres: ['旅行'] },
      { id: 'JFX-002', genres: ['旅行'] },
    ]);
    expect(recommender.size).toBe(2);
    expect(recommender.explain({}, 'JFX-001')!.terms.map((term) => term.name)).toEqual(['夜晚']);
    expect(recommender.similarTo('JFX-002')).toEqual([]);
  });

  it('follows field weight overrides and ignores unusable ones', () => {
    const plain = vector(TITLES, 'JFX-188');
    const heavy = vector(TITLES, 'JFX-188', { fieldWeights: { studio: 5 } });
    expect(heavy.get('studio:片商一')!.weight).toBeGreaterThan(plain.get('studio:片商一')!.weight);
    expect(squares(heavy.values())).toBeCloseTo(1, 12);

    const none = vector(TITLES, 'JFX-188', { fieldWeights: { genre: 0 } });
    expect(none.get('genre:夜晚')!.weight).toBe(0);
    expect(squares(none.values())).toBeCloseTo(1, 12);

    for (const bad of [NaN, -1, Infinity, '2' as unknown as number]) {
      expect(vector(TITLES, 'JFX-188', { fieldWeights: { studio: bad } })).toEqual(plain);
    }
  });

  it('does not mention in a reason what weighs nothing', () => {
    const plain = createRecommender(TITLES);
    const noGenres = createRecommender(TITLES, { fieldWeights: { genre: 0 } });
    const kinds = (list: ReadonlyArray<{ readonly kind: string }>) => list.map((shared) => shared.kind);
    // JFX-215 shares series, director, studio and two genres with JFX-188.
    expect(kinds(plain.similarTo('JFX-188')[0]!.also)).toEqual(['sameDirector', 'sameStudio', 'sharedGenres']);
    expect(kinds(noGenres.similarTo('JFX-188')[0]!.also)).toEqual(['sameDirector', 'sameStudio']);
    const reason = noGenres.recommend({ favourites: ['JFX-188'] }).items[0]!.reason;
    expect(reason).toMatchObject({ kind: 'sameSeries' });
    expect('also' in reason && kinds(reason.also)).toEqual(['sameDirector', 'sameStudio']);
    const noStudios = createRecommender(TITLES, { fieldWeights: { studio: 0 } });
    expect(kinds(noStudios.similarTo('JFX-188')[0]!.also)).toEqual(['sameDirector', 'sharedGenres']);
    const second = noStudios.recommend({ favourites: ['JFX-188'] }).items[0]!.reason;
    expect('also' in second && kinds(second.also)).toEqual(['sameDirector', 'sharedGenres']);
    // JFX-175 shares only a genre with it: no longer alike at all.
    expect(plain.similarTo('JFX-188').map((item) => item.id)).toContain('JFX-175');
    expect(noGenres.similarTo('JFX-188').map((item) => item.id)).not.toContain('JFX-175');
  });

  it('leaves a title without a vector when every field it has weighs nothing', () => {
    const recommender = createRecommender(TITLES, { fieldWeights: { genre: 0 } });
    expect(recommender.explain({}, 'JFX-290')!.terms.map((term) => term.weight)).toEqual([0]);
    expect(recommender.similarTo('JFX-290')).toEqual([]);
    expect(recommender.recommend({ favourites: ['JFX-296'] }).items.map((item) => item.id)).not.toContain('JFX-290');
  });

  it('does not depend on the order the catalogue arrives in', () => {
    const { titles } = makeCatalogue(5, 300);
    const shuffled = createRng(99).shuffle(titles);
    const a = createRecommender(titles);
    const b = createRecommender(shuffled);
    for (const title of titles.slice(0, 40)) {
      expect(b.explain({}, title.id)).toEqual(a.explain({}, title.id));
      expect(b.similarTo(title.id)).toEqual(a.similarTo(title.id));
    }
  });
});

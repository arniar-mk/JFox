import { describe, expect, it } from 'vitest';
import { SIMILAR_LIMIT, createRecommender, type SharedFeature, type TitleFeatures } from '../src/index';
import { IDS, TITLES, byId } from './fixture';
import { createRng, makeCatalogue } from './helpers';

const recommender = createRecommender(TITLES);
const ids = (items: ReadonlyArray<{ readonly id: string }>) => items.map((item) => item.id);

/** Whether two titles really have the thing in common. */
function holds(shared: SharedFeature, a: TitleFeatures, b: TitleFeatures): boolean {
  switch (shared.kind) {
    case 'sameSeries':
      return a.series === shared.series && b.series === shared.series;
    case 'samePerson':
      return (a.cast ?? []).includes(shared.name) && (b.cast ?? []).includes(shared.name);
    case 'sameDirector':
      return a.director === shared.name && b.director === shared.name;
    case 'sameStudio':
      return a.studio === shared.name && b.studio === shared.name;
    case 'sharedGenres':
      return (
        shared.genres.length > 0 &&
        shared.genres.length <= 3 &&
        shared.genres.every((genre) => (a.genres ?? []).includes(genre) && (b.genres ?? []).includes(genre))
      );
  }
}

describe('similarTo', () => {
  it('lists the rest of the series first, then the same performer, then shared genres', () => {
    const similar = recommender.similarTo('JFX-188');
    expect(ids(similar)).toEqual([
      'JFX-215',
      'JFX-209',
      'JFX-221',
      'JFX-227',
      'JFX-240',
      'JFX-231',
      'JFX-175',
      'JFX-162',
      'JFX-204',
      'JFX-117',
      'JFX-143',
      'JFX-150',
    ]);
    expect(similar[0]).toEqual({
      id: 'JFX-215',
      score: expect.any(Number),
      reason: { kind: 'sameSeries', series: '夜话系列' },
      also: [
        { kind: 'sameDirector', name: '导演乙' },
        { kind: 'sameStudio', name: '片商一' },
        { kind: 'sharedGenres', genres: ['剧情', '夜晚'] },
      ],
    });
    expect(similar[4]).toMatchObject({ id: 'JFX-240', reason: { kind: 'samePerson', name: '演员甲' }, also: [] });
    expect(similar[6]).toMatchObject({ id: 'JFX-175', reason: { kind: 'sharedGenres', genres: ['剧情'] } });
    expect(similar[9]).toMatchObject({ id: 'JFX-117', reason: { kind: 'sameStudio', name: '片商一' } });
  });

  it('scores from above 0 to 1, best first, and never lists the title itself', () => {
    for (const id of IDS) {
      const similar = recommender.similarTo(id, { limit: Infinity });
      expect(ids(similar)).not.toContain(id);
      for (let i = 0; i < similar.length; i++) {
        expect(similar[i]!.score).toBeGreaterThan(0);
        expect(similar[i]!.score).toBeLessThanOrEqual(1);
        if (i > 0) expect(similar[i]!.score).toBeLessThanOrEqual(similar[i - 1]!.score);
      }
    }
  });

  it('scores two titles with the same features 1', () => {
    const twins = createRecommender([
      { id: 'JFX-001', cast: ['演员甲'], series: '夜话系列', genres: ['夜晚'] },
      { id: 'JFX-002', cast: ['演员甲'], series: '夜话系列', genres: ['夜晚'] },
      { id: 'JFX-003', cast: ['演员乙'], genres: ['夜晚'] },
    ]);
    expect(twins.similarTo('JFX-001')[0]).toMatchObject({ id: 'JFX-002', score: 1 });
  });

  it('is symmetric: a is as like b as b is like a', () => {
    const { titles } = makeCatalogue(8, 250);
    const big = createRecommender(titles);
    const rng = createRng(4);
    for (const a of rng.sample(titles, 25)) {
      for (const hit of big.similarTo(a.id, { limit: Infinity })) {
        const back = big.similarTo(hit.id, { limit: Infinity }).find((other) => other.id === a.id);
        expect(back?.score).toBe(hit.score);
        expect(back?.reason).toEqual(hit.reason);
      }
    }
  });

  it('equals the ranking of a user whose only signal is that title', () => {
    const { titles } = makeCatalogue(9, 250);
    const big = createRecommender(titles);
    for (const title of titles.slice(0, 20)) {
      const similar = big.similarTo(title.id, { limit: Infinity });
      const ranked = big.recommend({ favourites: [title.id] }, { limit: Infinity, diversity: false }).items;
      expect(ranked.map((item) => [item.id, item.score])).toEqual(similar.map((item) => [item.id, item.score]));
    }
  });

  it('only says what the two titles really share', () => {
    const { titles, byId: lookup } = makeCatalogue(10, 400);
    const big = createRecommender(titles);
    for (const title of titles.slice(0, 60)) {
      for (const hit of big.similarTo(title.id, { limit: 30 })) {
        const other = lookup.get(hit.id)!;
        expect(holds(hit.reason, title, other)).toBe(true);
        for (const more of hit.also) expect(holds(more, title, other)).toBe(true);
        // Nothing is said twice, except that each further person is named.
        const kinds = [hit.reason, ...hit.also]
          .filter((shared) => shared.kind !== 'samePerson')
          .map((shared) => shared.kind);
        expect(new Set(kinds).size).toBe(kinds.length);
      }
    }
  });

  it('takes a limit', () => {
    expect(SIMILAR_LIMIT).toBe(12);
    expect(recommender.similarTo('JFX-188', { limit: 3 })).toEqual(recommender.similarTo('JFX-188').slice(0, 3));
    expect(recommender.similarTo('JFX-188', { limit: 0 })).toEqual([]);
    expect(recommender.similarTo('JFX-188', { limit: -1 })).toEqual([]);
    expect(recommender.similarTo('JFX-188', { limit: NaN })).toEqual(recommender.similarTo('JFX-188'));
    const { titles } = makeCatalogue(3, 300);
    const big = createRecommender(titles);
    const busy = titles.find((title) => big.similarTo(title.id, { limit: Infinity }).length > SIMILAR_LIMIT)!;
    expect(big.similarTo(busy.id)).toHaveLength(SIMILAR_LIMIT);
  });

  it('leaves out what it is told to', () => {
    const hidden = new Set(['JFX-215', 'JFX-240', 'JFX-999']);
    const similar = recommender.similarTo('JFX-188', { exclude: hidden });
    expect(ids(similar)).toEqual(ids(recommender.similarTo('JFX-188')).filter((id) => !hidden.has(id)));
    expect(recommender.similarTo('JFX-188', { exclude: ['JFX-188'] })).toEqual(recommender.similarTo('JFX-188'));
    // Any iterable will do.
    expect(recommender.similarTo('JFX-188', { exclude: hidden.values() })).toEqual(similar);
  });

  it('returns nothing for an unknown title and for one that shares nothing', () => {
    expect(recommender.similarTo('JFX-999')).toEqual([]);
    expect(recommender.similarTo('')).toEqual([]);
    expect(recommender.similarTo('JFX-281')).toEqual([]);
    expect(createRecommender([]).similarTo('JFX-188')).toEqual([]);
  });

  it('settles equal scores by id', () => {
    const similar = recommender.similarTo('JFX-117');
    // JFX-143 and JFX-150 share exactly the same with it.
    expect(similar[0]!.score).toBe(similar[1]!.score);
    expect(ids(similar).slice(0, 2)).toEqual(['JFX-143', 'JFX-150']);
    expect(byId('JFX-143').series).toBe(byId('JFX-150').series);
  });
});

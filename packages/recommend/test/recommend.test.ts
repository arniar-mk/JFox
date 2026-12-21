import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LIMIT,
  DIVERSITY,
  SIGNAL_WEIGHTS,
  createRecommender,
  type Recommendation,
  type RecommendOptions,
  type Signals,
} from '../src/index';
import { CHART, IDS, TITLES, byId } from './fixture';

const recommender = createRecommender(TITLES);
const ALL = { limit: Infinity } as const;

const pick = (signals: Signals, options: RecommendOptions = ALL) => recommender.recommend(signals, options).items;
const ids = (items: readonly Recommendation[]) => items.map((item) => item.id);
const find = (items: readonly Recommendation[], id: string) => {
  const item = items.find((entry) => entry.id === id);
  if (!item) throw new Error(`${id} was not recommended`);
  return item;
};

describe('recommend: reasons', () => {
  it('names the series a title shares with a favourite, and what else they share', () => {
    const items = pick({ favourites: ['JFX-188'] });
    expect(items[0]).toEqual({
      id: 'JFX-215',
      score: expect.any(Number),
      reason: {
        kind: 'sameSeries',
        series: '夜话系列',
        source: { titleId: 'JFX-188', signal: 'favourite' },
        also: [
          { kind: 'sameDirector', name: '导演乙' },
          { kind: 'sameStudio', name: '片商一' },
          { kind: 'sharedGenres', genres: ['剧情', '夜晚'] },
        ],
      },
    });
    // The rarer genre is named first.
    expect(find(items, 'JFX-209').reason).toMatchObject({ kind: 'sameSeries', series: '夜话系列' });
  });

  it('names a followed person', () => {
    const items = pick({ follows: [{ kind: 'person', name: '演员甲' }] });
    expect(items.map((item) => [item.id, item.reason])).toEqual([
      ['JFX-240', { kind: 'followedPerson', name: '演员甲' }],
      ['JFX-188', { kind: 'followedPerson', name: '演员甲' }],
      ['JFX-231', { kind: 'followedPerson', name: '演员甲' }],
    ]);
  });

  it('names a followed series, studio and director', () => {
    expect(find(pick({ follows: [{ kind: 'series', name: '旅途系列' }] }), 'JFX-143').reason).toEqual({
      kind: 'followedSeries',
      name: '旅途系列',
    });
    expect(ids(pick({ follows: [{ kind: 'studio', name: '片商四' }] })).sort()).toEqual(['JFX-251', 'JFX-260']);
    expect(pick({ follows: [{ kind: 'studio', name: '片商四' }] })[0]!.reason).toEqual({
      kind: 'followedStudio',
      name: '片商四',
    });
    expect(pick({ follows: [{ kind: 'director', name: '导演己' }] }).map((item) => item.reason)).toEqual([
      { kind: 'followedDirector', name: '导演己' },
      { kind: 'followedDirector', name: '导演己' },
    ]);
    const genreItems = pick({ follows: [{ kind: 'genre', name: '夜晚' }] });
    expect(genreItems.length).toBeGreaterThan(0);
    expect(genreItems.every((item) => item.reason.kind === 'followedGenre' && item.reason.name === '夜晚')).toBe(true);
  });

  it('names the director a title shares with a finished title', () => {
    const items = pick({ finished: ['JFX-117'] });
    expect(find(items, 'JFX-251').reason).toEqual({
      kind: 'sameDirector',
      name: '导演丙',
      source: { titleId: 'JFX-117', signal: 'finished' },
      also: [],
    });
  });

  it('says series first and director second when a title shares both with a finished title', () => {
    const { reason } = find(pick({ finished: ['JFX-117'] }), 'JFX-143');
    expect(reason).toEqual({
      kind: 'sameSeries',
      series: '旅途系列',
      source: { titleId: 'JFX-117', signal: 'finished' },
      also: [
        { kind: 'sameDirector', name: '导演丙' },
        { kind: 'sameStudio', name: '片商一' },
        { kind: 'sharedGenres', genres: ['旅行'] },
      ],
    });
  });

  it('names shared genres when that is what two titles have in common', () => {
    const items = pick({ favourites: ['JFX-204'] });
    expect(items[0]).toMatchObject({
      id: 'JFX-162',
      reason: {
        kind: 'sharedGenres',
        // 邻居 is the rarest of the three.
        genres: ['邻居', '都市', '夜晚'],
        source: { titleId: 'JFX-204', signal: 'favourite' },
        also: [],
      },
    });
    expect(find(items, 'JFX-221').reason).toMatchObject({ kind: 'sharedGenres', genres: ['都市', '夜晚'] });
  });

  it('prefers the follow when a title has a followed person and shares a series with a favourite', () => {
    // JFX-221 is of the favourite's series and has the followed 演员丁.
    const signals: Signals = { favourites: ['JFX-188'], follows: [{ kind: 'person', name: '演员丁' }] };
    expect(find(pick(signals), 'JFX-221').reason).toEqual({ kind: 'followedPerson', name: '演员丁' });
    // Without the follow the same title is explained by the series.
    expect(find(pick({ favourites: ['JFX-188'] }), 'JFX-221').reason).toMatchObject({ kind: 'sameSeries' });
  });

  it('picks the most specific of the strong reasons, not simply the largest', () => {
    const local = createRecommender([
      { id: 'JFX-001', series: '夜话系列', studio: '片商一', genres: ['夜晚', '都市', '邻居'] },
      { id: 'JFX-002', series: '夜话系列', genres: ['夜晚', '都市', '邻居'] },
      { id: 'JFX-003', studio: '片商一', genres: ['夜晚', '都市', '邻居'] },
      { id: 'JFX-004', cast: ['演员甲'] },
      { id: 'JFX-005', cast: ['演员乙'] },
    ]);
    const signals: Signals = { favourites: ['JFX-001'] };
    const parts = (id: string) => {
      const { terms } = local.explain(signals, id)!;
      const sum = (field: string) =>
        terms.filter((term) => term.field === field).reduce((total, term) => total + term.contribution, 0);
      return { series: sum('series'), studio: sum('studio'), genres: sum('genre') };
    };
    const reasons = new Map(local.recommend(signals).items.map((item) => [item.id, item.reason]));

    // The three genres add more than the series, but the series is strong too, and more specific.
    const second = parts('JFX-002');
    expect(second.genres).toBeGreaterThan(second.series);
    expect(second.series).toBeGreaterThan(second.genres / 2);
    expect(reasons.get('JFX-002')).toMatchObject({ kind: 'sameSeries', series: '夜话系列' });

    // The studio is more specific than genres as well, but adds too little to be the reason.
    const third = parts('JFX-003');
    expect(third.studio).toBeGreaterThan(0);
    expect(third.studio).toBeLessThan(third.genres / 2);
    expect(reasons.get('JFX-003')).toEqual({
      kind: 'sharedGenres',
      genres: ['夜晚', '邻居', '都市'],
      source: { titleId: 'JFX-001', signal: 'favourite' },
      also: [{ kind: 'sameStudio', name: '片商一' }],
    });
  });

  it('does not name a specific reason that hardly matters', () => {
    // JFX-240 shares its studio with the favourite, but what brings it up is the followed performer.
    const signals: Signals = { favourites: ['JFX-204'], follows: [{ kind: 'person', name: '演员甲' }] };
    expect(find(pick(signals), 'JFX-240').reason).toEqual({ kind: 'followedPerson', name: '演员甲' });
    // JFX-231 shares a studio and a director with JFX-175 and a genre with nothing else: the director is named,
    // the studio is too weak to be.
    const { reason } = find(pick({ favourites: ['JFX-175'] }), 'JFX-231');
    expect(reason).toMatchObject({
      kind: 'sameDirector',
      name: '导演甲',
      also: [{ kind: 'sameStudio', name: '片商二' }],
    });
  });

  it('traces a reason to the favourite before the finished title when both carry it equally', () => {
    const { reason } = find(pick({ favourites: ['JFX-215'], finished: ['JFX-209'] }), 'JFX-221');
    expect(reason).toMatchObject({ kind: 'sameSeries', source: { titleId: 'JFX-215', signal: 'favourite' } });
  });

  it('prefers the favourite even when the finished title would come first by id', () => {
    const local = createRecommender([
      { id: 'JFX-001', series: '夜话系列', genres: ['夜晚'] },
      { id: 'JFX-002', series: '夜话系列', genres: ['夜晚'] },
      { id: 'JFX-003', series: '夜话系列', genres: ['夜晚'] },
      { id: 'JFX-004', cast: ['演员甲'] },
    ]);
    // Twins, and weighed alike: nothing but the kind of signal tells them apart.
    const options = { signalWeights: { favourite: 2, finished: 2 } };
    const { items } = local.recommend({ favourites: ['JFX-002'], finished: ['JFX-001'] }, options);
    expect(items).toHaveLength(1);
    expect(items[0]!.reason).toMatchObject({ kind: 'sameSeries', source: { titleId: 'JFX-002', signal: 'favourite' } });
    // Two favourites: the earlier id.
    const both = local.recommend({ favourites: ['JFX-002', 'JFX-001'] }, options).items[0]!;
    expect(both.reason).toMatchObject({ source: { titleId: 'JFX-001', signal: 'favourite' } });
    // The same for genres, when the series is left out of it.
    const genres = createRecommender(
      [
        { id: 'JFX-001', genres: ['夜晚', '都市'] },
        { id: 'JFX-002', genres: ['夜晚', '都市'] },
        { id: 'JFX-003', genres: ['夜晚', '都市'] },
        { id: 'JFX-004', cast: ['演员甲'] },
      ],
      {},
    ).recommend({ favourites: ['JFX-002'], finished: ['JFX-001'] }, options);
    expect(genres.items[0]!.reason).toMatchObject({
      kind: 'sharedGenres',
      source: { titleId: 'JFX-002', signal: 'favourite' },
    });
  });

  it('traces shared genres to the title that shares the most of them, then to the one that put in the most', () => {
    const local = createRecommender([
      // A favourite with much else to it: each of its genres is a small part of it.
      {
        id: 'JFX-001',
        series: '夜话系列',
        cast: ['演员甲', '演员乙'],
        director: '导演甲',
        studio: '片商一',
        genres: ['夜晚', '都市'],
      },
      // A finished title that is nothing but one genre.
      { id: 'JFX-002', genres: ['夜晚'] },
      { id: 'JFX-003', genres: ['夜晚', '都市'] },
      { id: 'JFX-004', genres: ['夜晚'] },
      { id: 'JFX-005', cast: ['演员丙'], genres: ['旅行'] },
      { id: 'JFX-006', cast: ['演员丁'], genres: ['旅行'] },
    ]);
    const signals: Signals = { favourites: ['JFX-001'], finished: ['JFX-002'] };
    const part = (id: string, from: string) =>
      local
        .explain(signals, id)!
        .terms.filter((term) => term.field === 'genre')
        .flatMap((term) => term.sources)
        .filter((source) => source.titleId === from)
        .reduce((sum, source) => sum + source.contribution, 0);
    const reasons = new Map(local.recommend(signals).items.map((item) => [item.id, item.reason]));

    // JFX-003 has both genres of the favourite, though the finished title put more into 夜晚 than the favourite
    // put into both.
    expect(part('JFX-003', 'JFX-002')).toBeGreaterThan(part('JFX-003', 'JFX-001'));
    expect(reasons.get('JFX-003')).toEqual({
      kind: 'sharedGenres',
      genres: ['都市', '夜晚'],
      source: { titleId: 'JFX-001', signal: 'favourite' },
      also: [],
    });
    // JFX-004 shares 夜晚 with both, and no more: the one that put in more is named, favourite or not.
    expect(part('JFX-004', 'JFX-002')).toBeGreaterThan(part('JFX-004', 'JFX-001'));
    expect(reasons.get('JFX-004')).toEqual({
      kind: 'sharedGenres',
      genres: ['夜晚'],
      source: { titleId: 'JFX-002', signal: 'finished' },
      also: [],
    });
  });

  it('calls a title that is both favourite and finished a favourite', () => {
    const signals: Signals = { favourites: ['JFX-188'], finished: ['JFX-188'] };
    const signal = (signalWeights?: RecommendOptions['signalWeights']) => {
      const { reason } = find(pick(signals, { ...ALL, signalWeights }), 'JFX-209');
      return 'source' in reason ? reason.source.signal : null;
    };
    expect(signal()).toBe('favourite');
    // Weighed alike, still a favourite; a favourite that weighs nothing is only a finished title.
    expect(signal({ favourite: 2, finished: 2 })).toBe('favourite');
    expect(signal({ favourite: 0 })).toBe('finished');
    // Only a favourite, it is a favourite however light.
    const light = pick({ favourites: ['JFX-188'] }, { ...ALL, signalWeights: { favourite: 1 } });
    expect(find(light, 'JFX-209').reason).toMatchObject({ source: { titleId: 'JFX-188', signal: 'favourite' } });
  });

  it('never traces a reason to a title that weighs nothing', () => {
    const local = createRecommender([
      { id: 'JFX-001', cast: ['演员甲'], genres: ['夜晚', '都市'] },
      { id: 'JFX-002', cast: ['演员乙'], genres: ['夜晚'] },
      { id: 'JFX-003', cast: ['演员丙'], genres: ['都市'] },
      { id: 'JFX-004', genres: ['夜晚', '都市'] },
      { id: 'JFX-005', cast: ['演员丁'] },
    ]);
    // JFX-004 shares both genres with the favourite, one each with the finished titles; favourites weigh nothing.
    const { items } = local.recommend(
      { favourites: ['JFX-001'], finished: ['JFX-002', 'JFX-003'] },
      { signalWeights: { favourite: 0 } },
    );
    expect(items.map((item) => [item.id, item.reason])).toEqual([
      [
        'JFX-004',
        { kind: 'sharedGenres', genres: ['夜晚'], source: { titleId: 'JFX-002', signal: 'finished' }, also: [] },
      ],
    ]);
  });

  it('never explains a title by something the user hid or abandoned', () => {
    const signals: Signals = { favourites: ['JFX-188'], hidden: ['JFX-215'], abandoned: ['JFX-227'] };
    for (const item of pick(signals)) {
      if ('source' in item.reason) expect(item.reason.source.titleId).toBe('JFX-188');
    }
    // Hidden as well as a favourite: hidden only, never a source.
    for (const item of pick({ favourites: ['JFX-188'], hidden: ['JFX-188'], finished: ['JFX-117'] })) {
      if ('source' in item.reason) expect(item.reason.source.titleId).toBe('JFX-117');
    }
  });

  it('may explain by a favourite the user also abandoned, since it still weighs for', () => {
    // A favourite (3) left early (-1) still adds 2 of itself to the profile.
    const { reason } = find(pick({ favourites: ['JFX-188'], abandoned: ['JFX-188'] }), 'JFX-209');
    expect(reason).toMatchObject({ kind: 'sameSeries', source: { titleId: 'JFX-188', signal: 'favourite' } });
    // Made as heavy as the favourite, leaving cancels it: nothing is left to explain by.
    expect(
      recommender.recommend({ favourites: ['JFX-188'], abandoned: ['JFX-188'] }, { signalWeights: { abandoned: -3 } }),
    ).toEqual({ items: [], basis: 'popularity' });
  });

  it('leaves out of a reason what the profile speaks against', () => {
    // The favourite's director also made two hidden titles: on balance the profile is against him.
    const signals: Signals = { favourites: ['JFX-143'], hidden: ['JFX-150', 'JFX-251'], finished: ['JFX-270'] };
    const breakdown = recommender.explain(signals, 'JFX-117')!;
    expect(breakdown.terms.find((term) => term.name === '导演丙')!.contribution).toBeLessThan(0);
    // JFX-117 shares series, director, studio and a genre with the favourite. The director is not mentioned.
    expect(find(pick(signals), 'JFX-117').reason).toEqual({
      kind: 'sameSeries',
      series: '旅途系列',
      source: { titleId: 'JFX-143', signal: 'favourite' },
      also: [
        { kind: 'sameStudio', name: '片商一' },
        { kind: 'sharedGenres', genres: ['旅行'] },
      ],
    });
  });
});

describe('recommend: what is never recommended', () => {
  const signals: Signals = {
    favourites: ['JFX-188'],
    finished: ['JFX-117'],
    abandoned: ['JFX-295'],
    inProgress: ['JFX-204'],
    hidden: ['JFX-260'],
    follows: [{ kind: 'person', name: '演员甲' }],
  };

  it('leaves out finished, hidden, in-progress, abandoned and favourite titles, from the popular ones too', () => {
    const items = pick(signals, { limit: Infinity, popularity: IDS });
    const out = ['JFX-188', 'JFX-117', 'JFX-295', 'JFX-204', 'JFX-260'];
    for (const id of out) expect(ids(items)).not.toContain(id);
    // Everything else is there: what scored, then the rest of the ranking.
    expect(items).toHaveLength(IDS.length - out.length);
  });

  it('says in the breakdown why a title is left out', () => {
    const cause = (id: string) => recommender.explain(signals, id)!.excluded;
    expect(cause('JFX-188')).toBe('favourite');
    expect(cause('JFX-117')).toBe('finished');
    expect(cause('JFX-295')).toBe('abandoned');
    expect(cause('JFX-204')).toBe('inProgress');
    expect(cause('JFX-260')).toBe('hidden');
    expect(cause('JFX-209')).toBeNull();
    // The strongest cause is reported.
    expect(recommender.explain({ ...signals, hidden: ['JFX-117', 'JFX-188'] }, 'JFX-117')!.excluded).toBe('hidden');
    expect(recommender.explain({ ...signals, inProgress: ['JFX-188', 'JFX-295'] }, 'JFX-188')!.excluded).toBe(
      'inProgress',
    );
    expect(recommender.explain({ ...signals, inProgress: ['JFX-188', 'JFX-295'] }, 'JFX-295')!.excluded).toBe(
      'inProgress',
    );
  });

  it('gives a title in progress no say in the ranking', () => {
    const without: Signals = { ...signals, inProgress: [] };
    const scores = (s: Signals) => new Map(pick(s).map((item) => [item.id, item.score]));
    const a = scores(signals);
    const b = scores(without);
    for (const [id, score] of a) expect(b.get(id)).toBe(score);
  });

  it('ignores ids the catalogue does not know', () => {
    const noisy: Signals = {
      favourites: ['JFX-188', 'JFX-999', ''],
      finished: ['JFX-117', 'ani-yoru-no-eki'],
      abandoned: ['JFX-295'],
      inProgress: ['JFX-204', 'nowhere'],
      hidden: ['JFX-260', 'JFX-998'],
      follows: [
        { kind: 'person', name: '演员甲' },
        { kind: 'person', name: '没有这个人' },
      ],
    };
    expect(recommender.recommend(noisy, ALL)).toEqual(recommender.recommend(signals, ALL));
  });
});

describe('recommend: signals and their weights', () => {
  it('orders the weights as the product means them', () => {
    expect(SIGNAL_WEIGHTS.follow).toBeGreaterThan(SIGNAL_WEIGHTS.favourite);
    expect(SIGNAL_WEIGHTS.favourite).toBeGreaterThan(SIGNAL_WEIGHTS.finished);
    expect(SIGNAL_WEIGHTS.finished).toBeGreaterThan(0);
    expect(SIGNAL_WEIGHTS.abandoned).toBeLessThan(0);
    expect(SIGNAL_WEIGHTS.hidden).toBeLessThan(SIGNAL_WEIGHTS.abandoned);
    expect(Object.isFrozen(SIGNAL_WEIGHTS)).toBe(true);
  });

  it('lets a favourite count for more than a finished title', () => {
    // 夜话系列 is a favourite, 旅途系列 only finished: the first leads.
    const items = pick({ favourites: ['JFX-188'], finished: ['JFX-117'] }, { limit: Infinity, diversity: false });
    expect(ids(items).indexOf('JFX-215')).toBeLessThan(ids(items).indexOf('JFX-143'));
    const swapped = pick({ favourites: ['JFX-117'], finished: ['JFX-188'] }, { limit: Infinity, diversity: false });
    expect(ids(swapped).indexOf('JFX-143')).toBeLessThan(ids(swapped).indexOf('JFX-215'));
  });

  it('adds the weights of a title that is both favourite and finished', () => {
    const once = recommender.explain({ favourites: ['JFX-188'], finished: ['JFX-117'] }, 'JFX-143')!.score;
    const both = recommender.explain({ favourites: ['JFX-188'], finished: ['JFX-117', 'JFX-188'] }, 'JFX-143')!.score;
    // More weight on 夜话系列 leaves less of the profile for 旅途系列.
    expect(both).toBeLessThan(once);
    const sources = recommender
      .explain({ favourites: ['JFX-188'], finished: ['JFX-188'] }, 'JFX-209')!
      .terms.find((term) => term.name === '夜话系列')!.sources;
    expect(sources.map((source) => source.signal)).toEqual(['favourite', 'finished']);
    expect(sources[0]!.contribution / sources[1]!.contribution).toBeCloseTo(
      SIGNAL_WEIGHTS.favourite / SIGNAL_WEIGHTS.finished,
      10,
    );
  });

  it('counts a title once however often a list names it', () => {
    expect(
      recommender.recommend({ favourites: ['JFX-188', 'JFX-188', 'JFX-188'], finished: ['JFX-117'] }, ALL),
    ).toEqual(recommender.recommend({ favourites: ['JFX-188'], finished: ['JFX-117'] }, ALL));
    const twice: Signals = {
      follows: [
        { kind: 'person', name: '演员甲' },
        { kind: 'person', name: ' 演员甲 ' },
      ],
      finished: ['JFX-117'],
    };
    expect(recommender.recommend(twice, ALL)).toEqual(
      recommender.recommend({ follows: [{ kind: 'person', name: '演员甲' }], finished: ['JFX-117'] }, ALL),
    );
  });

  it('pushes down what resembles an abandoned title, and further what resembles a hidden one', () => {
    const base: Signals = { favourites: ['JFX-188'] };
    const score = (signals: Signals) => recommender.explain(signals, 'JFX-162')!.score;
    // JFX-162 shares 都市, 夜晚 and 邻居 with JFX-204.
    const neutral = score(base);
    const abandoned = score({ ...base, abandoned: ['JFX-204'] });
    const hidden = score({ ...base, hidden: ['JFX-204'] });
    expect(neutral).toBeGreaterThan(0);
    expect(abandoned).toBeLessThan(neutral);
    expect(hidden).toBeLessThan(abandoned);
    expect(hidden).toBeLessThan(0);
    expect(ids(pick({ ...base, hidden: ['JFX-204'] }))).not.toContain('JFX-162');
  });

  it('counts a hidden title as hidden only, whatever else it is', () => {
    const plain = recommender.explain({ hidden: ['JFX-204'] }, 'JFX-162')!;
    const mixed = recommender.explain(
      { hidden: ['JFX-204'], favourites: ['JFX-204'], finished: ['JFX-204'] },
      'JFX-162',
    )!;
    expect(mixed.score).toBe(plain.score);
    expect(mixed.terms).toEqual(plain.terms);
    expect(recommender.explain({ hidden: ['JFX-204'], favourites: ['JFX-204'] }, 'JFX-204')!.excluded).toBe('hidden');
    expect(recommender.recommend({ hidden: ['JFX-204'], favourites: ['JFX-204'] }).basis).toBe('popularity');
  });

  it('lets a follow outweigh the same performer in a favourite', () => {
    const followed = recommender.explain(
      { follows: [{ kind: 'person', name: '演员甲' }], finished: ['JFX-117'] },
      'JFX-240',
    )!;
    const liked = recommender.explain({ favourites: ['JFX-188'], finished: ['JFX-117'] }, 'JFX-240')!;
    expect(followed.score).toBeGreaterThan(liked.score);
  });

  it('takes weight overrides, keeps their sign and ignores unusable ones', () => {
    const signals: Signals = { favourites: ['JFX-188'], abandoned: ['JFX-204'], finished: ['JFX-117'] };
    const plain = recommender.recommend(signals, ALL);
    for (const bad of [NaN, Infinity, -Infinity, 'x' as unknown as number]) {
      expect(recommender.recommend(signals, { ...ALL, signalWeights: { favourite: bad, abandoned: bad } })).toEqual(
        plain,
      );
    }
    // A positive weight for an abandoned title is clamped to none at all.
    const ignored = recommender.recommend(signals, { ...ALL, signalWeights: { abandoned: 5 } });
    expect(ignored).toEqual(recommender.recommend(signals, { ...ALL, signalWeights: { abandoned: 0 } }));
    expect(ignored).not.toEqual(plain);
    // Each weight keeps its sign: turned around, it is no weight at all.
    const mixed: Signals = { ...signals, hidden: ['JFX-260'], follows: [{ kind: 'person', name: '演员甲' }] };
    for (const [key, wrong] of [
      ['follow', -4],
      ['favourite', -3],
      ['finished', -2],
      ['abandoned', 1],
      ['hidden', 2],
    ] as const) {
      const turned = recommender.recommend(mixed, { ...ALL, signalWeights: { [key]: wrong } });
      expect(turned, key).toEqual(recommender.recommend(mixed, { ...ALL, signalWeights: { [key]: 0 } }));
      expect(turned, key).not.toEqual(recommender.recommend(mixed, ALL));
    }
    // A negative weight for a favourite likewise: only the finished title is left to go by.
    const noFavourite = recommender.recommend(signals, { ...ALL, signalWeights: { favourite: -3, abandoned: 0 } });
    expect(ids(noFavourite.items)).toEqual(ids(pick({ finished: ['JFX-117'], inProgress: ['JFX-188', 'JFX-204'] })));
    expect(recommender.explain(signals, 'JFX-162', { signalWeights: { abandoned: 0 } })!.score).toBeGreaterThan(
      recommender.explain(signals, 'JFX-162')!.score,
    );
    // A signal that weighs nothing is not listed among the sources of a score.
    const sourcesOf = (signalWeights?: { abandoned: number }) =>
      recommender
        .explain(signals, 'JFX-162', { signalWeights })!
        .terms.flatMap((term) => term.sources.map((source) => source.signal));
    expect(sourcesOf()).toContain('abandoned');
    expect(sourcesOf({ abandoned: 0 })).not.toContain('abandoned');
    expect(sourcesOf({ abandoned: 0 })).toContain('favourite');
  });

  it('does not name a follow that weighs nothing', () => {
    const signals: Signals = { favourites: ['JFX-188'], follows: [{ kind: 'person', name: '演员甲' }] };
    const options = { ...ALL, signalWeights: { follow: 0 } };
    // The follow adds nothing: the list is that of the favourite alone, reasons included.
    expect(recommender.recommend(signals, options)).toEqual(recommender.recommend({ favourites: ['JFX-188'] }, ALL));
    expect(find(recommender.recommend(signals, options).items, 'JFX-240').reason).toEqual({
      kind: 'samePerson',
      name: '演员甲',
      source: { titleId: 'JFX-188', signal: 'favourite' },
      also: [],
    });
    expect(recommender.recommend({ follows: signals.follows }, options)).toEqual({ items: [], basis: 'popularity' });
  });

  it('ranks the same whatever the scale of the weights', () => {
    const signals: Signals = {
      favourites: ['JFX-188'],
      finished: ['JFX-117', 'JFX-270'],
      abandoned: ['JFX-204'],
      hidden: ['JFX-260'],
      follows: [{ kind: 'person', name: '演员乙' }],
    };
    const doubled = { follow: 8, favourite: 6, finished: 4, abandoned: -2, hidden: -4 };
    expect(recommender.recommend(signals, { ...ALL, signalWeights: doubled })).toEqual(
      recommender.recommend(signals, ALL),
    );
  });
});

describe('recommend: order, limit and caps', () => {
  it('returns the default number of titles, or as many as asked for', () => {
    const signals: Signals = { favourites: ['JFX-188'] };
    expect(DEFAULT_LIMIT).toBe(20);
    expect(recommender.recommend(signals, { popularity: IDS }).items).toHaveLength(20);
    expect(pick(signals, { popularity: IDS, limit: 3 })).toHaveLength(3);
    expect(pick(signals, { popularity: IDS, limit: 0 })).toEqual([]);
    expect(pick(signals, { popularity: IDS, limit: -4 })).toEqual([]);
    expect(pick(signals, { popularity: IDS, limit: 2.9 })).toHaveLength(2);
    expect(pick(signals, { popularity: IDS, limit: NaN })).toHaveLength(20);
    expect(pick(signals, { popularity: IDS, limit: Infinity })).toHaveLength(IDS.length - 1);
  });

  it('gives a shorter list as the beginning of a longer one', () => {
    const signals: Signals = { favourites: ['JFX-188'], follows: [{ kind: 'person', name: '演员甲' }] };
    const all = pick(signals, { popularity: CHART, limit: Infinity });
    for (let limit = 0; limit <= all.length; limit++) {
      expect(pick(signals, { popularity: CHART, limit })).toEqual(all.slice(0, limit));
    }
  });

  it('orders by score, best first, when the caps are off', () => {
    const items = pick({ favourites: ['JFX-188'], finished: ['JFX-117'] }, { limit: Infinity, diversity: false });
    for (let i = 1; i < items.length; i++) expect(items[i]!.score).toBeLessThanOrEqual(items[i - 1]!.score);
    expect(items.every((item) => item.score > 0)).toBe(true);
  });

  it('settles equal scores by popularity, then by id', () => {
    const signals: Signals = { finished: ['JFX-117'] };
    // JFX-143 and JFX-150 are the same to the profile.
    const plain = pick(signals);
    expect(find(plain, 'JFX-143').score).toBe(find(plain, 'JFX-150').score);
    expect(ids(plain).slice(0, 2)).toEqual(['JFX-143', 'JFX-150']);
    expect(ids(pick(signals, { limit: Infinity, popularity: ['JFX-150'] })).slice(0, 2)).toEqual([
      'JFX-150',
      'JFX-143',
    ]);
    expect(ids(pick(signals, { limit: Infinity, popularity: ['JFX-251', 'JFX-150', 'JFX-143'] })).slice(0, 2)).toEqual([
      'JFX-150',
      'JFX-143',
    ]);
  });

  it('holds back the third title of a series while anything else is left for the first ten', () => {
    expect(DIVERSITY).toEqual({ window: 10, perSeries: 2, perPerson: 3 });
    const signals: Signals = { favourites: ['JFX-188'] };
    const free = ids(pick(signals, { limit: Infinity, diversity: false, popularity: IDS }));
    // By score alone the four other titles of the series lead.
    expect(free.slice(0, 4)).toEqual(['JFX-215', 'JFX-209', 'JFX-221', 'JFX-227']);

    const capped = ids(pick(signals, { limit: Infinity, popularity: IDS }));
    const series = (id: string) => byId(id).series;
    expect(capped.slice(0, 10).filter((id) => series(id) === '夜话系列')).toEqual(['JFX-215', 'JFX-209']);
    expect(capped.slice(0, 10).filter((id) => series(id) === '旅途系列')).toHaveLength(2);
    // The ones held back follow directly after the tenth place, in their old order.
    expect(capped.slice(10, 12)).toEqual(['JFX-221', 'JFX-227']);
    expect([...capped].sort()).toEqual([...free].sort());
  });

  it('holds back the fourth title with one performer', () => {
    const titles = [
      ...Array.from({ length: 6 }, (_, n) => ({ id: `JFX-30${n}`, cast: ['演员甲'], genres: [`题材${n}`] })),
      ...Array.from({ length: 12 }, (_, n) => ({ id: `JFX-4${String(n).padStart(2, '0')}`, cast: [`演员${n}`] })),
    ];
    const local = createRecommender(titles);
    const popularity = titles.map((title) => title.id).reverse();
    const out = local.recommend(
      { follows: [{ kind: 'person', name: '演员甲' }] },
      { popularity, limit: Infinity },
    ).items;
    const followed = (item: Recommendation) => item.reason.kind === 'followedPerson';
    expect(out.slice(0, 10).filter(followed)).toHaveLength(3);
    expect(out.slice(0, 3).every(followed)).toBe(true);
    expect(out.slice(3, 10).every((item) => item.reason.kind === 'popular')).toBe(true);
    expect(out.slice(10, 13).every(followed)).toBe(true);
    expect(out).toHaveLength(18);
  });

  it('fills the first ten with what was held back when nothing else is left', () => {
    // No popularity ranking: only the series and a few weak matches can be recommended.
    const capped = ids(pick({ favourites: ['JFX-188'] }));
    const free = ids(pick({ favourites: ['JFX-188'] }, { limit: Infinity, diversity: false }));
    expect([...capped].sort()).toEqual([...free].sort());
    expect(capped.slice(0, 2)).toEqual(['JFX-215', 'JFX-209']);
    // Nine other titles score; the two held back of 夜话系列 come right after them.
    expect(capped.indexOf('JFX-221')).toBeGreaterThan(2);
    expect(capped.indexOf('JFX-227')).toBe(capped.indexOf('JFX-221') + 1);
  });

  it('takes other caps and can do without', () => {
    const signals: Signals = { favourites: ['JFX-188'] };
    const options = { limit: Infinity, popularity: IDS } as const;
    const series = (list: string[], n: number) => list.slice(0, n).filter((id) => byId(id).series === '夜话系列');
    expect(series(ids(pick(signals, { ...options, diversity: { perSeries: 1 } })), 10)).toHaveLength(1);
    expect(series(ids(pick(signals, { ...options, diversity: { perSeries: 3 } })), 10)).toHaveLength(3);
    expect(series(ids(pick(signals, { ...options, diversity: { window: 3 } })), 4)).toEqual([
      'JFX-215',
      'JFX-209',
      'JFX-221',
    ]);
    const free = pick(signals, { ...options, diversity: false });
    expect(pick(signals, { ...options, diversity: { window: 0 } })).toEqual(free);
    expect(pick(signals, { ...options, diversity: { perSeries: Infinity, perPerson: Infinity } })).toEqual(free);
    // Unusable numbers fall back to the defaults; a cap below one is one.
    const plain = pick(signals, options);
    expect(pick(signals, { ...options, diversity: { perSeries: NaN, window: -3 } })).toEqual(
      pick(signals, { ...options, diversity: { window: 0 } }),
    );
    expect(pick(signals, { ...options, diversity: { perSeries: NaN, perPerson: 'x' as unknown as number } })).toEqual(
      plain,
    );
    expect(pick(signals, { ...options, diversity: { perSeries: 0 } })).toEqual(
      pick(signals, { ...options, diversity: { perSeries: 1 } }),
    );
  });

  it('leaves weak matches to the popularity ranking when a least score is asked for', () => {
    const signals: Signals = { favourites: ['JFX-188'] };
    const all = pick(signals, { limit: Infinity, popularity: CHART, diversity: false });
    const strict = pick(signals, { limit: Infinity, popularity: CHART, diversity: false, minScore: 0.2 });
    const personal = (items: readonly Recommendation[]) => items.filter((item) => item.reason.kind !== 'popular');
    expect(personal(strict).length).toBeLessThan(personal(all).length);
    expect(personal(strict).every((item) => item.score >= 0.2)).toBe(true);
    // JFX-117 scores a little (the studio) and is in the chart: now it is there as a popular title.
    expect(find(all, 'JFX-117').reason.kind).toBe('sameStudio');
    expect(find(strict, 'JFX-117')).toMatchObject({ reason: { kind: 'popular', rank: 2 } });
    expect(find(strict, 'JFX-117').score).toBeGreaterThan(0);
    // JFX-175 scores below 0.2 and is not in the chart: gone.
    expect(ids(all)).toContain('JFX-175');
    expect(ids(strict)).not.toContain('JFX-175');
    expect(pick(signals, { limit: Infinity, popularity: CHART, diversity: false, minScore: -1 })).toEqual(all);
    // Among the popular, a weak match is not ahead of a title the profile says nothing about: rank decides.
    const options = { limit: Infinity, popularity: ['JFX-281', 'JFX-117'], diversity: false, minScore: 0.2 } as const;
    const tail = pick(signals, options).slice(-2);
    expect(tail.map((item) => [item.id, item.reason])).toEqual([
      ['JFX-281', { kind: 'popular', rank: 1 }],
      ['JFX-117', { kind: 'popular', rank: 2 }],
    ]);
    expect(tail[0]!.score).toBe(0);
    expect(tail[1]!.score).toBeGreaterThan(0);
  });
});

describe('recommend: the limits the README admits', () => {
  it('lets a title known only by two liked genres rank above another title of the liked series', () => {
    const local = createRecommender([
      {
        id: 'JFX-001',
        series: '夜话系列',
        cast: ['演员甲'],
        director: '导演甲',
        studio: '片商一',
        genres: ['夜晚', '都市'],
      },
      { id: 'JFX-002', series: '夜话系列', cast: ['演员乙'], director: '导演乙', studio: '片商二', genres: ['剧情'] },
      { id: 'JFX-003', genres: ['夜晚', '都市'] },
      { id: 'JFX-004', cast: ['演员丙'], director: '导演丙', studio: '片商三', genres: ['旅行'] },
    ]);
    const { items } = local.recommend({ favourites: ['JFX-001'] });
    expect(items.map((item) => [item.id, item.reason.kind])).toEqual([
      ['JFX-003', 'sharedGenres'],
      ['JFX-002', 'sameSeries'],
    ]);
  });

  it('takes two spellings of one name for two people', () => {
    const local = createRecommender([
      { id: 'JFX-001', cast: ['演员甲'] },
      { id: 'JFX-002', cast: ['演员 甲'] },
      { id: 'JFX-003', cast: ['演员乙'] },
    ]);
    expect(local.similarTo('JFX-001')).toEqual([]);
    expect(local.recommend({ follows: [{ kind: 'person', name: '演员甲' }] }).items.map((item) => item.id)).toEqual([
      'JFX-001',
    ]);
  });

  it('hides a title, not what it is made of', () => {
    // JFX-240 is hidden; the favourite shares its performer with JFX-231, which is still recommended for it.
    const items = pick({ favourites: ['JFX-188'], hidden: ['JFX-240'] });
    expect(ids(items)).not.toContain('JFX-240');
    expect(find(items, 'JFX-231').reason).toMatchObject({ kind: 'samePerson', name: '演员甲' });
  });
});

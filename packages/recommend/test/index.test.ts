import { describe, expect, it } from 'vitest';
import * as recommend from '../src/index';
import { classifyHistory, createRecommender, type Signals, type TitleFeatures, type WatchEntry } from '../src/index';
import { CHART, TITLES } from './fixture';

describe('@jfox/recommend', () => {
  it('exports what the README lists', () => {
    expect(Object.keys(recommend).sort()).toEqual([
      'ABANDONED_AFTER_MS',
      'ABANDONED_BELOW_SHARE',
      'DEFAULT_LIMIT',
      'DIVERSITY',
      'FIELDS',
      'FIELD_WEIGHTS',
      'GLANCE_BELOW_MS',
      'MAX_REASON_GENRES',
      'POPULAR_MIN_SCORE',
      'REASON_MIN_SHARE',
      'SCORE_DECIMALS',
      'SIGNAL_WEIGHTS',
      'SIMILAR_LIMIT',
      'classifyHistory',
      'createRecommender',
    ]);
  });

  it('keeps its tables of numbers from being changed by a caller', () => {
    for (const table of [recommend.SIGNAL_WEIGHTS, recommend.FIELD_WEIGHTS, recommend.DIVERSITY, recommend.FIELDS]) {
      expect(Object.isFrozen(table)).toBe(true);
    }
    expect(recommend.FIELDS).toEqual(['series', 'person', 'director', 'studio', 'genre']);
    expect(recommend.FIELD_WEIGHTS).toEqual({ series: 1, person: 1, director: 0.7, studio: 0.5, genre: 0.8 });
    expect(recommend.SIGNAL_WEIGHTS).toEqual({ follow: 4, favourite: 3, finished: 2, abandoned: -1, hidden: -2 });
    expect(recommend.REASON_MIN_SHARE).toBe(0.5);
    expect(recommend.MAX_REASON_GENRES).toBe(3);
    expect(recommend.POPULAR_MIN_SCORE).toBe(-0.25);
    expect(recommend.SCORE_DECIMALS).toBe(9);
  });

  it('takes the shapes the interface already has, without conversion', () => {
    // Copies of the interface's TitleDetail, FollowTarget and Progress (apps/ui/src/data/types, state/userStore.ts),
    // as far as they matter here.
    interface TitleDetail {
      readonly id: string;
      readonly kind: 'live-action' | 'animation';
      readonly code: string | null;
      readonly cast: readonly string[];
      readonly series: string | null;
      readonly studio: string | null;
      readonly director: string | null;
      readonly genres: readonly string[];
      readonly episodeCount: number | null;
    }
    interface FollowTarget {
      readonly kind: 'person' | 'series' | 'studio';
      readonly name: string;
      readonly contentKind?: 'live-action' | 'animation';
    }
    interface Progress {
      readonly titleId: string;
      readonly episodeId: string | null;
      readonly kind: 'live-action' | 'animation';
      readonly positionMs: number;
      readonly durationMs: number;
      readonly completed: boolean;
      readonly streamId: string | null;
      readonly updatedAt: number;
    }
    const details: readonly TitleDetail[] = [
      {
        id: 'JFX-188',
        kind: 'live-action',
        code: 'JFX-188',
        cast: ['演员甲'],
        series: '夜话系列',
        studio: '片商一',
        director: '导演乙',
        genres: ['剧情', '夜晚'],
        episodeCount: null,
      },
      {
        id: 'JFX-209',
        kind: 'live-action',
        code: 'JFX-209',
        cast: ['演员丙'],
        series: '夜话系列',
        studio: '片商一',
        director: '导演乙',
        genres: ['剧情', '夜晚', '访客'],
        episodeCount: null,
      },
      {
        id: 'ani-hoshikuzu',
        kind: 'animation',
        code: null,
        cast: [],
        series: null,
        studio: null,
        director: null,
        genres: [],
        episodeCount: 1,
      },
    ];
    const follows: readonly FollowTarget[] = [{ kind: 'series', name: '夜话系列', contentKind: 'live-action' }];
    const progress: Readonly<Record<string, Progress>> = {
      'JFX-188': {
        titleId: 'JFX-188',
        episodeId: null,
        kind: 'live-action',
        positionMs: 7_000_000,
        durationMs: 7_080_000,
        completed: true,
        streamId: null,
        updatedAt: 5,
      },
    };
    const titles: readonly TitleFeatures[] = details;
    const entries: Iterable<WatchEntry> = Object.values(progress);
    const { items } = createRecommender(titles).recommend({ ...classifyHistory(entries, 10), follows });
    expect(items.map((item) => [item.id, item.reason])).toEqual([
      ['JFX-209', { kind: 'followedSeries', name: '夜话系列' }],
    ]);
  });

  // The example of the README, on the catalogue of test/fixture.ts.
  const recommender = createRecommender(TITLES);
  const signals: Signals = {
    favourites: ['JFX-188'],
    finished: ['JFX-117'],
    inProgress: ['JFX-204'],
    hidden: ['JFX-260'],
    follows: [{ kind: 'person', name: '演员甲' }],
  };

  it('recommends as the README shows', () => {
    const { items, basis } = recommender.recommend(signals, { limit: 8, popularity: CHART });
    expect(basis).toBe('taste');
    const series = (name: string, titleId: string, signal: string, genres: string[]) => ({
      kind: 'sameSeries',
      series: name,
      source: { titleId, signal },
      also: [
        { kind: 'sameDirector', name: name === '夜话系列' ? '导演乙' : '导演丙' },
        { kind: 'sameStudio', name: '片商一' },
        { kind: 'sharedGenres', genres },
      ],
    });
    expect(items.map((item) => [item.id, item.reason])).toEqual([
      ['JFX-240', { kind: 'followedPerson', name: '演员甲' }],
      ['JFX-231', { kind: 'followedPerson', name: '演员甲' }],
      ['JFX-215', series('夜话系列', 'JFX-188', 'favourite', ['剧情', '夜晚'])],
      ['JFX-209', series('夜话系列', 'JFX-188', 'favourite', ['剧情', '夜晚'])],
      ['JFX-143', series('旅途系列', 'JFX-117', 'finished', ['旅行'])],
      ['JFX-150', series('旅途系列', 'JFX-117', 'finished', ['旅行'])],
      ['JFX-175', { kind: 'samePerson', name: '演员乙', source: { titleId: 'JFX-117', signal: 'finished' }, also: [] }],
      [
        'JFX-162',
        { kind: 'sharedGenres', genres: ['夜晚'], source: { titleId: 'JFX-188', signal: 'favourite' }, also: [] },
      ],
    ]);
    expect(items.map((item) => item.score.toFixed(2))).toEqual([
      '0.51',
      '0.37',
      '0.29',
      '0.26',
      '0.16',
      '0.16',
      '0.16',
      '0.05',
    ]);
  });

  it('recommends as the comment on createRecommender shows', () => {
    const { items, basis } = recommender.recommend(
      { favourites: ['JFX-188'], finished: ['JFX-117'], follows: [{ kind: 'person', name: '演员甲' }] },
      { popularity: CHART },
    );
    expect(basis).toBe('taste');
    expect([items[0]!.id, items[0]!.score.toFixed(2), items[0]!.reason]).toEqual([
      'JFX-240',
      '0.53',
      { kind: 'followedPerson', name: '演员甲' },
    ]);
    expect([items[2]!.id, items[2]!.score.toFixed(2)]).toEqual(['JFX-215', '0.31']);
    expect(items[2]!.reason).toMatchObject({ kind: 'sameSeries', series: '夜话系列', source: { titleId: 'JFX-188' } });
  });

  it('finds similar titles as the README shows', () => {
    const similar = recommender.similarTo('JFX-117', { limit: 3 });
    const series = [
      { kind: 'sameDirector', name: '导演丙' },
      { kind: 'sameStudio', name: '片商一' },
      { kind: 'sharedGenres', genres: ['旅行'] },
    ];
    expect(similar.map((item) => [item.id, item.score.toFixed(2), item.reason, item.also])).toEqual([
      ['JFX-143', '0.49', { kind: 'sameSeries', series: '旅途系列' }, series],
      ['JFX-150', '0.49', { kind: 'sameSeries', series: '旅途系列' }, series],
      ['JFX-175', '0.32', { kind: 'samePerson', name: '演员乙' }, []],
    ]);
  });

  it('explains a score as the README shows', () => {
    const breakdown = recommender.explain(signals, 'JFX-209')!;
    expect(breakdown.score.toFixed(2)).toBe('0.26');
    expect(breakdown.excluded).toBeNull();
    expect(breakdown.terms.map((term) => [term.field, term.name, term.contribution.toFixed(3)])).toEqual([
      ['series', '夜话系列', '0.089'],
      ['genre', '剧情', '0.057'],
      ['genre', '夜晚', '0.050'],
      ['director', '导演乙', '0.044'],
      ['studio', '片商一', '0.024'],
      ['person', '演员丙', '0.000'],
      ['genre', '访客', '0.000'],
    ]);
    const [first] = breakdown.terms;
    expect([first!.idf, first!.weight, first!.profile].map((value) => value.toFixed(2))).toEqual([
      '2.30',
      '0.42',
      '0.21',
    ]);
    expect(first!.sources.map((source) => [source.signal, source.titleId])).toEqual([['favourite', 'JFX-188']]);
    expect(first!.sources[0]!.contribution).toBeCloseTo(first!.contribution, 12);
    for (const term of breakdown.terms.slice(5)) {
      expect(term).toMatchObject({ profile: 0, contribution: 0, sources: [] });
    }
    const studio = breakdown.terms[4]!;
    expect(studio.sources.map((source) => [source.signal, source.titleId, source.contribution.toFixed(3)])).toEqual([
      ['favourite', 'JFX-188', '0.015'],
      ['finished', 'JFX-117', '0.008'],
    ]);
  });
});

import { createRecommender, type Reason } from '@jfox/recommend';
import { describe, expect, it } from 'vitest';
import { recommenderCache, similarityReason, tasteReason, toSignals } from './recommend';
import type { TitleRef } from './types';

const ref = (id: string): TitleRef => ({ id, code: id, name: { zh: id } });
const refOf = (id: string) => (id === 'gone' ? null : ref(id));
const source = (signal: 'favourite' | 'finished', titleId = 'JFX-117') => ({ titleId, signal });

describe('the library’s reasons, as the interface’s', () => {
  it('maps a reason for this viewer as the library’s README says', () => {
    const cases: Array<[Reason, unknown]> = [
      [
        { kind: 'followedPerson', name: '演员甲' },
        { kind: 'followedPerson', name: '演员甲' },
      ],
      [
        { kind: 'followedDirector', name: '导演乙' },
        { kind: 'followedDirector', name: '导演乙' },
      ],
      [
        { kind: 'followedGenre', name: '剧情' },
        { kind: 'followedGenre', name: '剧情' },
      ],
      [
        { kind: 'popular', rank: 3 },
        { kind: 'popular', rank: 3 },
      ],
      [
        { kind: 'sameSeries', series: '夜话系列', source: source('favourite', 'JFX-188'), also: [] },
        { kind: 'sameSeriesAsFavourite', ref: ref('JFX-188'), series: '夜话系列' },
      ],
      [
        {
          kind: 'sameSeries',
          series: '职场系列',
          source: source('finished'),
          also: [{ kind: 'sameDirector', name: '导演丙' }],
        },
        { kind: 'sameSeriesAndDirectorAsWatched', ref: ref('JFX-117') },
      ],
      [
        { kind: 'sameSeries', series: '职场系列', source: source('finished'), also: [] },
        { kind: 'sameSeries', series: '职场系列', source: { ref: ref('JFX-117'), signal: 'finished' } },
      ],
      [
        { kind: 'samePerson', name: '演员丁', source: source('finished'), also: [] },
        { kind: 'sameCast', name: '演员丁', source: { ref: ref('JFX-117'), signal: 'finished' } },
      ],
      [
        { kind: 'sameStudio', name: '片商二', source: source('finished'), also: [] },
        { kind: 'sameStudio', name: '片商二', source: { ref: ref('JFX-117'), signal: 'finished' } },
      ],
      [
        { kind: 'sharedGenres', genres: ['夜晚'], source: source('favourite', 'JFX-188'), also: [] },
        { kind: 'sharedGenres', ref: ref('JFX-188'), genres: ['夜晚'] },
      ],
    ];
    for (const [reason, expected] of cases) expect(tasteReason(reason, refOf), reason.kind).toEqual(expected);
  });

  it('drops a reason whose title the catalogue no longer has', () => {
    expect(
      tasteReason({ kind: 'samePerson', name: '演员丁', source: source('finished', 'gone'), also: [] }, refOf),
    ).toBeNull();
  });

  it('maps what two titles share for a title page, without the viewer', () => {
    expect(similarityReason({ kind: 'sameSeries', series: '夜话系列' })).toEqual({
      kind: 'sameSeries',
      series: '夜话系列',
    });
    expect(similarityReason({ kind: 'samePerson', name: '演员甲' })).toEqual({ kind: 'sameCast', name: '演员甲' });
    expect(similarityReason({ kind: 'sharedGenres', genres: ['夜晚'] })).toEqual({
      kind: 'sameGenres',
      genres: ['夜晚'],
    });
  });
});

describe('the device’s signals, as the library takes them', () => {
  it('maps watched to finished and keeps follows to their kind and name', () => {
    expect(
      toSignals({
        favourites: ['A'],
        follows: [{ kind: 'person', name: '演员甲', contentKind: 'live-action' }],
        watched: ['B'],
        inProgress: ['C'],
        abandoned: ['D'],
      }),
    ).toEqual({
      favourites: ['A'],
      finished: ['B'],
      inProgress: ['C'],
      abandoned: ['D'],
      hidden: [],
      follows: [{ kind: 'person', name: '演员甲' }],
    });
  });

  it('ranks with them: a hidden title and what is much like it stay out', () => {
    const titles = [
      { id: 'a', series: 'S', cast: ['P'] },
      { id: 'b', series: 'S', cast: ['P'] },
      { id: 'c', cast: ['Q'] },
    ];
    const ranked = createRecommender(titles).recommend(
      toSignals({ favourites: [], follows: [], watched: [], inProgress: [], hidden: ['a'] }),
      { popularity: ['b', 'c'] },
    );
    expect(ranked.items.map((item) => item.id)).toEqual(['c']);
  });
});

describe('the recommender cache', () => {
  it('builds one recommender per set and keeps it', () => {
    let built = 0;
    const cache = recommenderCache();
    const titles = () => {
      built++;
      return [{ id: 'a' }, { id: 'b' }];
    };
    const first = cache('live-action', titles);
    expect(cache('live-action', titles)).toBe(first);
    expect(cache('animation', titles)).not.toBe(first);
    expect(built).toBe(2);
    expect(first.size).toBe(2);
  });
});

import { createRecommender, type Reason } from '@jfox/recommend';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setLocale } from '../i18n';
import { setNames } from './names';
import { recommenderCache, similarityReason, tasteReason, toSignals } from './recommend';
import type { TitleRef, UserSignals } from './types';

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

describe('a recommender over titles that name one person in several ways', () => {
  const groups = [
    { kind: 'person', names: ['山田花子', 'Hanako Yamada'] },
    { kind: 'studio', names: ['片商一', 'Studio One'] },
  ] as const;
  const titles = [
    { id: 'A', cast: ['山田花子'], studio: '片商一', genres: ['剧情'] },
    { id: 'B', cast: ['Hanako Yamada', '佐藤'], studio: '片商二', genres: ['旅行'] },
    { id: 'C', cast: ['演员甲'], studio: 'Studio One', genres: ['Drama'] },
    { id: 'D', cast: ['演员乙'], studio: '片商二', genres: ['温泉'] },
  ];
  const cache = recommenderCache();
  const recommender = () => cache('live-action', () => titles);
  const following = (kind: 'person' | 'studio' | 'genre', name: string): UserSignals => ({
    favourites: [],
    follows: [{ kind, name }],
    watched: [],
    inProgress: [],
  });
  const recommended = (signals: UserSignals) =>
    recommender()
      .recommend(toSignals(signals))
      .items.map((item) => item.id)
      .sort();

  beforeEach(() => {
    setLocale('zh-CN');
    setNames(groups);
  });
  afterEach(() => setNames([]));

  it('gives the same for a follow under either name', () => {
    expect(recommended(following('person', '山田花子'))).toEqual(['A', 'B']);
    expect(recommended(following('person', 'Hanako Yamada'))).toEqual(['A', 'B']);
    expect(recommended(following('studio', 'Studio One'))).toEqual(['A', 'C']);
    expect(recommended(following('genre', 'drama'))).toEqual(['A', 'C']);
  });

  it('finds what titles have in common, and names it in the interface’s language', () => {
    const inCommon = (id: string) => {
      const similar = recommender()
        .similarTo('A')
        .find((other) => other.id === id);
      return similar && [similar.reason, ...similar.also];
    };
    expect(inCommon('B')).toEqual([{ kind: 'samePerson', name: '山田花子' }]);
    expect(inCommon('C')).toEqual([
      { kind: 'sharedGenres', genres: ['剧情'] },
      { kind: 'sameStudio', name: '片商一' },
    ]);
    expect(inCommon('D')).toBeUndefined();
    setLocale('en');
    expect(inCommon('B')).toEqual([{ kind: 'samePerson', name: 'Hanako Yamada' }]);
    const { items } = recommender().recommend(toSignals(following('person', '山田花子')));
    expect(items[0]!.reason).toEqual({ kind: 'followedPerson', name: 'Hanako Yamada' });
  });

  it('finds one director’s titles alike, whichever name they give', () => {
    setNames([{ kind: 'director', names: ['导演乙', 'Taro Yamada'] }]);
    const directed = ['导演乙', 'Taro Yamada', '导演甲'].map((director) => ({ id: director, director }));
    const similar = recommenderCache()('live-action', () => directed).similarTo('导演乙');
    expect(similar.map(({ id }) => id)).toEqual(['Taro Yamada']);
  });

  it('finds titles of one genre alike in every language, whether the table knows it or a source told', () => {
    setNames([{ kind: 'genre', names: ['红帽子', 'Red Hats'] }]);
    const genres = ['红帽子', 'Red Hats', '水着', 'Swimsuit'].map((genre) => ({ id: genre, genres: [genre] }));
    const like = (id: string) =>
      recommenderCache()('live-action', () => genres)
        .similarTo(id)
        .map((similar) => similar.id);
    for (const locale of ['zh-CN', 'en', 'es'] as const) {
      setLocale(locale);
      expect(like('红帽子')).toEqual(['Red Hats']);
      expect(like('Swimsuit')).toEqual(['水着']);
    }
  });

  it('is not the one built before a name became known', () => {
    setNames([]);
    const before = recommender();
    expect(before.similarTo('A').map((similar) => similar.id)).toEqual(['C']);
    expect(recommender()).toBe(before);
    setNames(groups);
    expect(recommender()).not.toBe(before);
    expect(
      recommender()
        .similarTo('A')
        .map((similar) => similar.id)
        .sort(),
    ).toEqual(['B', 'C']);
  });
});

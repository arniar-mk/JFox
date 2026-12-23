import { createRecommender, type TitleFeatures } from '@jfox/recommend';
import { afterEach, describe, expect, it } from 'vitest';
import { EMPTY_USER_STATE, isFollowing } from '../state/userStore';
import {
  followedReleases,
  rankForUser,
  similarTitles,
  subtitledFirst,
  titlesNamedBy,
  toRecommendations,
  type ReleaseFeatures,
} from './feed';
import { fixtureSummary } from './fixtures/catalog';
import { setNames } from './names';
import { recommenderCache } from './recommend';
import type { FollowTarget, TitleSummary, UserSignals } from './types';

const NOW = Date.UTC(2026, 11, 14, 12);
const nobody: UserSignals = { favourites: [], follows: [], watched: [], inProgress: [] };

const release = (id: string, releaseDate: string | null, more: Partial<ReleaseFeatures> = {}): ReleaseFeatures => ({
  id,
  cast: [],
  series: null,
  studio: null,
  director: null,
  releaseDate,
  ...more,
});

const summary = (id: string, subtitled: boolean): TitleSummary => ({
  ...fixtureSummary('JFX-204'),
  id,
  code: id,
  subtitles: subtitled ? fixtureSummary('JFX-204').subtitles : null,
});

const POOL: TitleFeatures[] = [
  { id: 'A-1', cast: ['甲'], series: '夜话', director: '导演一', studio: '片商一', genres: ['剧情'] },
  { id: 'A-2', cast: ['甲'], series: '夜话', director: '导演一', studio: '片商一', genres: ['剧情'] },
  { id: 'A-3', cast: ['甲', '乙'], series: '夜话', director: '导演二', studio: '片商一', genres: ['剧情'] },
  { id: 'B-1', cast: ['丙'], series: null, director: '导演三', studio: '片商二', genres: ['喜剧'] },
  { id: 'B-2', cast: ['丙'], series: null, director: '导演三', studio: '片商二', genres: ['喜剧'] },
];

describe('recommendations', () => {
  const recommender = createRecommender(POOL);

  it('gives nothing when the ranking rests on popularity alone', () => {
    expect(rankForUser(recommender, nobody, ['B-1', 'A-1'])).toEqual([]);
  });

  it('ranks for the user, and names the titles of their own the reasons rest on', () => {
    const ranked = rankForUser(recommender, { ...nobody, favourites: ['A-1'] }, []);
    expect(ranked.map((item) => item.id)).toContain('A-2');
    expect(ranked.map((item) => item.id)).not.toContain('A-1');
    expect(titlesNamedBy(ranked)).toEqual(['A-1']);
    const followed = rankForUser(recommender, { ...nobody, follows: [{ kind: 'person', name: '丙' }] }, []);
    expect(followed.map((item) => item.reason.kind)).toEqual(['followedPerson', 'followedPerson']);
    expect(titlesNamedBy(followed)).toEqual([]);
  });

  it('shows a ranking with its reasons, subtitled titles first, and leaves out what it cannot name', () => {
    const ranked = rankForUser(recommender, { ...nobody, favourites: ['A-1'] }, []);
    const summaries = new Map([
      ['A-1', summary('A-1', true)],
      ['A-2', summary('A-2', false)],
      ['A-3', summary('A-3', true)],
    ]);
    const shown = toRecommendations(ranked, (id) => summaries.get(id));
    expect(shown.map((entry) => entry.title.id)).toEqual(['A-3', 'A-2']);
    expect(shown[0]!.reason).toMatchObject({ ref: { id: 'A-1' } });
    // Without the favourite's summary, a reason that names it cannot be phrased.
    summaries.delete('A-1');
    expect(toRecommendations(ranked, (id) => summaries.get(id))).toEqual([]);
  });

  it('puts subtitled entries first and keeps the order within each', () => {
    const entries = ['a', 'b', 'c', 'd'].map((id, i) => ({ title: summary(id, i % 2 === 1) }));
    expect(subtitledFirst(entries).map((entry) => entry.title.id)).toEqual(['b', 'd', 'a', 'c']);
  });
});

describe('releases of what the user follows', () => {
  const person = (name: string, contentKind?: FollowTarget['contentKind']): FollowTarget => ({
    kind: 'person',
    name,
    ...(contentKind ? { contentKind } : {}),
  });
  const options = { kind: 'live-action', now: NOW, days: 90, hidden: [], limit: 20 } as const;
  /** Whether a title, new as it is, is a release of what is followed. */
  const isReleaseOf = (title: ReleaseFeatures, follow: FollowTarget) =>
    followedReleases([title], [follow], options).length === 1;

  it('matches a person in the cast or as director, a series, a studio, a director and a genre', () => {
    const title = release('X', '2026-12-01', {
      cast: ['甲'],
      director: '导演一',
      series: '夜话',
      studio: '片商一',
      genres: ['剧情'],
    });
    expect(isReleaseOf(title, { kind: 'person', name: '甲' })).toBe(true);
    expect(isReleaseOf(title, { kind: 'person', name: '导演一' })).toBe(true);
    expect(isReleaseOf(title, { kind: 'series', name: '夜话' })).toBe(true);
    expect(isReleaseOf(title, { kind: 'studio', name: '片商一' })).toBe(true);
    expect(isReleaseOf(title, { kind: 'director', name: '导演一' })).toBe(true);
    expect(isReleaseOf(title, { kind: 'genre', name: '剧情' })).toBe(true);
    expect(isReleaseOf(title, { kind: 'series', name: '甲' })).toBe(false);
    expect(isReleaseOf(title, { kind: 'studio', name: '导演一' })).toBe(false);
    expect(isReleaseOf(title, { kind: 'genre', name: '甲' })).toBe(false);
  });

  it('lists releases of the last 90 days up to today, newest first, each once with its first follow', () => {
    const pool = [
      release('OLD', '2026-09-14', { cast: ['甲'] }),
      release('EDGE', '2026-09-15', { cast: ['甲'] }),
      release('NEW', '2026-12-10', { cast: ['甲'], series: '夜话' }),
      release('TODAY', '2026-12-14', { series: '夜话' }),
      release('SOON', '2026-12-15', { cast: ['甲'] }),
      release('UNDATED', null, { cast: ['甲'] }),
      release('OTHER', '2026-12-12', { cast: ['乙'] }),
      release('TIE', '2026-12-10', { cast: ['甲'] }),
    ];
    const follows = [person('甲'), { kind: 'series', name: '夜话' } as const];
    expect(followedReleases(pool, follows, options).map((entry) => [entry.id, entry.follow.name])).toEqual([
      ['TODAY', '夜话'],
      ['NEW', '甲'],
      ['TIE', '甲'],
      ['EDGE', '甲'],
    ]);
  });

  it('leaves out hidden titles and follows of another content kind, and stops at the limit', () => {
    const pool = ['1', '2', '3', '4'].map((n) => release(`T-${n}`, `2026-12-0${n}`, { cast: ['甲'] }));
    expect(followedReleases(pool, [person('甲', 'animation')], options)).toEqual([]);
    expect(followedReleases(pool, [person('甲', 'live-action')], options)).toHaveLength(4);
    expect(followedReleases(pool, [person('甲')], { ...options, hidden: ['T-4'], limit: 2 })).toEqual([
      { id: 'T-3', follow: person('甲') },
      { id: 'T-2', follow: person('甲') },
    ]);
    expect(followedReleases(pool, [], options)).toEqual([]);
    expect(followedReleases(pool, [person('甲')], { ...options, limit: 0 })).toEqual([]);
  });

  describe('under several names', () => {
    afterEach(() => setNames([]));
    const groups = [
      { kind: 'person', names: ['山田花子', 'Hanako Yamada'] },
      { kind: 'studio', names: ['片商一', 'Studio One'] },
    ] as const;

    it('matches any name of what is followed, of its own kind', () => {
      const title = release('X', '2026-12-01', { cast: ['Hanako Yamada'], studio: 'Studio One', genres: ['剧情'] });
      expect(isReleaseOf(title, person('山田花子'))).toBe(false);
      setNames(groups);
      expect(isReleaseOf(title, person('山田花子'))).toBe(true);
      expect(isReleaseOf(title, person('佐藤'))).toBe(false);
      expect(isReleaseOf(title, { kind: 'studio', name: '片商一' })).toBe(true);
      expect(isReleaseOf(title, { kind: 'genre', name: 'Drama' })).toBe(true);
      expect(isReleaseOf(title, { kind: 'director', name: '山田花子' })).toBe(false);
    });

    it('goes by the name before the brackets, as recommendations and the follow button do', () => {
      const label = '山田花子（山田はな）';
      const title = release('X', '2026-12-01', { cast: [label] });
      const counts = (name: string) => [
        isReleaseOf(title, person(name)),
        rankForUser(
          recommenderCache()('live-action', () => [title]),
          { ...nobody, follows: [person(name)] },
          [],
        ).length === 1,
        isFollowing({ ...EMPTY_USER_STATE, follows: [person(name)] }, person(label)),
      ];
      expect(counts('山田花子')).toEqual([true, true, true]);
      // The name in them may be somebody else's: whose it is, the backend says.
      expect(counts('山田はな')).toEqual([false, false, false]);
      setNames([{ kind: 'person', names: ['山田花子', '山田はな'] }]);
      expect(counts('山田はな')).toEqual([true, true, true]);
    });

    it('lists a release once for two follows of one person, under the first', () => {
      setNames(groups);
      const pool = [
        release('ONE', '2026-12-03', { cast: ['山田花子'] }),
        release('TWO', '2026-12-02', { cast: ['Hanako Yamada'] }),
        release('OTHER', '2026-12-01', { cast: ['佐藤'] }),
      ];
      const follows = [person('Hanako Yamada'), person('佐藤'), person('山田花子')];
      expect(followedReleases(pool, follows, options)).toEqual([
        { id: 'ONE', follow: person('Hanako Yamada') },
        { id: 'TWO', follow: person('Hanako Yamada') },
        { id: 'OTHER', follow: person('佐藤') },
      ]);
    });
  });
});

describe('similar titles', () => {
  const recommender = createRecommender(POOL);

  it('lists what is most like a title with what they share, never the title itself or a hidden one', () => {
    const similar = similarTitles(recommender, 'A-1', []);
    expect(similar[0]).toEqual({ id: 'A-2', reason: { kind: 'sameSeries', series: '夜话' } });
    expect(similar.map((s) => s.id)).not.toContain('A-1');
    expect(similarTitles(recommender, 'A-1', ['A-2']).map((s) => s.id)).not.toContain('A-2');
    expect(similar.length).toBeLessThanOrEqual(6);
  });

  it('has nothing for a title the pool does not hold', () => {
    expect(similarTitles(recommender, 'nope', [])).toEqual([]);
  });
});

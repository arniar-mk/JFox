import { describe, expect, it } from 'vitest';
import { POPULAR_MIN_SCORE, createRecommender, type Recommendation, type Signals } from '../src/index';
import { CHART, IDS, TITLES } from './fixture';
import { makeCatalogue } from './helpers';

const recommender = createRecommender(TITLES);
const ids = (items: readonly Recommendation[]) => items.map((item) => item.id);
const popular = (rank: number) => ({ kind: 'popular', rank });

describe('cold start', () => {
  it('gives a new user the popularity ranking, in its order, with each rank', () => {
    const { items, basis } = recommender.recommend({}, { popularity: CHART });
    expect(basis).toBe('popularity');
    expect(items).toEqual(CHART.map((id, n) => ({ id, score: 0, reason: popular(n + 1) })));
  });

  it('gives a new user nothing when there is no ranking either', () => {
    expect(recommender.recommend({})).toEqual({ items: [], basis: 'popularity' });
    expect(recommender.recommend({}, { popularity: [] })).toEqual({ items: [], basis: 'popularity' });
    expect(recommender.recommend({ follows: [], favourites: [], finished: [] })).toEqual({
      items: [],
      basis: 'popularity',
    });
  });

  it('goes by follows first, then by popularity, when no title is known to be liked', () => {
    const signals: Signals = { follows: [{ kind: 'person', name: '演员甲' }] };
    const { items, basis } = recommender.recommend(signals, { popularity: CHART });
    expect(basis).toBe('follows');
    // Three titles with the performer; two are in the chart and come out of it.
    expect(items.slice(0, 3).map((item) => item.reason)).toEqual([
      { kind: 'followedPerson', name: '演员甲' },
      { kind: 'followedPerson', name: '演员甲' },
      { kind: 'followedPerson', name: '演员甲' },
    ]);
    expect(ids(items.slice(0, 3)).sort()).toEqual(['JFX-188', 'JFX-231', 'JFX-240']);
    expect(items.slice(3)).toEqual([
      { id: 'JFX-209', score: 0, reason: popular(1) },
      { id: 'JFX-117', score: 0, reason: popular(2) },
      { id: 'JFX-143', score: 0, reason: popular(5) },
      { id: 'JFX-281', score: 0, reason: popular(6) },
      { id: 'JFX-260', score: 0, reason: popular(7) },
    ]);
  });

  it('goes by follows alone when there is no ranking', () => {
    const { items, basis } = recommender.recommend({ follows: [{ kind: 'series', name: '旅途系列' }] });
    expect(basis).toBe('follows');
    expect(ids(items).sort()).toEqual(['JFX-117', 'JFX-143', 'JFX-150']);
  });

  it('orders followed titles of equal score by popularity', () => {
    const signals: Signals = { follows: [{ kind: 'series', name: '旅途系列' }] };
    const plain = recommender.recommend(signals).items;
    // JFX-143 and JFX-150 are alike to the profile.
    expect(plain.find((item) => item.id === 'JFX-143')!.score).toBe(plain.find((item) => item.id === 'JFX-150')!.score);
    const order = (popularity: string[]) =>
      ids(recommender.recommend(signals, { popularity }).items).filter((id) => id === 'JFX-143' || id === 'JFX-150');
    expect(order(['JFX-150', 'JFX-143'])).toEqual(['JFX-150', 'JFX-143']);
    expect(order(['JFX-143', 'JFX-150'])).toEqual(['JFX-143', 'JFX-150']);
  });

  it('treats a follow of something the catalogue does not have as no follow', () => {
    const signals: Signals = {
      follows: [
        { kind: 'person', name: '没有这个人' },
        { kind: 'series', name: '演员甲' },
        { kind: 'person', name: '' },
      ],
    };
    expect(recommender.recommend(signals, { popularity: CHART })).toEqual(
      recommender.recommend({}, { popularity: CHART }),
    );
  });

  it('treats signals about unknown titles as no signals', () => {
    const signals: Signals = { favourites: ['JFX-900'], finished: ['JFX-901'], hidden: ['JFX-902'] };
    expect(recommender.recommend(signals, { popularity: CHART })).toEqual(
      recommender.recommend({}, { popularity: CHART }),
    );
  });

  it('keeps what a new user is watching out of the ranking and learns nothing from it', () => {
    const { items, basis } = recommender.recommend({ inProgress: ['JFX-209', 'JFX-231'] }, { popularity: CHART });
    expect(basis).toBe('popularity');
    expect(ids(items)).toEqual(['JFX-117', 'JFX-188', 'JFX-143', 'JFX-281', 'JFX-260']);
    expect(items.map((item) => item.reason)).toEqual([popular(2), popular(3), popular(5), popular(6), popular(7)]);
    expect(items.every((item) => item.score === 0)).toBe(true);
  });

  it('puts last, among the popular, what resembles a title a new user hid or abandoned', () => {
    for (const signals of [{ hidden: ['JFX-204'] }, { abandoned: ['JFX-204'] }] as Signals[]) {
      const { items, basis } = recommender.recommend(signals, { popularity: [...CHART, 'JFX-162', 'JFX-204'] });
      expect(basis).toBe('popularity');
      // JFX-209, JFX-188 and JFX-231 share a genre with it: last. JFX-162 shares all three: not at all.
      expect(ids(items)).toEqual(['JFX-117', 'JFX-143', 'JFX-281', 'JFX-260', 'JFX-209', 'JFX-188', 'JFX-231']);
      expect(items.slice(0, 4).every((item) => item.score === 0)).toBe(true);
      expect(items.slice(4).every((item) => item.score < 0 && item.score >= POPULAR_MIN_SCORE)).toBe(true);
      expect(items.every((item) => item.reason.kind === 'popular')).toBe(true);
      expect(items[4]!.reason).toEqual(popular(1));
      expect(recommender.explain(signals, 'JFX-162')!.score).toBeLessThan(POPULAR_MIN_SCORE);
    }
  });

  it('leaves out of the ranking what shares a performer or a series with the one title a new user hid', () => {
    for (const signals of [{ hidden: ['JFX-117'] }, { abandoned: ['JFX-117'] }] as Signals[]) {
      const { items } = recommender.recommend(signals, { popularity: ['JFX-143', 'JFX-175', 'JFX-251', 'JFX-240'] });
      // JFX-143 is of its series and JFX-175 has its performer; JFX-251 shares only the director, JFX-240 nothing.
      expect(items.map((item) => [item.id, item.score.toFixed(2)])).toEqual([
        ['JFX-240', '0.00'],
        ['JFX-251', '-0.10'],
      ]);
    }
  });

  it('keeps a ranked title that scores exactly the floor', () => {
    // Five titles, a genre for each pair of them: any two share one genre of four, a cosine of exactly 1/4.
    const genres = ['剧情', '夜晚', '都市', '旅行', '职场', '日常', '悬疑', '喜剧', '家庭', '夏天'];
    const pairs = [0, 1, 2, 3, 4].flatMap((a) => [0, 1, 2, 3, 4].filter((b) => b > a).map((b) => [a, b]));
    const local = createRecommender(
      [0, 1, 2, 3, 4].map((n) => ({
        id: `JFX-00${n}`,
        genres: pairs.flatMap(([a, b], k) => (a === n || b === n ? [genres[k]!] : [])),
      })),
    );
    const { items } = local.recommend({ hidden: ['JFX-000'] }, { popularity: ['JFX-001', 'JFX-002'] });
    expect(items.map((item) => [item.id, item.score])).toEqual([
      ['JFX-001', POPULAR_MIN_SCORE],
      ['JFX-002', POPULAR_MIN_SCORE],
    ]);
  });

  it('orders the popular titles the profile is against by how much it is, the least first', () => {
    // JFX-231 is the most popular of the three and the most like the hidden title.
    const scores = ['JFX-209', 'JFX-188', 'JFX-231'].map(
      (id) => recommender.explain({ hidden: ['JFX-204'] }, id)!.score,
    );
    expect(scores[0]).toBeGreaterThan(scores[1]!);
    expect(scores[1]).toBeGreaterThan(scores[2]!);
    const { items } = recommender.recommend(
      { hidden: ['JFX-204'] },
      { popularity: ['JFX-231', 'JFX-188', 'JFX-209', 'JFX-117'] },
    );
    expect(items).toEqual([
      { id: 'JFX-117', score: 0, reason: popular(4) },
      { id: 'JFX-209', score: scores[0], reason: popular(3) },
      { id: 'JFX-188', score: scores[1], reason: popular(2) },
      { id: 'JFX-231', score: scores[2], reason: popular(1) },
    ]);
  });

  it('never leads with a title just like the one a new user abandoned', () => {
    // Twenty titles of one series, one performer and one genre; twenty others, half of them of that genre.
    const pad = (n: number) => String(n).padStart(2, '0');
    const local = createRecommender([
      ...Array.from({ length: 20 }, (_, n) => ({
        id: `JFX-1${pad(n)}`,
        series: '夜话系列',
        cast: ['演员甲'],
        genres: ['剧情'],
      })),
      ...Array.from({ length: 20 }, (_, n) => ({
        id: `JFX-2${pad(n)}`,
        cast: [`演员${pad(n)}`],
        genres: n % 2 === 0 ? ['剧情', '旅行'] : ['旅行'],
      })),
    ]);
    for (const signals of [{ abandoned: ['JFX-100'] }, { hidden: ['JFX-100'] }] as Signals[]) {
      // JFX-101 is everything the abandoned title is.
      expect(local.explain(signals, 'JFX-101')!.score).toBe(-1);
      const { items, basis } = local.recommend(signals, { popularity: ['JFX-101', 'JFX-200'] });
      expect(basis).toBe('popularity');
      expect(ids(items)).toEqual(['JFX-200']);
      expect(items[0]!.score).toBeLessThan(0);
      // With something the profile has nothing against, that comes first.
      expect(local.recommend(signals, { popularity: ['JFX-101', 'JFX-200', 'JFX-201'] }).items).toEqual([
        { id: 'JFX-201', score: 0, reason: popular(3) },
        { id: 'JFX-200', score: items[0]!.score, reason: popular(2) },
      ]);
    }
  });

  it('recommends nothing personal from signals that only speak against', () => {
    const { items } = recommender.recommend({ hidden: ['JFX-204'], abandoned: ['JFX-188'] }, { limit: Infinity });
    expect(items).toEqual([]);
  });

  it('falls back to popularity when the one liked title resembles nothing, and says so', () => {
    const titles = [
      { id: 'JFX-001', cast: ['演员甲'], genres: ['夜晚'] },
      { id: 'JFX-002', cast: ['演员乙'], genres: ['旅行'] },
      { id: 'JFX-003', cast: ['演员丙'], genres: ['职场'] },
    ];
    const local = createRecommender(titles);
    const { items, basis } = local.recommend(
      { favourites: ['JFX-001'] },
      { popularity: ['JFX-003', 'JFX-001', 'JFX-002'] },
    );
    // Something is known, but it leads nowhere: the list is the popularity ranking, and the basis says that.
    expect(basis).toBe('popularity');
    expect(items).toEqual([
      { id: 'JFX-003', score: 0, reason: popular(1) },
      { id: 'JFX-002', score: 0, reason: popular(3) },
    ]);
  });

  it('does not call a list of popular titles a list of taste', () => {
    // Ten titles nothing is known of: a favourite among them says nothing about the others.
    const local = createRecommender(Array.from({ length: 10 }, (_, n) => ({ id: `JFX-00${n}` })));
    const { items, basis } = local.recommend({ favourites: ['JFX-000'] }, { popularity: ['JFX-001', 'JFX-002'] });
    expect(items).toEqual([
      { id: 'JFX-001', score: 0, reason: popular(1) },
      { id: 'JFX-002', score: 0, reason: popular(2) },
    ]);
    expect(basis).toBe('popularity');
    expect(local.recommend({ favourites: ['JFX-000'] })).toEqual({ items: [], basis: 'popularity' });
  });

  it('says the list rests on follows when the liked titles lead nowhere and a follow does', () => {
    // JFX-281 is a favourite nothing is known of.
    const signals: Signals = { favourites: ['JFX-281'], follows: [{ kind: 'person', name: '演员甲' }] };
    const { items, basis } = recommender.recommend(signals, { popularity: CHART });
    expect(items.slice(0, 3).every((item) => item.reason.kind === 'followedPerson')).toBe(true);
    expect(items.slice(3).every((item) => item.reason.kind === 'popular')).toBe(true);
    expect(basis).toBe('follows');
  });

  it('describes the items it returns: a list cut short by the limit has the basis of what is left', () => {
    const signals: Signals = { favourites: ['JFX-188'], follows: [{ kind: 'person', name: '演员甲' }] };
    const full = recommender.recommend(signals, { popularity: CHART });
    // The two titles of the followed performer lead, then the series of the favourite.
    expect(full.items.slice(0, 3).map((item) => item.reason.kind)).toEqual([
      'followedPerson',
      'followedPerson',
      'sameSeries',
    ]);
    expect(full.basis).toBe('taste');
    expect(recommender.recommend(signals, { popularity: CHART, limit: 3 }).basis).toBe('taste');
    expect(recommender.recommend(signals, { popularity: CHART, limit: 2 }).basis).toBe('follows');
    expect(recommender.recommend(signals, { popularity: CHART, limit: 0 })).toEqual({ items: [], basis: 'popularity' });
  });

  it('fills a short personal list from the ranking without repeating a title', () => {
    const signals: Signals = { favourites: ['JFX-295'] };
    const { items, basis } = recommender.recommend(signals, { popularity: ['JFX-296', ...CHART] });
    expect(basis).toBe('taste');
    // Two titles resemble the favourite; one of them is also the most popular.
    expect(ids(items)).toEqual(['JFX-296', 'JFX-290', ...CHART]);
    expect(items[0]!.reason).toMatchObject({ kind: 'samePerson', name: '演员丑' });
    expect(items[1]!.reason).toMatchObject({ kind: 'sharedGenres', genres: ['音乐'] });
    expect(items[2]!.reason).toEqual(popular(2));
  });

  it('reads a ranking with repeats and unknown ids: a rank is the place in the list as given', () => {
    const popularity = ['JFX-209', 'JFX-999', 'JFX-209', 'JFX-117', 'JFX-998', 'JFX-117', 'JFX-143'];
    expect(recommender.recommend({}, { popularity }).items).toEqual([
      { id: 'JFX-209', score: 0, reason: popular(1) },
      { id: 'JFX-117', score: 0, reason: popular(3) },
      { id: 'JFX-143', score: 0, reason: popular(5) },
    ]);
  });

  it('returns nothing when everything there is has been seen or hidden', () => {
    const signals: Signals = { finished: IDS.slice(0, 10), hidden: IDS.slice(10) };
    expect(recommender.recommend(signals, { popularity: IDS, limit: Infinity }).items).toEqual([]);
  });

  it('moves from popularity to follows to taste as the device learns', () => {
    const catalogue = makeCatalogue(21, 600);
    const big = createRecommender(catalogue.titles);
    const options = { popularity: catalogue.popularity };
    const person = catalogue.titles.find((title) => (title.cast ?? []).length > 0)!.cast![0]!;
    const liked = catalogue.titles.find((title) => title.series != null)!;

    const day0 = big.recommend({}, options);
    expect(day0.basis).toBe('popularity');
    expect(ids(day0.items)).toEqual(catalogue.popularity.slice(0, 20));

    const day1 = big.recommend({ follows: [{ kind: 'person', name: person }] }, options);
    expect(day1.basis).toBe('follows');
    expect(day1.items[0]!.reason).toEqual({ kind: 'followedPerson', name: person });
    expect(day1.items).toHaveLength(20);

    const day2 = big.recommend({ follows: [{ kind: 'person', name: person }], finished: [liked.id] }, options);
    expect(day2.basis).toBe('taste');
    expect(day2.items.some((item) => 'source' in item.reason && item.reason.source.titleId === liked.id)).toBe(true);
    expect(ids(day2.items)).not.toContain(liked.id);
  });
});

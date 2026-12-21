import { describe, expect, it } from 'vitest';
import {
  createRecommender,
  type Follow,
  type RecommendOptions,
  type Signals,
  type SimilarOptions,
  type TitleFeatures,
} from '../src/index';
import { CHART, IDS, TITLES } from './fixture';
import { createRng, makeCatalogue, makeSignals } from './helpers';

/*
 * Input nobody should send and somebody will: state read back from disk after
 * a schema change, a catalogue with holes, names chosen to collide.
 */

const ids = (items: ReadonlyArray<{ readonly id: string }>) => items.map((item) => item.id);

describe('hostile catalogues', () => {
  it('works on an empty catalogue', () => {
    const empty = createRecommender([]);
    expect(empty.size).toBe(0);
    expect(empty.recommend({ favourites: ['JFX-188'], follows: [{ kind: 'person', name: '演员甲' }] })).toEqual({
      items: [],
      basis: 'popularity',
    });
    expect(empty.recommend({}, { popularity: CHART })).toEqual({ items: [], basis: 'popularity' });
    expect(empty.explain({}, 'JFX-188')).toBeNull();
  });

  it('works on a catalogue of one title', () => {
    const one = createRecommender([{ id: 'JFX-001', cast: ['演员甲'], genres: ['夜晚'] }]);
    expect(one.recommend({ favourites: ['JFX-001'] }, { popularity: ['JFX-001'] }).items).toEqual([]);
    expect(one.recommend({}, { popularity: ['JFX-001'] }).items).toEqual([
      { id: 'JFX-001', score: 0, reason: { kind: 'popular', rank: 1 } },
    ]);
    expect(one.recommend({ follows: [{ kind: 'person', name: '演员甲' }] }).items).toEqual([
      { id: 'JFX-001', score: expect.any(Number), reason: { kind: 'followedPerson', name: '演员甲' } },
    ]);
    expect(one.similarTo('JFX-001')).toEqual([]);
  });

  it('treats ids and names that look like object members as plain text', () => {
    const odd = ['__proto__', 'constructor', 'toString', 'hasOwnProperty', 'valueOf', ''];
    const titles: TitleFeatures[] = odd.map((id, n) => ({
      id,
      series: n % 2 === 0 ? '__proto__' : 'constructor',
      cast: ['toString'],
      studio: 'hasOwnProperty',
      genres: ['valueOf', `题材${n}`],
    }));
    const recommender = createRecommender(titles);
    expect(recommender.size).toBe(odd.length);
    const { items } = recommender.recommend({ favourites: ['__proto__'] }, { limit: Infinity, diversity: false });
    expect(ids(items).sort()).toEqual(odd.filter((id) => id !== '__proto__').sort());
    // The two others of its series lead.
    expect(ids(items).slice(0, 2).sort()).toEqual(['toString', 'valueOf']);
    expect(items[0]!.reason).toMatchObject({
      kind: 'sameSeries',
      series: '__proto__',
      source: { titleId: '__proto__' },
    });
    expect(recommender.explain({ hidden: ['constructor'] }, '')!.excluded).toBeNull();
    expect(recommender.explain({ hidden: [''] }, '')!.excluded).toBe('hidden');
    expect(ids(recommender.similarTo('constructor', { limit: Infinity })).sort()).toEqual(
      odd.filter((id) => id !== 'constructor').sort(),
    );
  });

  it('keeps one name in two fields apart', () => {
    const titles: TitleFeatures[] = [
      { id: 'JFX-001', series: '甲' },
      { id: 'JFX-002', cast: ['甲'] },
      { id: 'JFX-003', director: '甲' },
      { id: 'JFX-004', studio: '甲' },
      { id: 'JFX-005', genres: ['甲'] },
      // Names that begin like the code of another field.
      { id: 'JFX-006', series: 'b甲' },
      { id: 'JFX-007', cast: ['a甲', 'series:甲', 'person\n甲'] },
    ];
    const recommender = createRecommender(titles);
    for (const title of titles) expect(recommender.similarTo(title.id)).toEqual([]);
    const follow = (kind: Follow['kind']) => ids(recommender.recommend({ follows: [{ kind, name: '甲' }] }).items);
    expect(follow('series')).toEqual(['JFX-001']);
    expect(follow('person')).toEqual(['JFX-002']);
    expect(follow('director')).toEqual(['JFX-003']);
    expect(follow('studio')).toEqual(['JFX-004']);
    expect(follow('genre')).toEqual(['JFX-005']);
  });

  it('survives fields of the wrong type', () => {
    const broken = [
      { id: 'JFX-001', cast: '演员甲', genres: 7, series: ['夜话系列'], studio: {}, director: 3 },
      { id: 'JFX-002', cast: [null, undefined, 4, {}, ['演员甲'], '演员甲'], genres: [true, '夜晚'] },
      { id: 'JFX-003', cast: ['演员甲'], genres: ['夜晚'] },
      { id: 404, cast: ['演员甲'] },
      { cast: ['演员甲'] },
      null,
      undefined,
      'JFX-004',
    ] as unknown as TitleFeatures[];
    const recommender = createRecommender(broken);
    // Three entries have a usable id; the first of them has nothing usable besides.
    expect(recommender.size).toBe(3);
    expect(recommender.explain({}, 'JFX-001')!.terms).toEqual([]);
    expect(ids(recommender.similarTo('JFX-003'))).toEqual(['JFX-002']);
    expect(recommender.similarTo('JFX-003')[0]!.score).toBe(1);
    expect(createRecommender(null as unknown as TitleFeatures[]).size).toBe(0);
    expect(createRecommender('JFX-001' as unknown as TitleFeatures[]).size).toBe(0);
  });

  it('handles a title with hundreds of names', () => {
    const crowd = Array.from({ length: 600 }, (_, n) => `演员${n}`);
    const recommender = createRecommender([
      { id: 'JFX-001', cast: crowd, genres: crowd },
      { id: 'JFX-002', cast: [...crowd, ...crowd] },
      { id: 'JFX-003', cast: ['演员7'] },
      { id: 'JFX-004', cast: ['别人'] },
    ]);
    const breakdown = recommender.explain({}, 'JFX-002')!;
    expect(breakdown.terms).toHaveLength(600);
    expect(breakdown.terms.reduce((sum, term) => sum + term.weight ** 2, 0)).toBeCloseTo(1, 10);
    const { items } = recommender.recommend({ favourites: ['JFX-003'] });
    expect(ids(items)).toEqual(['JFX-002', 'JFX-001']);
    expect(items[0]!.reason).toMatchObject({ kind: 'samePerson', name: '演员7' });
  });

  it('ranks a catalogue of identical titles by popularity, then id, and relaxes the caps', () => {
    const titles = Array.from({ length: 30 }, (_, n) => ({
      id: `JFX-${String(n).padStart(3, '0')}`,
      series: '夜话系列',
      cast: ['演员甲'],
      genres: ['夜晚'],
    }));
    const recommender = createRecommender(titles);
    const { items } = recommender.recommend(
      { favourites: ['JFX-000'] },
      { popularity: ['JFX-020', 'JFX-010'], limit: Infinity },
    );
    expect(new Set(items.map((item) => item.score))).toEqual(new Set([1]));
    expect(ids(items).slice(0, 4)).toEqual(['JFX-020', 'JFX-010', 'JFX-001', 'JFX-002']);
    expect(items).toHaveLength(29);
    expect(recommender.similarTo('JFX-000', { limit: 3 }).map((item) => [item.id, item.score])).toEqual([
      ['JFX-001', 1],
      ['JFX-002', 1],
      ['JFX-003', 1],
    ]);
  });

  it('compares ids and names by code unit, whatever the locale', () => {
    // Upper case before lower case, an astral character by its surrogates: not what a locale would do.
    const titles = ['b', 'B', 'a', 'A', 'ä', '𠮷', '吉', '10', '9'].map((id) => ({ id, cast: ['演员甲'] }));
    const recommender = createRecommender(titles);
    const { items } = recommender.recommend({ follows: [{ kind: 'person', name: '演员甲' }] }, { diversity: false });
    expect(ids(items)).toEqual(['10', '9', 'A', 'B', 'a', 'b', 'ä', '吉', '𠮷']);
    expect(ids(recommender.similarTo('吉', { limit: Infinity }))).toEqual(['10', '9', 'A', 'B', 'a', 'b', 'ä', '𠮷']);
  });

  it('keeps ids apart that differ only in case or spacing', () => {
    const recommender = createRecommender([
      { id: 'JFX-1', genres: ['夜晚'] },
      { id: 'jfx-1', genres: ['夜晚'] },
      { id: ' JFX-1', genres: ['夜晚'] },
    ]);
    expect(recommender.size).toBe(3);
    expect(ids(recommender.recommend({ finished: ['JFX-1'] }).items)).toEqual([' JFX-1', 'jfx-1']);
  });
});

describe('hostile signals and options', () => {
  const recommender = createRecommender(TITLES);
  const signals: Signals = {
    favourites: ['JFX-188'],
    finished: ['JFX-117'],
    follows: [{ kind: 'person', name: '演员甲' }],
  };
  const expected = recommender.recommend(signals, { popularity: CHART });

  it('reads missing, null and malformed lists as empty', () => {
    const holes = { ...signals, abandoned: null, hidden: undefined, inProgress: 'JFX-209' } as unknown as Signals;
    expect(recommender.recommend(holes, { popularity: CHART })).toEqual(expected);
    expect(recommender.recommend(null as unknown as Signals, { popularity: CHART })).toEqual(
      recommender.recommend({}, { popularity: CHART }),
    );
    expect(recommender.recommend(signals, { popularity: 'JFX-209' as unknown as string[] }).items).toEqual(
      recommender.recommend(signals).items,
    );
    expect(recommender.recommend(signals, null as unknown as RecommendOptions)).toEqual(recommender.recommend(signals));
    expect(recommender.similarTo('JFX-188', null as unknown as SimilarOptions)).toEqual(
      recommender.similarTo('JFX-188'),
    );
    expect(recommender.explain(null as unknown as Signals, 'JFX-188')!.score).toBe(0);
  });

  it('ignores entries that are not ids or not follows', () => {
    const noisy = {
      favourites: ['JFX-188', 7, null, {}, ['JFX-209']],
      finished: ['JFX-117', undefined, NaN],
      follows: [
        { kind: 'person', name: '演员甲' },
        { kind: 'unknown', name: '夜晚' },
        { kind: 'title', name: 'JFX-209' },
        { kind: 'constructor', name: '演员乙' },
        { kind: '__proto__', name: '演员乙' },
        { kind: 'toString', name: '夜话系列' },
        { kind: 'person' },
        { kind: 'person', name: 42 },
        { name: '演员乙' },
        null,
        'person:演员乙',
      ],
    } as unknown as Signals;
    expect(recommender.recommend(noisy, { popularity: CHART })).toEqual(expected);
  });

  it('gives the same answer for a title named in every list at once: it is hidden', () => {
    const everywhere: Signals = {
      favourites: ['JFX-204'],
      finished: ['JFX-204'],
      abandoned: ['JFX-204'],
      inProgress: ['JFX-204'],
      hidden: ['JFX-204'],
    };
    expect(recommender.explain(everywhere, 'JFX-204')!.excluded).toBe('hidden');
    expect(recommender.recommend(everywhere, { popularity: IDS, limit: Infinity })).toEqual(
      recommender.recommend({ hidden: ['JFX-204'] }, { popularity: IDS, limit: Infinity }),
    );
  });

  it('scores nothing when what the user likes and what they reject cancel exactly', () => {
    // The same title weighed +2 and -2: abandoned made as heavy as finished is light.
    const cancelled = recommender.recommend(
      { finished: ['JFX-188'], abandoned: ['JFX-188'] },
      { signalWeights: { abandoned: -2 }, popularity: CHART },
    );
    expect(cancelled.items.every((item) => item.reason.kind === 'popular' && item.score === 0)).toBe(true);
    expect(cancelled.basis).toBe('popularity');
    expect(ids(cancelled.items)).toEqual(CHART.filter((id) => id !== 'JFX-188'));
  });

  it('does not return a negative zero', () => {
    const { items } = recommender.recommend({ hidden: ['JFX-204'] }, { popularity: IDS, limit: Infinity });
    for (const item of items) expect(Object.is(item.score, -0)).toBe(false);

    // A title pulled one way by a favourite and the other way by a hidden title, almost exactly as hard.
    const local = createRecommender([
      { id: 'JFX-001', cast: ['演员甲'], genres: ['夜晚'] },
      { id: 'JFX-002', cast: ['演员乙'], genres: ['旅行'] },
      { id: 'JFX-003', cast: ['演员甲', '演员乙'] },
      { id: 'JFX-004', genres: ['夜晚', '旅行', '职场'] },
    ]);
    const component = (id: string, name: string) =>
      local.explain({}, id)!.terms.find((term) => term.name === name)!.weight;
    const pull = component('JFX-001', '演员甲') * component('JFX-003', '演员甲');
    const push = component('JFX-002', '演员乙') * component('JFX-003', '演员乙');
    // The favourite a hair too light to make up for the hidden title.
    const signalWeights = { favourite: ((2 * push) / pull) * (1 - 1e-11), hidden: -2 };
    const tipped: Signals = { favourites: ['JFX-001'], hidden: ['JFX-002'] };
    const breakdown = local.explain(tipped, 'JFX-003', { signalWeights })!;
    const sum = breakdown.terms.reduce((total, term) => total + term.contribution, 0);
    expect(sum).toBeLessThan(0);
    expect(sum).toBeGreaterThan(-1e-10);
    expect(Object.is(breakdown.score, 0)).toBe(true);
    const listed = local.recommend(tipped, { signalWeights, popularity: ['JFX-003'] }).items;
    expect(listed.map((item) => [item.id, item.reason.kind])).toEqual([['JFX-003', 'popular']]);
    expect(Object.is(listed[0]!.score, 0)).toBe(true);
  });

  it('is not slowed or confused by thousands of ids it has never heard of', () => {
    const junk = Array.from({ length: 20_000 }, (_, n) => `XX-${n}`);
    const flooded: Signals = {
      favourites: [...junk, 'JFX-188'],
      finished: ['JFX-117', ...junk],
      hidden: junk,
      abandoned: junk,
      inProgress: junk,
      follows: [...junk.slice(0, 2000).map((name) => ({ kind: 'person' as const, name })), ...signals.follows!],
    };
    expect(recommender.recommend(flooded, { popularity: [...junk, ...CHART] }).items.map((item) => item.id)).toEqual(
      ids(expected.items),
    );
  });

  it('leaves frozen input alone', () => {
    const frozen = Object.freeze(
      TITLES.map((title) =>
        Object.freeze({
          ...title,
          cast: Object.freeze([...(title.cast ?? [])]),
          genres: Object.freeze([...(title.genres ?? [])]),
        }),
      ),
    );
    const frozenSignals: Signals = Object.freeze({
      favourites: Object.freeze(['JFX-188']),
      finished: Object.freeze(['JFX-117']),
      follows: Object.freeze([Object.freeze({ kind: 'person' as const, name: '演员甲' })]),
    });
    const options = Object.freeze({ popularity: Object.freeze([...CHART]) });
    const safe = createRecommender(frozen);
    expect(safe.recommend(frozenSignals, options)).toEqual(expected);
    expect(safe.similarTo('JFX-188')).toEqual(recommender.similarTo('JFX-188'));
    expect(safe.explain(frozenSignals, 'JFX-209')).toEqual(recommender.explain(signals, 'JFX-209'));
  });

  it('does not see changes made to the catalogue after it was read', () => {
    const titles = TITLES.map((title) => ({
      ...title,
      cast: [...(title.cast ?? [])],
      genres: [...(title.genres ?? [])],
    }));
    const own = createRecommender(titles);
    const before = own.recommend(signals, { popularity: CHART });
    titles[0]!.cast.push('演员乙');
    titles[1]!.series = '别的系列';
    titles.length = 3;
    expect(own.recommend(signals, { popularity: CHART })).toEqual(before);
    expect(own.size).toBe(TITLES.length);
  });

  it('stays consistent on signals that contradict each other', () => {
    const catalogue = makeCatalogue(77, 300);
    const big = createRecommender(catalogue.titles);
    const rng = createRng(78);
    for (let round = 0; round < 20; round++) {
      // The same ids drawn into several lists.
      const pool = rng.sample(catalogue.titles, 30).map((title) => title.id);
      const mixed: Signals = {
        favourites: rng.sample(pool, 12),
        finished: rng.sample(pool, 12),
        abandoned: rng.sample(pool, 12),
        inProgress: rng.sample(pool, 12),
        hidden: rng.sample(pool, 12),
        follows: makeSignals(round, catalogue).follows,
      };
      const { items } = big.recommend(mixed, { popularity: catalogue.popularity, limit: Infinity });
      const named = new Set([
        ...mixed.favourites!,
        ...mixed.finished!,
        ...mixed.abandoned!,
        ...mixed.inProgress!,
        ...mixed.hidden!,
      ]);
      const hidden = new Set(mixed.hidden);
      for (const item of items) {
        expect(named.has(item.id)).toBe(false);
        if ('source' in item.reason) expect(hidden.has(item.reason.source.titleId)).toBe(false);
        if (item.reason.kind !== 'popular') expect(item.score).toBeGreaterThan(0);
      }
      expect(new Set(ids(items)).size).toBe(items.length);
    }
  });
});

import { describe, expect, it } from 'vitest';
import {
  DIVERSITY,
  FIELD_WEIGHTS,
  MAX_REASON_GENRES,
  POPULAR_MIN_SCORE,
  SIGNAL_WEIGHTS,
  createRecommender,
  type Field,
  type Reason,
  type Recommendation,
  type SharedFeature,
  type Signals,
  type TitleFeatures,
} from '../src/index';
import { createRng, excludedIds, makeCatalogue, makeSignals, type Catalogue } from './helpers';

/*
 * What must hold for any catalogue and any signals, checked on invented ones
 * from a seed. The scores are checked against a second implementation written
 * the slow, obvious way.
 */

/** Catalogue seed and size; several users each. */
const WORLDS: ReadonlyArray<readonly [seed: number, size: number]> = [
  [101, 50],
  [102, 50],
  [103, 80],
  [104, 120],
  [105, 200],
  [106, 350],
  [107, 600],
  [108, 1200],
];
const USERS = [1, 2, 3, 4];

function eachCase(run: (catalogue: Catalogue, signals: Required<Signals>, label: string) => void): void {
  for (const [seed, size] of WORLDS) {
    const catalogue = makeCatalogue(seed, size);
    for (const user of USERS) {
      // The larger the catalogue, the more the user has seen.
      const signals = makeSignals(seed * 31 + user, catalogue, 1 + Math.floor(size / 200));
      run(catalogue, signals, `catalogue ${seed} (${size} titles), user ${user}`);
    }
  }
}

/** TF-IDF and cosine with maps and no cleverness. */
function referenceScores(titles: readonly TitleFeatures[], signals: Signals): Map<string, number> {
  const keysOf = (title: TitleFeatures): Array<[Field, string]> => [
    ...(title.series ? [['series', title.series] as [Field, string]] : []),
    ...(title.cast ?? []).map((name) => ['person', name] as [Field, string]),
    ...(title.director ? [['director', title.director] as [Field, string]] : []),
    ...(title.studio ? [['studio', title.studio] as [Field, string]] : []),
    ...(title.genres ?? []).map((name) => ['genre', name] as [Field, string]),
  ];
  const key = (field: Field, name: string) => `${field}\n${name}`;

  const seenIn = new Map<string, number>();
  for (const title of titles) {
    for (const [field, name] of keysOf(title)) seenIn.set(key(field, name), (seenIn.get(key(field, name)) ?? 0) + 1);
  }
  const vectorOf = (title: TitleFeatures) => {
    const vector = new Map<string, number>();
    for (const [field, name] of keysOf(title)) {
      const idf = Math.log((titles.length + 1) / (seenIn.get(key(field, name))! + 1)) + 1;
      vector.set(key(field, name), FIELD_WEIGHTS[field] * idf);
    }
    const length = Math.sqrt([...vector.values()].reduce((sum, value) => sum + value * value, 0));
    for (const [k, value] of vector) vector.set(k, value / length);
    return vector;
  };
  const vectors = new Map(titles.map((title) => [title.id, vectorOf(title)]));

  const profile = new Map<string, number>();
  const add = (k: string, value: number) => profile.set(k, (profile.get(k) ?? 0) + value);
  const follows = new Set((signals.follows ?? []).map((follow) => key(follow.kind, follow.name)));
  for (const k of follows) if (seenIn.has(k)) add(k, SIGNAL_WEIGHTS.follow);
  const has = (list: readonly string[] | undefined, id: string) => (list ?? []).includes(id);
  for (const [id, vector] of vectors) {
    let weight = 0;
    if (has(signals.hidden, id)) weight = SIGNAL_WEIGHTS.hidden;
    else {
      if (has(signals.favourites, id)) weight += SIGNAL_WEIGHTS.favourite;
      if (has(signals.finished, id)) weight += SIGNAL_WEIGHTS.finished;
      if (has(signals.abandoned, id)) weight += SIGNAL_WEIGHTS.abandoned;
    }
    if (weight !== 0) for (const [k, value] of vector) add(k, weight * value);
  }
  const length = Math.sqrt([...profile.values()].reduce((sum, value) => sum + value * value, 0));

  const scores = new Map<string, number>();
  for (const [id, vector] of vectors) {
    let dot = 0;
    for (const [k, value] of vector) dot += value * (profile.get(k) ?? 0);
    scores.set(id, length > 0 ? dot / length : 0);
  }
  return scores;
}

/** Whether two titles really have the thing in common. */
function shares(shared: SharedFeature, a: TitleFeatures, b: TitleFeatures): boolean {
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
        shared.genres.length <= MAX_REASON_GENRES &&
        new Set(shared.genres).size === shared.genres.length &&
        shared.genres.every((genre) => (a.genres ?? []).includes(genre) && (b.genres ?? []).includes(genre))
      );
  }
}

/** Whether a reason is true of the title, the signals and the ranking. */
function reasonHolds(reason: Reason, title: TitleFeatures, signals: Signals, catalogue: Catalogue): boolean {
  const follows = (kind: string, name: string) =>
    (signals.follows ?? []).some((follow) => follow.kind === kind && follow.name === name);
  switch (reason.kind) {
    case 'followedPerson':
      return follows('person', reason.name) && (title.cast ?? []).includes(reason.name);
    case 'followedSeries':
      return follows('series', reason.name) && title.series === reason.name;
    case 'followedStudio':
      return follows('studio', reason.name) && title.studio === reason.name;
    case 'followedDirector':
      return follows('director', reason.name) && title.director === reason.name;
    case 'followedGenre':
      return follows('genre', reason.name) && (title.genres ?? []).includes(reason.name);
    case 'popular':
      return catalogue.popularity[reason.rank - 1] === title.id;
    default: {
      const { source, also, ...shared } = reason;
      const other = catalogue.byId.get(source.titleId);
      if (!other || other.id === title.id) return false;
      const list = source.signal === 'favourite' ? signals.favourites : signals.finished;
      if (!(list ?? []).includes(source.titleId) || (signals.hidden ?? []).includes(source.titleId)) return false;
      return shares(shared as SharedFeature, title, other) && also.every((more) => shares(more, title, other));
    }
  }
}

const ids = (items: readonly Recommendation[]) => items.map((item) => item.id);
const ALL = { limit: Infinity } as const;

describe('properties: scores', () => {
  it('agree with a second, naive implementation', () => {
    eachCase((catalogue, signals, label) => {
      const recommender = createRecommender(catalogue.titles);
      const expected = referenceScores(catalogue.titles, signals);
      for (const title of catalogue.titles) {
        const { score } = recommender.explain(signals, title.id)!;
        expect(Math.abs(score - expected.get(title.id)!), `${label}, ${title.id}`).toBeLessThan(1e-8);
      }
    });
  });

  it('are cosines: between -1 and 1, and the terms of a breakdown add up to them', () => {
    eachCase((catalogue, signals, label) => {
      const recommender = createRecommender(catalogue.titles);
      for (const title of catalogue.titles) {
        const breakdown = recommender.explain(signals, title.id)!;
        expect(breakdown.score, label).toBeGreaterThanOrEqual(-1);
        expect(breakdown.score, label).toBeLessThanOrEqual(1);
        let sum = 0;
        for (const term of breakdown.terms) {
          sum += term.contribution;
          expect(term.weight * term.profile).toBeCloseTo(term.contribution, 12);
          const parts = term.sources.reduce((total, source) => total + source.contribution, 0);
          expect(parts, `${label}, ${title.id}, ${term.name}`).toBeCloseTo(term.contribution, 9);
        }
        expect(Math.abs(sum - breakdown.score), `${label}, ${title.id}`).toBeLessThan(1e-8);
      }
    });
  });

  it('are listed with the largest term first, and in each term the largest source first', () => {
    let terms = 0;
    let sources = 0;
    eachCase((catalogue, signals, label) => {
      const recommender = createRecommender(catalogue.titles);
      for (const title of catalogue.titles.slice(0, 150)) {
        const breakdown = recommender.explain(signals, title.id)!;
        for (let i = 1; i < breakdown.terms.length; i++) {
          const [a, b] = [breakdown.terms[i - 1]!, breakdown.terms[i]!];
          expect(b.contribution, `${label}, ${title.id}`).toBeLessThanOrEqual(a.contribution);
          if (b.contribution < a.contribution) terms++;
        }
        for (const term of breakdown.terms) {
          for (let i = 1; i < term.sources.length; i++) {
            const [a, b] = [Math.abs(term.sources[i - 1]!.contribution), Math.abs(term.sources[i]!.contribution)];
            expect(b, `${label}, ${title.id}, ${term.name}`).toBeLessThanOrEqual(a);
            if (b < a) sources++;
          }
        }
      }
    });
    expect(terms).toBeGreaterThan(100);
    expect(sources).toBeGreaterThan(100);
  });

  it('name in every breakdown source a signal the user really gave', () => {
    eachCase((catalogue, signals, label) => {
      const recommender = createRecommender(catalogue.titles);
      const hidden = new Set(signals.hidden);
      for (const title of catalogue.titles.slice(0, 60)) {
        for (const term of recommender.explain(signals, title.id)!.terms) {
          for (const source of term.sources) {
            if (source.signal === 'follow') {
              expect(source.titleId).toBeNull();
              expect(source.contribution, label).toBeGreaterThan(0);
              expect(signals.follows.some((follow) => follow.name === term.name)).toBe(true);
              continue;
            }
            const list = {
              favourite: signals.favourites,
              finished: signals.finished,
              abandoned: signals.abandoned,
              hidden: signals.hidden,
            }[source.signal];
            expect(list, label).toContain(source.titleId);
            if (source.signal !== 'hidden') expect(hidden.has(source.titleId!)).toBe(false);
            expect(Math.sign(source.contribution)).toBe(Math.sign(SIGNAL_WEIGHTS[source.signal]));
          }
        }
      }
    });
  });
});

describe('properties: lists', () => {
  it('never contain what is finished, hidden, in progress, abandoned or a favourite, nor a title twice', () => {
    eachCase((catalogue, signals, label) => {
      const recommender = createRecommender(catalogue.titles);
      const out = excludedIds(signals);
      for (const options of [ALL, { ...ALL, popularity: catalogue.popularity }, { popularity: catalogue.popularity }]) {
        const listed = ids(recommender.recommend(signals, options).items);
        expect(new Set(listed).size, label).toBe(listed.length);
        for (const id of listed) expect(out.has(id), `${label}: ${id}`).toBe(false);
      }
    });
  });

  it('hold exactly the titles that score above 0, then the rest of the popularity ranking', () => {
    eachCase((catalogue, signals, label) => {
      const recommender = createRecommender(catalogue.titles);
      const out = excludedIds(signals);
      const scoreOf = new Map(
        catalogue.titles.map((title) => [title.id, recommender.explain(signals, title.id)!.score]),
      );
      const positive = catalogue.titles.filter((title) => !out.has(title.id) && scoreOf.get(title.id)! > 0);

      const { items } = recommender.recommend(signals, { ...ALL, popularity: catalogue.popularity, diversity: false });
      const personal = items.filter((item) => item.reason.kind !== 'popular');
      const fill = items.filter((item) => item.reason.kind === 'popular');
      expect(ids(personal).sort(), label).toEqual(positive.map((title) => title.id).sort());
      // Personal first, by score; equal scores by rank, then by id.
      expect(items.slice(0, personal.length)).toEqual(personal);
      const rankOf = new Map(catalogue.popularity.map((id, n) => [id, n + 1]));
      for (let i = 1; i < personal.length; i++) {
        const [a, b] = [personal[i - 1]!, personal[i]!];
        expect(b.score, label).toBeLessThanOrEqual(a.score);
        if (a.score === b.score) {
          const [ra, rb] = [rankOf.get(a.id) ?? Infinity, rankOf.get(b.id) ?? Infinity];
          expect(ra, label).toBeLessThanOrEqual(rb);
          if (ra === rb) expect(a.id < b.id, label).toBe(true);
        }
      }
      // Then the other ranked titles: what the profile has nothing against in rank order; then what it is
      // against, but not much, the least first (equal scores in rank order); what it is much against not at all.
      const others = catalogue.popularity.filter((id) => !out.has(id) && !(scoreOf.get(id)! > 0));
      const against = others.filter((id) => scoreOf.get(id)! < 0 && scoreOf.get(id)! >= POPULAR_MIN_SCORE);
      expect(ids(fill), label).toEqual([
        ...others.filter((id) => scoreOf.get(id)! === 0),
        ...against.sort((a, b) => scoreOf.get(b)! - scoreOf.get(a)!),
      ]);
      for (const item of items) expect(item.score, label).toBe(scoreOf.get(item.id));
    });
  });

  it('leave out a ranked title the profile is much against, however popular', () => {
    let left = 0;
    eachCase((catalogue, signals, label) => {
      const recommender = createRecommender(catalogue.titles);
      // A user who has only rejected things, so that the ranking is all there is.
      const rejecting: Signals = { hidden: signals.hidden, abandoned: signals.abandoned };
      for (const user of [signals, rejecting]) {
        const { items } = recommender.recommend(user, { ...ALL, popularity: catalogue.popularity });
        for (const item of items) expect(item.score, `${label}: ${item.id}`).toBeGreaterThanOrEqual(POPULAR_MIN_SCORE);
        const listed = new Set(ids(items));
        const out = excludedIds(user);
        for (const id of catalogue.popularity) {
          if (out.has(id)) continue;
          const below = recommender.explain(user, id)!.score < POPULAR_MIN_SCORE;
          expect(listed.has(id), `${label}: ${id}`).toBe(!below);
          if (below) left++;
        }
      }
    });
    // It happened, or the test proved nothing.
    expect(left).toBeGreaterThan(0);
  });

  it('have the basis of what they hold: taste if any item comes from a liked title, follows if any from a follow', () => {
    const seen = new Set<string>();
    eachCase((catalogue, signals, label) => {
      const recommender = createRecommender(catalogue.titles);
      const users: Signals[] = [
        signals,
        { follows: signals.follows, hidden: signals.hidden },
        { hidden: signals.hidden, abandoned: signals.abandoned },
        {},
      ];
      for (const user of users) {
        for (const limit of [3, 20, Infinity]) {
          const { items, basis } = recommender.recommend(user, { limit, popularity: catalogue.popularity });
          const expected = items.some((item) => 'source' in item.reason)
            ? 'taste'
            : items.some((item) => item.reason.kind.startsWith('followed'))
              ? 'follows'
              : 'popularity';
          expect(basis, `${label}, limit ${limit}`).toBe(expected);
          seen.add(basis);
        }
      }
    });
    expect([...seen].sort()).toEqual(['follows', 'popularity', 'taste']);
  });

  it('give a true reason for every title', () => {
    eachCase((catalogue, signals, label) => {
      const recommender = createRecommender(catalogue.titles);
      const { items } = recommender.recommend(signals, { limit: 60, popularity: catalogue.popularity });
      for (const item of items) {
        const title = catalogue.byId.get(item.id)!;
        expect(reasonHolds(item.reason, title, signals, catalogue), `${label}: ${JSON.stringify(item)}`).toBe(true);
      }
    });
  });

  it('give a reason that speaks for the title, and a follow whenever one speaks loudest', () => {
    let follows = 0;
    eachCase((catalogue, signals, label) => {
      const recommender = createRecommender(catalogue.titles);
      const followed = new Set(signals.follows.map((follow) => `${follow.kind}:${follow.name}`));
      for (const item of recommender.recommend(signals, { limit: 40 }).items) {
        const { terms } = recommender.explain(signals, item.id)!;
        const part = (field: Field, name: string) =>
          terms.find((term) => term.field === field && term.name === name)?.contribution ?? 0;
        const { reason } = item;
        const named: Array<[Field, string]> =
          reason.kind === 'popular'
            ? []
            : reason.kind === 'sameSeries'
              ? [['series', reason.series]]
              : reason.kind === 'sharedGenres'
                ? reason.genres.map((genre) => ['genre', genre] as [Field, string])
                : reason.kind === 'samePerson' || reason.kind === 'followedPerson'
                  ? [['person', reason.name]]
                  : reason.kind === 'sameDirector' || reason.kind === 'followedDirector'
                    ? [['director', reason.name]]
                    : reason.kind === 'sameStudio' || reason.kind === 'followedStudio'
                      ? [['studio', reason.name]]
                      : reason.kind === 'followedGenre'
                        ? [['genre', reason.name]]
                        : [['series', reason.name]];
        expect(named.length, label).toBeGreaterThan(0);
        for (const [field, name] of named) expect(part(field, name), `${label}: ${item.id} ${name}`).toBeGreaterThan(0);

        // Something followed that carries half of all that speaks for the title is always the reason.
        const speaking = terms.filter((term) => term.contribution > 0);
        const all = speaking.reduce((sum, term) => sum + term.contribution, 0);
        const follow = speaking.find((term) => followed.has(`${term.field}:${term.name}`));
        if (follow && follow.contribution >= all / 2) {
          follows++;
          expect(reason, `${label}: ${item.id}`).toMatchObject({ name: follow.name });
          expect(reason.kind.startsWith('followed'), `${label}: ${item.id}`).toBe(true);
        }
        // What is named besides the reason speaks for the title as well.
        if ('also' in reason) {
          for (const more of reason.also) {
            if (more.kind === 'sharedGenres')
              for (const genre of more.genres) expect(part('genre', genre)).toBeGreaterThan(0);
            else if (more.kind === 'sameSeries') expect(part('series', more.series)).toBeGreaterThan(0);
            else {
              const field =
                more.kind === 'samePerson' ? 'person' : more.kind === 'sameDirector' ? 'director' : 'studio';
              expect(part(field, more.name)).toBeGreaterThan(0);
            }
          }
        }
      }
    });
    expect(follows).toBeGreaterThan(20);
  });

  it('continue a shorter list: any limit gives the beginning of the full list', () => {
    eachCase((catalogue, signals, label) => {
      const recommender = createRecommender(catalogue.titles);
      const options = { popularity: catalogue.popularity };
      const full = recommender.recommend(signals, { ...options, limit: Infinity }).items;
      for (const limit of [1, 5, 9, 10, 11, 20, 37]) {
        expect(recommender.recommend(signals, { ...options, limit }).items, `${label}, limit ${limit}`).toEqual(
          full.slice(0, limit),
        );
      }
    });
  });
});

describe('properties: the caps on the first ten', () => {
  const { window, perSeries, perPerson } = DIVERSITY;

  /** Whether `id`, placed after `before`, is one too many of its series or of one of its performers. */
  function breaks(catalogue: Catalogue, before: readonly string[], id: string): boolean {
    const title = catalogue.byId.get(id)!;
    const others = before.map((other) => catalogue.byId.get(other)!);
    if (title.series != null && others.filter((other) => other.series === title.series).length >= perSeries)
      return true;
    return (title.cast ?? []).some(
      (name) => others.filter((other) => (other.cast ?? []).includes(name)).length >= perPerson,
    );
  }

  it('reorder and never drop: the capped list has the titles of the uncapped one', () => {
    eachCase((catalogue, signals, label) => {
      const recommender = createRecommender(catalogue.titles);
      const options = { ...ALL, popularity: catalogue.popularity };
      const merit = ids(recommender.recommend(signals, { ...options, diversity: false }).items);
      const capped = ids(recommender.recommend(signals, options).items);
      expect([...capped].sort(), label).toEqual([...merit].sort());
    });
  });

  it('hold while anything else is left, move up only what fits, and keep the old order after the tenth place', () => {
    let relaxed = 0;
    let reordered = 0;
    const check = (
      catalogue: Catalogue,
      signals: Signals,
      popularity: readonly string[] | undefined,
      label: string,
    ) => {
      const recommender = createRecommender(catalogue.titles);
      const merit = ids(recommender.recommend(signals, { ...ALL, popularity, diversity: false }).items);
      const out = ids(recommender.recommend(signals, { ...ALL, popularity }).items);
      const place = new Map(merit.map((id, n) => [id, n]));

      // The first place among the first ten where a cap is broken, if any.
      let broken = -1;
      for (let i = 0; i < Math.min(window, out.length) && broken < 0; i++) {
        if (breaks(catalogue, out.slice(0, i), out[i]!)) broken = i;
      }
      if (broken >= 0) {
        relaxed++;
        // Then nothing was left that fits: every later title breaks a cap as well.
        for (const id of out.slice(broken)) {
          expect(breaks(catalogue, out.slice(0, broken), id), `${label}: ${id} would have fitted`).toBe(true);
        }
      }
      const settled = broken >= 0 ? broken : Math.min(window, out.length);

      // A title that moved up past a better one did so because the better one did not fit there.
      for (let i = 0; i < settled; i++) {
        for (let j = i + 1; j < out.length; j++) {
          if (place.get(out[j]!)! > place.get(out[i]!)!) continue;
          reordered++;
          expect(breaks(catalogue, out.slice(0, i), out[j]!), `${label}: ${out[j]} was held back for nothing`).toBe(
            true,
          );
        }
      }
      // From there on: in order of merit.
      for (let i = settled + 1; i < out.length; i++) {
        expect(place.get(out[i]!)!, `${label}: place ${i}`).toBeGreaterThan(place.get(out[i - 1]!)!);
      }
    };

    eachCase((catalogue, signals, label) => {
      check(catalogue, signals, catalogue.popularity, label);
      check(catalogue, signals, undefined, `${label}, no ranking`);
      // A user who follows one performer and one series and has seen nothing: the caps matter most here.
      const narrow: Signals = { follows: signals.follows.slice(0, 1).concat(signals.follows.slice(-1)) };
      check(catalogue, narrow, catalogue.popularity, `${label}, follows only`);
      check(catalogue, narrow, undefined, `${label}, follows only, no ranking`);
    });
    // Both situations occurred, or the test proved nothing.
    expect(relaxed).toBeGreaterThan(0);
    expect(reordered).toBeGreaterThan(0);
  });

  it('are kept in the first ten of every list long enough to choose from', () => {
    eachCase((catalogue, signals, label) => {
      const recommender = createRecommender(catalogue.titles);
      const out = ids(recommender.recommend(signals, { ...ALL, popularity: catalogue.popularity }).items);
      const first = out.slice(0, window);
      // Count what could have been placed instead of a title that breaks a cap.
      for (let i = 0; i < first.length; i++) {
        if (!breaks(catalogue, first.slice(0, i), first[i]!)) continue;
        expect(
          out.slice(i).some((id) => !breaks(catalogue, first.slice(0, i), id)),
          label,
        ).toBe(false);
      }
    });
  });
});

describe('properties: determinism', () => {
  it('gives the same answer twice, and from a second recommender over the same catalogue', () => {
    eachCase((catalogue, signals) => {
      const options = { popularity: catalogue.popularity, limit: 40 };
      const a = createRecommender(catalogue.titles);
      const b = createRecommender(catalogue.titles);
      const first = a.recommend(signals, options);
      expect(a.recommend(signals, options)).toEqual(first);
      expect(b.recommend(signals, options)).toEqual(first);
      expect(JSON.stringify(b.recommend(signals, options))).toBe(JSON.stringify(first));
    });
  });

  it('does not depend on the order of the catalogue or of any signal list', () => {
    eachCase((catalogue, signals, label) => {
      const rng = createRng(catalogue.titles.length * 7 + signals.finished.length);
      const options = { popularity: catalogue.popularity, limit: 60 };
      const expected = createRecommender(catalogue.titles).recommend(signals, options);
      const shuffled: Signals = {
        favourites: rng.shuffle(signals.favourites),
        finished: rng.shuffle(signals.finished),
        abandoned: rng.shuffle(signals.abandoned),
        inProgress: rng.shuffle(signals.inProgress),
        hidden: rng.shuffle(signals.hidden),
        follows: rng.shuffle(signals.follows),
      };
      const other = createRecommender(rng.shuffle(catalogue.titles));
      expect(other.recommend(shuffled, options), label).toEqual(expected);
      const probe = catalogue.titles[rng.int(catalogue.titles.length)]!.id;
      expect(other.explain(shuffled, probe)).toEqual(createRecommender(catalogue.titles).explain(signals, probe));
    });
  });

  it('does not depend on the identity of its inputs, and leaves them as they were', () => {
    eachCase((catalogue, signals, label) => {
      const options = { popularity: catalogue.popularity, limit: 30 };
      const before = JSON.stringify([catalogue.titles, signals, options]);
      const expected = createRecommender(catalogue.titles).recommend(signals, options);
      const [titles, sameSignals, sameOptions] = JSON.parse(before) as [TitleFeatures[], Signals, typeof options];
      expect(createRecommender(titles).recommend(sameSignals, sameOptions), label).toEqual(expected);
      expect(JSON.stringify([catalogue.titles, signals, options])).toBe(before);
    });
  });

  it('returns results the caller may change without changing the next answer', () => {
    const catalogue = makeCatalogue(55, 120);
    const signals = makeSignals(56, catalogue);
    const recommender = createRecommender(catalogue.titles);
    const options = { popularity: catalogue.popularity };
    const first = recommender.recommend(signals, options);
    const copy = JSON.stringify(first);
    (first.items as Recommendation[]).reverse();
    (first.items as Recommendation[]).length = 2;
    (first.items[0] as { id: string }).id = 'changed';
    expect(JSON.stringify(recommender.recommend(signals, options))).toBe(copy);
  });
});

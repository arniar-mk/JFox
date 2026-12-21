import type { DiversityOptions, Field, FieldWeights, SignalWeights } from './types';

/*
 * Every number that shapes a ranking, in one place. Change one here (or pass
 * an override where the API takes one) and `explain` shows what it did.
 */

/** The fields in order of specificity: a shared series says more than a shared genre. */
export const FIELDS: readonly Field[] = Object.freeze(['series', 'person', 'director', 'studio', 'genre'] as const);

/**
 * How much each kind of signal says about taste. A title's whole vector is
 * added to the profile times its weight; a follow adds its weight to the one
 * thing followed, which is why a follow outweighs any single title.
 *
 * - `follow`: the user asked for more of exactly this.
 * - `favourite`: saved on purpose.
 * - `finished`: watched to the end, with nothing said about it.
 * - `abandoned`: left early: mild evidence against what the title is made of.
 * - `hidden`: "not this": stronger evidence against.
 *
 * A title named by several signals counts for each (the weights add), except
 * that a hidden title counts as hidden only. In progress carries no weight: a
 * title still being watched has not said yet whether it was liked.
 *
 * Overrides keep the sign: `follow`, `favourite` and `finished` are clamped
 * to 0 or more, `abandoned` and `hidden` to 0 or less.
 */
export const SIGNAL_WEIGHTS: SignalWeights = Object.freeze({
  follow: 4,
  favourite: 3,
  finished: 2,
  abandoned: -1,
  hidden: -2,
});

/**
 * How telling a field is beyond its rarity (the idf already makes a
 * four-title series count for more than a genre half the catalogue has).
 * A component of a title's vector is `FIELD_WEIGHTS[field] x idf`.
 */
export const FIELD_WEIGHTS: FieldWeights = Object.freeze({
  series: 1,
  person: 1,
  director: 0.7,
  studio: 0.5,
  genre: 0.8,
});

/** The caps on sameness at the top of a list. */
export const DIVERSITY: Required<DiversityOptions> = Object.freeze({
  /** The caps hold among the first ten. */
  window: 10,
  /** At most two titles of one series among them. */
  perSeries: 2,
  /** At most three titles with one performer among them. */
  perPerson: 3,
});

/**
 * Choosing the one reason to show: of everything that speaks for a title,
 * only what adds at least this share of the largest single part is
 * considered; of those the most specific kind wins.
 */
export const REASON_MIN_SHARE = 0.5;

/**
 * A title from the popularity ranking that scores below this is not
 * recommended at all, however popular: the profile is too much against it.
 * Ranked titles scoring from this up to 0 come after every other title, the
 * least rejected first. (For a user who has hidden one title and nothing
 * else, a title scores minus its likeness to that one: a shared performer or
 * series is usually more than this, a shared genre much less.)
 */
export const POPULAR_MIN_SCORE = -0.25;

/** A `sharedGenres` reason names at most this many genres. */
export const MAX_REASON_GENRES = 3;

/** `recommend` returns this many unless told otherwise. */
export const DEFAULT_LIMIT = 20;

/** `similarTo` returns this many unless told otherwise. */
export const SIMILAR_LIMIT = 12;

/** Scores are rounded to this many decimals, so that equal scores are equal and ties are settled by rule. */
export const SCORE_DECIMALS = 9;

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/** The signal weights in effect: defaults, overrides that are finite numbers, signs kept. */
export function resolveSignalWeights(overrides: Partial<SignalWeights> | undefined): SignalWeights {
  const pick = (key: keyof SignalWeights) => {
    const value = overrides?.[key];
    return finite(value) ? value : SIGNAL_WEIGHTS[key];
  };
  return {
    follow: Math.max(0, pick('follow')),
    favourite: Math.max(0, pick('favourite')),
    finished: Math.max(0, pick('finished')),
    abandoned: Math.min(0, pick('abandoned')),
    hidden: Math.min(0, pick('hidden')),
  };
}

/** The field weights in effect: defaults, overrides that are finite and not negative. */
export function resolveFieldWeights(overrides: Partial<FieldWeights> | undefined): FieldWeights {
  const pick = (key: Field) => {
    const value = overrides?.[key];
    return finite(value) && value >= 0 ? value : FIELD_WEIGHTS[key];
  };
  return {
    series: pick('series'),
    person: pick('person'),
    director: pick('director'),
    studio: pick('studio'),
    genre: pick('genre'),
  };
}

/** The caps in effect. `null`: no caps. */
export function resolveDiversity(options: DiversityOptions | false | undefined): Required<DiversityOptions> | null {
  if (options === false) return null;
  const count = (value: unknown, fallback: number, least: number) => {
    if (value === Infinity) return Infinity;
    return finite(value) ? Math.max(least, Math.floor(value)) : fallback;
  };
  const window = count(options?.window, DIVERSITY.window, 0);
  const perSeries = count(options?.perSeries, DIVERSITY.perSeries, 1);
  const perPerson = count(options?.perPerson, DIVERSITY.perPerson, 1);
  if (window === 0 || (perSeries === Infinity && perPerson === Infinity)) return null;
  return { window, perSeries, perPerson };
}

/** A list length: a whole number of 0 or more, `Infinity` for all, the fallback for anything else. */
export function resolveLimit(value: unknown, fallback: number): number {
  if (value === Infinity) return Infinity;
  return finite(value) ? Math.max(0, Math.floor(value)) : fallback;
}

const SCALE = 10 ** SCORE_DECIMALS;

/** Rounds a score. Never returns -0. */
export function roundScore(value: number): number {
  return (Math.round(value * SCALE) + 0) / SCALE;
}

/*
 * Everything the recommender takes and gives back, as plain data. The types
 * are this library's own: the interface's title and user-state types happen to
 * fit them structurally, and nothing here imports from the interface.
 */

/** The five things two titles are compared by, most specific first. */
export type Field = 'series' | 'person' | 'director' | 'studio' | 'genre';

/**
 * What the recommender needs to know of a catalogue title. Everything except
 * `id` may be missing: a title with no metadata is never recommended for its
 * content, only for its place in a popularity ranking.
 *
 * Names are compared exactly, after trimming: `演员甲` and `演员 甲` are two
 * people. Giving the same thing one spelling is the catalogue's job.
 */
export interface TitleFeatures {
  /** Stable and opaque. The key of every signal. */
  readonly id: string;
  /** Performers. */
  readonly cast?: readonly string[] | null;
  readonly series?: string | null;
  readonly studio?: string | null;
  readonly director?: string | null;
  readonly genres?: readonly string[] | null;
}

export type FollowKind = 'person' | 'series' | 'studio' | 'director' | 'genre';

/** Something the user follows. `person` is a performer (a name in `cast`). */
export interface Follow {
  readonly kind: FollowKind;
  readonly name: string;
}

/**
 * What this device knows about its user. Nothing else drives a ranking.
 * Every list is a set of title ids: order and repeats do not matter, and ids
 * the catalogue does not know are ignored.
 */
export interface Signals {
  /** Titles the user saved. */
  readonly favourites?: readonly string[];
  /** Titles watched to the end. */
  readonly finished?: readonly string[];
  /** Titles started, left early and not returned to (see `classifyHistory`). */
  readonly abandoned?: readonly string[];
  /** Titles started and still being watched. Never recommended, and no signal either way. */
  readonly inProgress?: readonly string[];
  /** Titles the user asked not to see. */
  readonly hidden?: readonly string[];
  readonly follows?: readonly Follow[];
}

/** A signal that names a title. */
export type TitleSignal = 'favourite' | 'finished' | 'abandoned' | 'hidden';

/** Every kind of signal that carries a weight. */
export type SignalKind = TitleSignal | 'follow';

export type SignalWeights = Readonly<Record<SignalKind, number>>;
export type FieldWeights = Readonly<Record<Field, number>>;

/** Something two titles have in common. */
export type SharedFeature =
  | { readonly kind: 'sameSeries'; readonly series: string }
  | { readonly kind: 'samePerson'; readonly name: string }
  | { readonly kind: 'sameDirector'; readonly name: string }
  | { readonly kind: 'sameStudio'; readonly name: string }
  /** At most `MAX_REASON_GENRES`, the most telling first. */
  | { readonly kind: 'sharedGenres'; readonly genres: readonly string[] };

/** The title of the user's own that a recommendation is explained by. */
export interface ReasonSource {
  readonly titleId: string;
  /** The heavier of the two when the title is both; `favourite` when they weigh the same. */
  readonly signal: 'favourite' | 'finished';
}

/**
 * Why a title is recommended, as data for the interface to phrase:
 *
 * - `followedPerson` … : it has something the user follows.
 * - `sameSeries` … `sharedGenres`: it shares that with `source`, a favourite
 *   or a finished title. `also` lists what else it shares with the same title
 *   (never the kind already named, except further people), most specific first.
 * - `popular`: nothing personal speaks for it; `rank` is its place, from 1,
 *   in the popularity ranking that was passed in.
 */
export type Reason =
  | {
      readonly kind: 'followedPerson' | 'followedSeries' | 'followedStudio' | 'followedDirector' | 'followedGenre';
      readonly name: string;
    }
  | (SharedFeature & { readonly source: ReasonSource; readonly also: readonly SharedFeature[] })
  | { readonly kind: 'popular'; readonly rank: number };

export interface Recommendation {
  readonly id: string;
  /**
   * Cosine between the title and the taste profile, rounded to nine decimals.
   * Above 0 for a personal recommendation. A title that is only popular has
   * what it scored: usually 0; below 0 when the profile is against it (such
   * titles come last, and none below `POPULAR_MIN_SCORE` is listed); above 0
   * when it scored less than `minScore`.
   */
  readonly score: number;
  readonly reason: Reason;
}

/**
 * What the items returned rest on, for a heading over them:
 * - `taste`: at least one is there for a favourite or finished title (its reason has a `source`);
 * - `follows`: none is, but at least one is there for something followed;
 * - `popularity`: every item comes from the popularity ranking, or there are none.
 * It describes the list as returned: a `limit` that cuts off the only item of
 * taste changes it. Whatever the basis, the end of a list may be filled from
 * the popularity ranking: read each item's `reason`.
 */
export type Basis = 'taste' | 'follows' | 'popularity';

export interface Recommendations {
  /** Best first. */
  readonly items: readonly Recommendation[];
  readonly basis: Basis;
}

export interface DiversityOptions {
  /** The caps hold among this many items from the top. Default 10; 0 turns them off. */
  readonly window?: number;
  /** Titles of one series within the window. Default 2. */
  readonly perSeries?: number;
  /** Titles with one performer within the window. Default 3. */
  readonly perPerson?: number;
}

export interface RecommendOptions {
  /** Default 20. `Infinity` returns everything that can be recommended. */
  readonly limit?: number;
  /**
   * Title ids, most popular first. Used when nothing personal is left: to
   * fill a short list, and as the whole list for a new user. Also settles
   * equal scores. A ranked title the profile is much against (a score below
   * `POPULAR_MIN_SCORE`) is left out. Without it a new user gets an empty list.
   */
  readonly popularity?: readonly string[];
  /** Replaces single entries of `SIGNAL_WEIGHTS`. The signs are fixed: see there. */
  readonly signalWeights?: Partial<SignalWeights>;
  /** Replaces single entries of `DIVERSITY`; `false` turns the caps off. */
  readonly diversity?: DiversityOptions | false;
  /**
   * A title scoring below this is not a personal recommendation (it can
   * still come from the popularity ranking). Default 0: anything positive.
   */
  readonly minScore?: number;
}

export interface SimilarOptions {
  /** Default 12. */
  readonly limit?: number;
  /** Title ids to leave out, for example what the user has hidden. */
  readonly exclude?: Iterable<string>;
}

export interface SimilarTitle {
  readonly id: string;
  /** Cosine between the two titles, above 0 and at most 1, rounded to nine decimals. */
  readonly score: number;
  /** The strongest, most specific thing the two have in common. */
  readonly reason: SharedFeature;
  /** Whatever else they share, most specific first. */
  readonly also: readonly SharedFeature[];
}

/** Why a title is never recommended, whatever it scores. */
export type ExclusionCause = 'hidden' | 'finished' | 'inProgress' | 'abandoned' | 'favourite';

/** One signal's part in one term of a score. */
export interface TermSource {
  readonly signal: SignalKind;
  /** The title the signal names; `null` for a follow. */
  readonly titleId: string | null;
  /** Negative for an abandoned or hidden title. The sources of a term add up to its contribution. */
  readonly contribution: number;
}

/** One feature of a title and what it adds to the score. */
export interface ScoreTerm {
  readonly field: Field;
  readonly name: string;
  /** How rare the feature is: `ln((titles + 1) / (titles that have it + 1)) + 1`. */
  readonly idf: number;
  /** The title's component for this feature (field weight x idf, the whole title scaled to length 1). */
  readonly weight: number;
  /** The profile's component for this feature (the profile scaled to length 1). 0: no signal mentions it. */
  readonly profile: number;
  /** `weight x profile`. */
  readonly contribution: number;
  /** Largest part first. Empty when no signal mentions the feature. */
  readonly sources: readonly TermSource[];
}

/** A score taken apart, for debugging. */
export interface ScoreBreakdown {
  readonly id: string;
  /** The same number a ranking reports. The terms add up to it (before rounding). */
  readonly score: number;
  /** Set when the title cannot be recommended to this user. */
  readonly excluded: ExclusionCause | null;
  /** One per feature of the title, largest contribution first, equal ones heaviest (`weight`) first. */
  readonly terms: readonly ScoreTerm[];
}

export interface RecommenderOptions {
  /** Replaces single entries of `FIELD_WEIGHTS`. */
  readonly fieldWeights?: Partial<FieldWeights>;
}

export interface Recommender {
  /** Titles in the catalogue (repeated ids count once). */
  readonly size: number;

  /** What to watch next, each with the reason. See the README for the rules. */
  recommend(signals: Signals, options?: RecommendOptions): Recommendations;

  /**
   * Titles most like the given one, best first, for the title page. Knows
   * nothing of the user: pass `exclude` for what must not be shown. Empty for
   * an id the catalogue does not know.
   */
  similarTo(titleId: string, options?: SimilarOptions): SimilarTitle[];

  /**
   * How a title scores for this user and why: every feature, what it adds,
   * and which signals put it there. `null` for an id the catalogue does not know.
   */
  explain(signals: Signals, titleId: string, options?: Pick<RecommendOptions, 'signalWeights'>): ScoreBreakdown | null;
}

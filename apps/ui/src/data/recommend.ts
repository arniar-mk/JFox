import {
  createRecommender,
  type Reason,
  type Recommender,
  type SharedFeature,
  type Signals,
  type TitleFeatures,
} from '@jfox/recommend';
import type { RecommendationReason, TitleRef, UserSignals } from './types';

/*
 * Recommendations through @jfox/recommend, and the library's structured
 * reasons as the interface's `RecommendationReason` (phrased by
 * `describeReason`). The mapping follows the table in the library's README.
 */

/** Similar titles fetched for the initial shelf, including those beyond the first four. */
export const SIMILAR_LIMIT = 6;

/** The device's signals as the library takes them. Follows of another content kind name nobody here and do nothing. */
export function toSignals(signals: UserSignals): Signals {
  return {
    favourites: signals.favourites,
    finished: signals.watched,
    inProgress: signals.inProgress,
    abandoned: signals.abandoned ?? [],
    hidden: signals.hidden ?? [],
    follows: signals.follows.map((follow) => ({ kind: follow.kind, name: follow.name })),
  };
}

/** The reason of a recommendation for this user, or `null` when it names a title the catalogue no longer has. */
export function tasteReason(reason: Reason, refOf: (id: string) => TitleRef | null): RecommendationReason | null {
  switch (reason.kind) {
    case 'followedPerson':
    case 'followedSeries':
    case 'followedStudio':
    case 'followedDirector':
    case 'followedGenre':
      return { kind: reason.kind, name: reason.name };
    case 'popular':
      return { kind: 'popular', rank: reason.rank };
  }
  const ref = refOf(reason.source.titleId);
  if (!ref) return null;
  const source = { ref, signal: reason.source.signal } as const;
  switch (reason.kind) {
    case 'sameSeries':
      if (source.signal === 'favourite') return { kind: 'sameSeriesAsFavourite', ref, series: reason.series };
      if (reason.also.some((also) => also.kind === 'sameDirector'))
        return { kind: 'sameSeriesAndDirectorAsWatched', ref };
      return { kind: 'sameSeries', series: reason.series, source };
    case 'samePerson':
      return { kind: 'sameCast', name: reason.name, source };
    case 'sameDirector':
      return { kind: 'sameDirector', name: reason.name, source };
    case 'sameStudio':
      return { kind: 'sameStudio', name: reason.name, source };
    case 'sharedGenres':
      return { kind: 'sharedGenres', ref, genres: reason.genres };
  }
}

/** What two titles have in common, for a similar title on a title page. */
export function similarityReason(feature: SharedFeature): RecommendationReason {
  switch (feature.kind) {
    case 'sameSeries':
      return { kind: 'sameSeries', series: feature.series };
    case 'samePerson':
      return { kind: 'sameCast', name: feature.name };
    case 'sameDirector':
      return { kind: 'sameDirector', name: feature.name };
    case 'sameStudio':
      return { kind: 'sameStudio', name: feature.name };
    case 'sharedGenres':
      return { kind: 'sameGenres', genres: feature.genres };
  }
}

/**
 * One recommender per set of titles (a content kind), kept while the set is
 * the same: building it costs a few milliseconds for thousands of titles,
 * ranking about one. `key` names the set (its ids).
 */
export function recommenderCache(): (key: string, titles: () => readonly TitleFeatures[]) => Recommender {
  const built = new Map<string, Recommender>();
  return (key, titles) => {
    let recommender = built.get(key);
    if (!recommender) built.set(key, (recommender = createRecommender(titles())));
    return recommender;
  };
}

import {
  createRecommender,
  type Reason,
  type Recommender,
  type SharedFeature,
  type Signals,
  type TitleFeatures,
} from '@jfox/recommend';
import { getLocale } from '../i18n';
import { nameKey, nameOf, namesOf, namesVersion } from './names';
import type { FollowKind, RecommendationReason, TitleRef, UserSignals } from './types';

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
 * One way to write each person (series, director, studio, genre), whichever of
 * their names is given, and never the same for two: the name in the interface's
 * language where several are known, else the first one given. Two genres may be
 * one word in a language; the one it does not stand for keeps the name given.
 */
function writer(kind: FollowKind): (name: string) => string {
  const byKey = new Map<string, string>();
  // Thousands of titles share their names: most are looked up here alone.
  const byName = new Map<string, string>();
  return (name) => {
    let written = byName.get(name);
    if (written === undefined) {
      const key = nameKey(kind, name);
      written = byKey.get(key);
      if (written === undefined) {
        const shown = nameOf(kind, name);
        written = namesOf(kind, name).length > 1 && nameKey(kind, shown) === key ? shown : name;
        byKey.set(key, written);
      }
      byName.set(name, written);
    }
    return written;
  };
}

/**
 * The library's recommender, for which every name of one person is the same.
 * It compares names as text, so each is written one way, in the titles and in
 * the follows. That is also the name its reasons give.
 */
function recommenderOf(titles: readonly TitleFeatures[]): Recommender {
  const write = {
    person: writer('person'),
    series: writer('series'),
    director: writer('director'),
    studio: writer('studio'),
    genre: writer('genre'),
  };
  const library = createRecommender(
    titles.map((title) => ({
      id: title.id,
      cast: title.cast?.map((name) => write.person(name)),
      series: title.series && write.series(title.series),
      studio: title.studio && write.studio(title.studio),
      director: title.director && write.director(title.director),
      genres: title.genres?.map((name) => write.genre(name)),
    })),
  );
  const read = (signals: Signals): Signals => ({
    ...signals,
    follows: signals.follows?.map(({ kind, name }) => ({ kind, name: write[kind](name) })),
  });
  return {
    ...library,
    recommend: (signals, options) => library.recommend(read(signals), options),
    explain: (signals, id, options) => library.explain(read(signals), id, options),
  };
}

/**
 * One recommender per set of titles (a content kind), kept while the set is
 * the same: building it costs a few milliseconds for thousands of titles,
 * ranking about one. `key` names the set (its ids). One built before a name
 * became known, or for another language, is replaced.
 */
export function recommenderCache(): (key: string, titles: () => readonly TitleFeatures[]) => Recommender {
  const built = new Map<string, { readonly names: string; readonly recommender: Recommender }>();
  return (key, titles) => {
    const names = `${namesVersion()}:${getLocale()}`;
    let held = built.get(key);
    if (held?.names !== names) built.set(key, (held = { names, recommender: recommenderOf(titles()) }));
    return held.recommender;
  };
}

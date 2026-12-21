/*
 * @jfox/recommend: the public surface of the library. Everything a consumer may
 * import is exported from this file; keep the code in files beside it.
 */
export { createRecommender } from './recommender';
export {
  DEFAULT_LIMIT,
  DIVERSITY,
  FIELDS,
  FIELD_WEIGHTS,
  MAX_REASON_GENRES,
  POPULAR_MIN_SCORE,
  REASON_MIN_SHARE,
  SCORE_DECIMALS,
  SIGNAL_WEIGHTS,
  SIMILAR_LIMIT,
} from './weights';
export {
  ABANDONED_AFTER_MS,
  ABANDONED_BELOW_SHARE,
  GLANCE_BELOW_MS,
  classifyHistory,
  type ClassifyOptions,
  type WatchEntry,
  type WatchLists,
} from './history';
export type {
  Basis,
  DiversityOptions,
  ExclusionCause,
  Field,
  FieldWeights,
  Follow,
  FollowKind,
  Reason,
  ReasonSource,
  Recommendation,
  Recommendations,
  RecommendOptions,
  Recommender,
  RecommenderOptions,
  ScoreBreakdown,
  ScoreTerm,
  SharedFeature,
  SignalKind,
  Signals,
  SignalWeights,
  SimilarOptions,
  SimilarTitle,
  TermSource,
  TitleFeatures,
  TitleSignal,
} from './types';

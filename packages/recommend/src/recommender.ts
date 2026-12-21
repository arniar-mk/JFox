import { PERSON, SERIES, buildModel, scoreAll, type Model } from './model';
import { buildProfile } from './profile';
import { breakdown, similarityReason, tasteReason } from './reasons';
import type {
  Basis,
  DiversityOptions,
  Recommendation,
  Recommendations,
  RecommendOptions,
  Recommender,
  RecommenderOptions,
  Signals,
  SimilarOptions,
  SimilarTitle,
  TitleFeatures,
} from './types';
import {
  DEFAULT_LIMIT,
  POPULAR_MIN_SCORE,
  SIMILAR_LIMIT,
  resolveDiversity,
  resolveFieldWeights,
  resolveLimit,
  resolveSignalWeights,
} from './weights';

/** Marks a title that is not in the popularity ranking. Sorts after every rank. */
const UNRANKED = 0x7fffffff;

/**
 * Reads a popularity ranking: each title's rank from 1 (its place in the list
 * as given, repeats removed) and the known titles in that order.
 */
function readPopularity(model: Model, ids: readonly string[] | undefined): { ranks: Int32Array; order: number[] } {
  const ranks = new Int32Array(model.size).fill(UNRANKED);
  const order: number[] = [];
  if (!Array.isArray(ids)) return { ranks, order };
  const seen = new Set<string>();
  for (const id of ids) {
    if (seen.has(id)) continue;
    seen.add(id);
    const index = model.indexOf.get(id);
    if (index === undefined) continue;
    ranks[index] = seen.size;
    order.push(index);
  }
  return { ranks, order };
}

/**
 * Applies the caps to a list in order of merit. Among the first `window`
 * places, a title that would be one too many of its series, or of one of its
 * performers, is held back and the next one moves up. Held titles follow
 * right after the window, in their old order. When the list runs out before
 * the window is full they fill it after all: a short catalogue is no reason
 * for a short list.
 */
function arrange(
  model: Model,
  merit: readonly number[],
  limit: number,
  caps: Required<DiversityOptions> | null,
): number[] {
  if (caps === null) return merit.slice(0, limit === Infinity ? undefined : limit);
  const { offsets, features, featureField } = model;
  const series = new Map<number, number>();
  const people = new Map<number, number>();

  const fits = (title: number) => {
    for (let k = offsets[title]!, end = offsets[title + 1]!; k < end; k++) {
      const feature = features[k]!;
      const field = featureField[feature]!;
      if (field === SERIES && (series.get(feature) ?? 0) >= caps.perSeries) return false;
      if (field === PERSON && (people.get(feature) ?? 0) >= caps.perPerson) return false;
      // Features are grouped by field, series and people first: nothing further can matter.
      if (field > PERSON) break;
    }
    return true;
  };
  const count = (title: number) => {
    for (let k = offsets[title]!, end = offsets[title + 1]!; k < end; k++) {
      const feature = features[k]!;
      const field = featureField[feature]!;
      if (field === SERIES) series.set(feature, (series.get(feature) ?? 0) + 1);
      else if (field === PERSON) people.set(feature, (people.get(feature) ?? 0) + 1);
      else break;
    }
  };

  const out: number[] = [];
  const held: number[] = [];
  const target = Math.min(caps.window, limit);
  let at = 0;
  for (; at < merit.length && out.length < target; at++) {
    const title = merit[at]!;
    if (fits(title)) {
      out.push(title);
      count(title);
    } else held.push(title);
  }
  for (let h = 0; h < held.length && out.length < limit; h++) out.push(held[h]!);
  for (; at < merit.length && out.length < limit; at++) out.push(merit[at]!);
  return out;
}

function recommend(model: Model, signals: Signals, options: RecommendOptions = {}): Recommendations {
  const profile = buildProfile(model, signals, resolveSignalWeights(options.signalWeights));
  const limit = resolveLimit(options.limit, DEFAULT_LIMIT);
  const least = typeof options.minScore === 'number' && options.minScore > 0 ? options.minScore : 0;
  const scores = scoreAll(model, profile.vector, profile.length);
  const { ranks, order } = readPopularity(model, options.popularity);
  const { exclusion } = profile;

  // Personal: everything the profile speaks for, best first; equal scores by popularity, then by id.
  const personal = new Uint8Array(model.size);
  const merit: number[] = [];
  for (let i = 0; i < model.size; i++) {
    if (exclusion[i] === 0 && scores[i]! > 0 && scores[i]! >= least) {
      personal[i] = 1;
      merit.push(i);
    }
  }
  merit.sort((a, b) => scores[b]! - scores[a]! || ranks[a]! - ranks[b]! || a - b);
  // Then the popularity ranking: first what the profile is not against, in rank order; then what it is
  // against, but not much, the least first; what it is much against, not at all.
  const against: number[] = [];
  for (const i of order) {
    if (exclusion[i] !== 0 || personal[i] === 1) continue;
    if (scores[i]! >= 0) merit.push(i);
    else if (scores[i]! >= POPULAR_MIN_SCORE) against.push(i);
  }
  against.sort((a, b) => scores[b]! - scores[a]! || ranks[a]! - ranks[b]!);
  for (const i of against) merit.push(i);

  // The basis is what the items returned rest on: a liked title if any does, else a follow if any does.
  const items: Recommendation[] = [];
  let basis: Basis = 'popularity';
  for (const i of arrange(model, merit, limit, resolveDiversity(options.diversity))) {
    const reason = personal[i] === 1 ? tasteReason(model, profile, i) : { kind: 'popular' as const, rank: ranks[i]! };
    if (reason === null) continue;
    items.push({ id: model.ids[i]!, score: scores[i]!, reason });
    if ('source' in reason) basis = 'taste';
    else if (reason.kind !== 'popular' && basis === 'popularity') basis = 'follows';
  }
  return { items, basis };
}

function similarTo(model: Model, titleId: string, options: SimilarOptions = {}): SimilarTitle[] {
  const title = model.indexOf.get(titleId);
  if (title === undefined) return [];
  const limit = resolveLimit(options.limit, SIMILAR_LIMIT);

  const skip = new Uint8Array(model.size);
  skip[title] = 1;
  if (options.exclude != null) {
    for (const id of options.exclude) {
      const index = model.indexOf.get(id);
      if (index !== undefined) skip[index] = 1;
    }
  }

  // The title's own vector has length 1.
  const vector = new Float64Array(model.featureCount);
  for (let k = model.offsets[title]!, end = model.offsets[title + 1]!; k < end; k++) {
    vector[model.features[k]!] = model.weights[k]!;
  }
  const scores = scoreAll(model, vector, 1);

  const alike: number[] = [];
  for (let i = 0; i < model.size; i++) if (skip[i] === 0 && scores[i]! > 0) alike.push(i);
  alike.sort((a, b) => scores[b]! - scores[a]! || a - b);

  const out: SimilarTitle[] = [];
  for (let n = 0; n < alike.length && out.length < limit; n++) {
    const i = alike[n]!;
    const why = similarityReason(model, title, i);
    if (why !== null) out.push({ id: model.ids[i]!, score: scores[i]!, reason: why.reason, also: why.also });
  }
  return out;
}

/**
 * Prepares a catalogue for recommending: weighs every series, person,
 * director, studio and genre by how rare it is and turns each title into a
 * vector. Build it once per catalogue (and per content kind); every method of
 * the result is a pure function of its arguments.
 *
 *   const recommender = createRecommender(titles);
 *   const { items, basis } = recommender.recommend(
 *     { favourites: ['JFX-188'], finished: ['JFX-117'], follows: [{ kind: 'person', name: '演员甲' }] },
 *     { popularity: chartIds },
 *   );
 *   // basis    → 'taste'
 *   // items[0] → { id: 'JFX-240', score: 0.53, reason: { kind: 'followedPerson', name: '演员甲' } }
 *   // items[2] → { id: 'JFX-215', score: 0.31, reason: { kind: 'sameSeries', series: '夜话系列', source: … } }
 *
 * (The catalogue and chart of `test/fixture.ts`; `test/index.test.ts` checks this.)
 */
export function createRecommender(titles: readonly TitleFeatures[], options: RecommenderOptions = {}): Recommender {
  const model = buildModel(titles, resolveFieldWeights(options?.fieldWeights));
  return {
    size: model.size,
    recommend: (signals, opts) => recommend(model, signals, opts ?? {}),
    similarTo: (titleId, opts) => similarTo(model, titleId, opts ?? {}),
    explain(signals, titleId, opts) {
      const title = model.indexOf.get(titleId);
      if (title === undefined) return null;
      return breakdown(model, buildProfile(model, signals, resolveSignalWeights(opts?.signalWeights)), title);
    },
  };
}

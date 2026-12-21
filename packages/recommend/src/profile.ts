import { cleanName, type Model } from './model';
import type { ExclusionCause, Field, FollowKind, Signals, SignalWeights, TitleSignal } from './types';

/*
 * The user as a vector: every signal title's vector times the weight of its
 * signal, plus the weight of a follow on the one feature followed. A
 * candidate's score is its cosine with this.
 */

/** A title one or more signals name. */
export interface SignalTitle {
  /** Its number in the model. */
  readonly index: number;
  /** The signals that count for it, in the order of `TITLE_SIGNALS`. A hidden title has `hidden` only. */
  readonly signals: readonly TitleSignal[];
  /** Their weights added up. */
  readonly weight: number;
  /** The signal a reason may name it by: the heavier of favourite and finished, when the title speaks for anything. */
  readonly label: 'favourite' | 'finished' | null;
}

/** A signal title that has a feature. */
export interface FeatureSource {
  readonly title: SignalTitle;
  /** The title's own component for the feature. */
  readonly component: number;
}

export interface Profile {
  /** Unscaled. */
  readonly vector: Float64Array;
  /** Its length. 0: nothing is known, or everything cancels. */
  readonly length: number;
  /** Per title: 0 when it may be recommended, otherwise an index into `EXCLUSION_CAUSES` plus 1. */
  readonly exclusion: Uint8Array;
  /** The features the user follows. Empty when follows weigh nothing. */
  readonly followed: ReadonlySet<number>;
  readonly weights: SignalWeights;
  /** For each feature, the signal titles that have it, ascending by title. Built on first use. */
  sources(): ReadonlyMap<number, readonly FeatureSource[]>;
}

/** The signals that name titles. Their places here are the bits of a mask and the order they are listed in. */
const TITLE_SIGNALS: readonly TitleSignal[] = ['favourite', 'finished', 'abandoned', 'hidden'];
const FAVOURITE = 1;
const FINISHED = 2;
const HIDDEN = 8;

/** Strongest cause first: a title that is hidden and finished reports `hidden`. */
export const EXCLUSION_CAUSES: readonly ExclusionCause[] = [
  'hidden',
  'finished',
  'inProgress',
  'abandoned',
  'favourite',
];
const CAUSE_OF_SIGNAL: Readonly<Record<TitleSignal, number>> = { hidden: 1, finished: 2, abandoned: 4, favourite: 5 };
const IN_PROGRESS = 3;

/** The field a follow speaks of; `null` for a kind this library does not know. */
function followField(kind: FollowKind | undefined): Field | null {
  return kind === 'person' || kind === 'series' || kind === 'studio' || kind === 'director' || kind === 'genre'
    ? kind
    : null;
}

const list = <T>(value: readonly T[] | undefined): readonly T[] => (Array.isArray(value) ? value : []);

export function buildProfile(model: Model, signals: Signals, weights: SignalWeights): Profile {
  const exclusion = new Uint8Array(model.size);
  const exclude = (index: number, cause: number) => {
    if (exclusion[index] === 0 || cause < exclusion[index]!) exclusion[index] = cause;
  };

  // Which signals name which title.
  const masks = new Map<number, number>();
  const lists = [signals?.favourites, signals?.finished, signals?.abandoned, signals?.hidden];
  lists.forEach((ids, bit) => {
    for (const id of list(ids)) {
      const index = model.indexOf.get(id);
      if (index === undefined) continue;
      masks.set(index, (masks.get(index) ?? 0) | (1 << bit));
      exclude(index, CAUSE_OF_SIGNAL[TITLE_SIGNALS[bit]!]);
    }
  });
  for (const id of list(signals?.inProgress)) {
    const index = model.indexOf.get(id);
    if (index !== undefined) exclude(index, IN_PROGRESS);
  }

  const titles: SignalTitle[] = [...masks.keys()]
    .sort((a, b) => a - b)
    .map((index) => {
      const mask = masks.get(index)!;
      const named = mask & HIDDEN ? (['hidden'] as const) : TITLE_SIGNALS.filter((_, bit) => mask & (1 << bit));
      let weight = 0;
      for (const signal of named) weight += weights[signal];
      // Only favourite and finished weigh above 0, so a title that speaks for something is one of them;
      // a hidden title never does.
      const favourite = mask & FAVOURITE ? weights.favourite : 0;
      const finished = mask & FINISHED ? weights.finished : 0;
      const label = weight > 0 ? (favourite >= finished ? 'favourite' : 'finished') : null;
      return { index, signals: named, weight, label };
    });

  // A follow that weighs nothing is no follow: it neither scores nor explains.
  const followed = new Set<number>();
  for (const follow of weights.follow > 0 ? list(signals?.follows) : []) {
    const field = followField(follow?.kind);
    const name = cleanName(follow?.name);
    if (field === null || name === null) continue;
    const feature = model.featureOf(field, name);
    if (feature !== undefined) followed.add(feature);
  }

  // Follows first, in feature order; then titles in id order.
  const vector = new Float64Array(model.featureCount);
  for (const feature of [...followed].sort((a, b) => a - b)) vector[feature] = weights.follow;
  const { offsets, features } = model;
  for (const title of titles) {
    if (title.weight === 0) continue;
    for (let k = offsets[title.index]!, end = offsets[title.index + 1]!; k < end; k++) {
      vector[features[k]!]! += title.weight * model.weights[k]!;
    }
  }
  let square = 0;
  for (let f = 0; f < vector.length; f++) square += vector[f]! * vector[f]!;

  let byFeature: Map<number, FeatureSource[]> | null = null;
  const sources = () => {
    if (byFeature) return byFeature;
    byFeature = new Map();
    for (const title of titles) {
      for (let k = offsets[title.index]!, end = offsets[title.index + 1]!; k < end; k++) {
        const feature = features[k]!;
        const entry = { title, component: model.weights[k]! };
        const known = byFeature.get(feature);
        if (known) known.push(entry);
        else byFeature.set(feature, [entry]);
      }
    }
    return byFeature;
  };

  return { vector, length: Math.sqrt(square), exclusion, followed, weights, sources };
}

import type { Field, FieldWeights, TitleFeatures } from './types';
import { FIELDS, roundScore } from './weights';

/*
 * The catalogue as vectors. Every distinct series, person, director, studio
 * and genre is a feature; a title is a sparse vector over them with the
 * component `field weight x idf`, scaled to length 1, so the dot product of
 * two titles is their cosine.
 *
 * Titles are numbered in the order of their ids and features in the order of
 * field, then name. Every sum in the library runs in those orders, which is
 * what makes a result independent of the order the catalogue arrived in.
 */

export interface Model {
  readonly size: number;
  /** Title ids, sorted. A title's number is its place here. */
  readonly ids: readonly string[];
  readonly indexOf: ReadonlyMap<string, number>;

  readonly featureCount: number;
  /** Per feature: its field, as an index into `FIELDS`. */
  readonly featureField: Uint8Array;
  readonly featureName: readonly string[];
  readonly featureIdf: Float64Array;

  /** A title's features are `features[offsets[i] .. offsets[i + 1])`, ascending, with `weights` beside them. */
  readonly offsets: Uint32Array;
  readonly features: Uint32Array;
  readonly weights: Float64Array;

  /** The number of the feature, or `undefined` when no title has it. */
  featureOf(field: Field, name: string): number | undefined;
}

export const SERIES = 0;
export const PERSON = 1;
export const GENRE = 4;

/** One character per field, in the order of `FIELDS`, so that sorted keys are grouped by field. */
const FIELD_CODE: Readonly<Record<Field, string>> = {
  series: 'a',
  person: 'b',
  director: 'c',
  studio: 'd',
  genre: 'e',
};
const CODE_FIELD: Readonly<Record<string, number>> = { a: 0, b: 1, c: 2, d: 3, e: 4 };

/** A usable name: a string with something in it, trimmed. */
export function cleanName(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const name = value.trim();
  return name === '' ? null : name;
}

function addKey(keys: string[], field: Field, value: unknown): void {
  const name = cleanName(value);
  if (name === null) return;
  const key = FIELD_CODE[field] + name;
  if (!keys.includes(key)) keys.push(key);
}

function featureKeys(title: TitleFeatures): string[] {
  const keys: string[] = [];
  addKey(keys, 'series', title.series);
  if (Array.isArray(title.cast)) for (const name of title.cast) addKey(keys, 'person', name);
  addKey(keys, 'director', title.director);
  addKey(keys, 'studio', title.studio);
  if (Array.isArray(title.genres)) for (const name of title.genres) addKey(keys, 'genre', name);
  return keys;
}

const byCodeUnit = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export function buildModel(titles: readonly TitleFeatures[], fieldWeights: FieldWeights): Model {
  // One row per id: the first title with an id is the title.
  const rows: Array<{ readonly id: string; readonly keys: string[] }> = [];
  const seen = new Set<string>();
  if (Array.isArray(titles)) {
    for (const title of titles) {
      if (title == null || typeof title.id !== 'string' || seen.has(title.id)) continue;
      seen.add(title.id);
      rows.push({ id: title.id, keys: featureKeys(title) });
    }
  }
  rows.sort((a, b) => byCodeUnit(a.id, b.id));
  const size = rows.length;

  // In how many titles each feature occurs.
  const counts = new Map<string, number>();
  let total = 0;
  for (const row of rows) {
    total += row.keys.length;
    for (const key of row.keys) counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const keys = [...counts.keys()].sort(byCodeUnit);
  const featureCount = keys.length;
  const numberOf = new Map<string, number>();
  const featureField = new Uint8Array(featureCount);
  const featureName: string[] = new Array<string>(featureCount);
  const featureIdf = new Float64Array(featureCount);
  /** Field weight x idf: a title's component before it is scaled. */
  const raw = new Float64Array(featureCount);
  for (let f = 0; f < featureCount; f++) {
    const key = keys[f]!;
    const field = CODE_FIELD[key[0]!]!;
    const idf = Math.log((size + 1) / (counts.get(key)! + 1)) + 1;
    numberOf.set(key, f);
    featureField[f] = field;
    featureName[f] = key.slice(1);
    featureIdf[f] = idf;
    raw[f] = fieldWeights[FIELDS[field]!] * idf;
  }

  const ids: string[] = new Array<string>(size);
  const indexOf = new Map<string, number>();
  const offsets = new Uint32Array(size + 1);
  const features = new Uint32Array(total);
  const weights = new Float64Array(total);
  let at = 0;
  for (let i = 0; i < size; i++) {
    const row = rows[i]!;
    ids[i] = row.id;
    indexOf.set(row.id, i);
    offsets[i] = at;
    const own = row.keys.map((key) => numberOf.get(key)!).sort((a, b) => a - b);
    let square = 0;
    for (const f of own) square += raw[f]! * raw[f]!;
    const length = Math.sqrt(square);
    for (const f of own) {
      features[at] = f;
      weights[at] = length > 0 ? raw[f]! / length : 0;
      at++;
    }
  }
  offsets[size] = at;

  return {
    size,
    ids,
    indexOf,
    featureCount,
    featureField,
    featureName,
    featureIdf,
    offsets,
    features,
    weights,
    featureOf: (field, name) => numberOf.get(FIELD_CODE[field] + name),
  };
}

/**
 * The cosine of every title with a vector over the features, rounded.
 * `length` is the vector's own length; 0 means there is no vector, and every
 * score is 0.
 */
export function scoreAll(model: Model, vector: Float64Array, length: number): Float64Array {
  const scores = new Float64Array(model.size);
  if (!(length > 0)) return scores;
  const { offsets, features, weights } = model;
  for (let i = 0; i < model.size; i++) {
    let dot = 0;
    for (let k = offsets[i]!, end = offsets[i + 1]!; k < end; k++) dot += vector[features[k]!]! * weights[k]!;
    scores[i] = roundScore(dot / length);
  }
  return scores;
}

/** A title's component for a feature, or 0 when it does not have it. Binary search. */
export function componentOf(model: Model, title: number, feature: number): number {
  let lo = model.offsets[title]!;
  let hi = model.offsets[title + 1]! - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const f = model.features[mid]!;
    if (f < feature) lo = mid + 1;
    else if (f > feature) hi = mid - 1;
    else return model.weights[mid]!;
  }
  return 0;
}

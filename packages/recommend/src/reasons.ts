import { GENRE, componentOf, type Model } from './model';
import { EXCLUSION_CAUSES, type FeatureSource, type Profile, type SignalTitle } from './profile';
import type { Reason, ReasonSource, ScoreBreakdown, ScoreTerm, SharedFeature, TermSource } from './types';
import { FIELDS, MAX_REASON_GENRES, REASON_MIN_SHARE, roundScore } from './weights';

/*
 * From numbers to something that can be said. A score is a sum of terms, one
 * per feature of the title; a reason is the term (or, for genres, the group
 * of terms) that is both strong and specific, traced back to the signal that
 * put it into the profile.
 */

/** A feature that speaks for a title, and how much. */
interface Part {
  readonly feature: number;
  readonly strength: number;
}

/** One thing that could be named as the reason. */
interface Group {
  /** Lower is more specific. 0: something the user follows; then the fields in order. */
  readonly tier: number;
  readonly strength: number;
  /** The feature; -1 for the genres taken together. */
  readonly feature: number;
}

const bySpecificity = (a: Group, b: Group) => a.tier - b.tier || b.strength - a.strength || a.feature - b.feature;
const byStrength = (a: Part, b: Part) => b.strength - a.strength || a.feature - b.feature;

/**
 * Folds the genres into one group and leaves every other feature its own.
 * `followed` lifts a feature to the top tier.
 */
function toGroups(model: Model, parts: readonly Part[], followed?: ReadonlySet<number>): Group[] {
  const groups: Group[] = [];
  let genres = 0;
  for (const part of parts) {
    const field = model.featureField[part.feature]!;
    if (field === GENRE) genres += part.strength;
    else
      groups.push({
        tier: followed?.has(part.feature) ? 0 : field + 1,
        strength: part.strength,
        feature: part.feature,
      });
  }
  if (genres > 0) groups.push({ tier: GENRE + 1, strength: genres, feature: -1 });
  return groups;
}

/** The most specific of the groups that carry at least `REASON_MIN_SHARE` of the strongest. */
function choose(groups: readonly Group[]): Group | null {
  let most = 0;
  for (const group of groups) most = Math.max(most, group.strength);
  let best: Group | null = null;
  for (const group of groups) {
    if (group.strength < most * REASON_MIN_SHARE) continue;
    if (best === null || bySpecificity(group, best) < 0) best = group;
  }
  return best;
}

/** Says a group as data. `parts` are the features it was made of. */
function describe(model: Model, group: Group, parts: readonly Part[]): SharedFeature {
  if (group.feature < 0) {
    const genres = parts
      .filter((part) => model.featureField[part.feature] === GENRE)
      .sort(byStrength)
      .slice(0, MAX_REASON_GENRES)
      .map((part) => model.featureName[part.feature]!);
    return { kind: 'sharedGenres', genres };
  }
  const name = model.featureName[group.feature]!;
  switch (FIELDS[model.featureField[group.feature]!]) {
    case 'series':
      return { kind: 'sameSeries', series: name };
    case 'person':
      return { kind: 'samePerson', name };
    case 'director':
      return { kind: 'sameDirector', name };
    default:
      return { kind: 'sameStudio', name };
  }
}

/** What two titles share: each common feature with the product of their components. */
function sharedParts(model: Model, a: number, b: number): Part[] {
  const { offsets, features, weights } = model;
  const parts: Part[] = [];
  let i = offsets[a]!;
  let j = offsets[b]!;
  const endA = offsets[a + 1]!;
  const endB = offsets[b + 1]!;
  while (i < endA && j < endB) {
    const fa = features[i]!;
    const fb = features[j]!;
    if (fa < fb) i++;
    else if (fa > fb) j++;
    else {
      const strength = weights[i]! * weights[j]!;
      if (strength > 0) parts.push({ feature: fa, strength });
      i++;
      j++;
    }
  }
  return parts;
}

/** The reason two titles are alike, and what else they share. `null` when they share nothing. */
export function similarityReason(
  model: Model,
  a: number,
  b: number,
): { reason: SharedFeature; also: SharedFeature[] } | null {
  const parts = sharedParts(model, a, b);
  const groups = toGroups(model, parts);
  const best = choose(groups);
  if (best === null) return null;
  return {
    reason: describe(model, best, parts),
    also: groups
      .filter((group) => group !== best)
      .sort(bySpecificity)
      .map((group) => describe(model, group, parts)),
  };
}

/** Favourites before finished titles, then by id. */
const sourceOrder = (a: SignalTitle, b: SignalTitle) =>
  (a.label === 'favourite' ? 0 : 1) - (b.label === 'favourite' ? 0 : 1) || a.index - b.index;

function toSource(model: Model, title: SignalTitle): ReasonSource {
  return { titleId: model.ids[title.index]!, signal: title.label === 'finished' ? 'finished' : 'favourite' };
}

/** The signal title that put the most of a feature into the profile. */
function strongestSource(sources: readonly FeatureSource[] | undefined): SignalTitle | null {
  let best: SignalTitle | null = null;
  let most = 0;
  for (const { title, component } of sources ?? []) {
    if (title.label === null) continue;
    const value = title.weight * component;
    if (best === null || value > most || (value === most && sourceOrder(title, best) < 0)) {
      best = title;
      most = value;
    }
  }
  return best;
}

const FOLLOWED = ['followedSeries', 'followedPerson', 'followedDirector', 'followedStudio', 'followedGenre'] as const;

/**
 * The signal title that shares the most telling genres with a title: the one
 * whose common genres add the most to the score, whoever put them into the
 * profile. `parts` are the genres that speak for the title.
 */
function genreSource(model: Model, profile: Profile, title: number, parts: readonly Part[]) {
  const sources = profile.sources();
  /** Per signal title: what the shared genres add in all, and what the title itself put in. */
  const sums = new Map<SignalTitle, { shared: number; own: number }>();
  for (const part of parts) {
    const mine = componentOf(model, title, part.feature);
    for (const { title: other, component } of sources.get(part.feature) ?? []) {
      if (other.label === null) continue;
      const sum = sums.get(other) ?? { shared: 0, own: 0 };
      sum.shared += part.strength;
      sum.own += other.weight * component * mine;
      sums.set(other, sum);
    }
  }
  let best: { readonly title: SignalTitle; readonly shared: number; readonly own: number } | null = null;
  for (const [other, sum] of sums) {
    const order = best === null ? -1 : best.shared - sum.shared || best.own - sum.own || sourceOrder(other, best.title);
    if (order < 0) best = { title: other, ...sum };
  }
  return best;
}

/**
 * Why a title is recommended to the user the profile describes. `null` when
 * nothing speaks for it (its score is not above 0).
 */
export function tasteReason(model: Model, profile: Profile, title: number): Reason | null {
  const { offsets, features, weights, featureField } = model;

  // What speaks for the title: every feature the profile is, on balance, for.
  const parts: Part[] = [];
  for (let k = offsets[title]!, end = offsets[title + 1]!; k < end; k++) {
    const strength = profile.vector[features[k]!]! * weights[k]!;
    if (strength > 0) parts.push({ feature: features[k]!, strength });
  }
  // A series, a person, a director or a studio stands for itself. Genres stand together, but only as
  // far as one title of the user's own shares them: that is all a reason can name.
  const groups = toGroups(
    model,
    parts.filter((part) => featureField[part.feature] !== GENRE),
    profile.followed,
  );
  const genreParts = parts.filter((part) => featureField[part.feature] === GENRE);
  for (const part of genreParts) {
    if (profile.followed.has(part.feature)) {
      groups.push({ tier: 0, strength: part.strength, feature: part.feature });
    }
  }
  const genres = genreSource(
    model,
    profile,
    title,
    genreParts.filter((part) => !profile.followed.has(part.feature)),
  );
  if (genres !== null) groups.push({ tier: GENRE + 1, strength: genres.shared, feature: -1 });

  const best = choose(groups);
  if (best === null) return null;
  if (best.tier === 0) {
    return { kind: FOLLOWED[featureField[best.feature]!]!, name: model.featureName[best.feature]! };
  }

  // Trace it to one title of the user's own.
  const source = best.feature < 0 ? (genres?.title ?? null) : strongestSource(profile.sources().get(best.feature));
  if (source === null) return null;

  // What the two share, as far as it speaks for the title.
  const wanted = new Set(parts.map((part) => part.feature));
  const shared = sharedParts(model, title, source.index).filter((part) => wanted.has(part.feature));
  const common = toGroups(model, shared);
  const named = common.find((group) => group.feature === best.feature);
  if (named === undefined) return null;
  return {
    ...describe(model, named, shared),
    source: toSource(model, source),
    also: common
      .filter((group) => group !== named)
      .sort(bySpecificity)
      .map((group) => describe(model, group, shared)),
  };
}

/** A score taken apart into its terms and their sources. */
export function breakdown(model: Model, profile: Profile, title: number): ScoreBreakdown {
  const { offsets, features, weights } = model;
  const length = profile.length;
  const sources = profile.sources();
  const terms: ScoreTerm[] = [];
  /** Summed exactly as a ranking sums it, so that the two report the same number. */
  let dot = 0;

  for (let k = offsets[title]!, end = offsets[title + 1]!; k < end; k++) {
    const feature = features[k]!;
    const weight = weights[k]!;
    const direction = length > 0 ? profile.vector[feature]! / length : 0;
    const contribution = direction * weight;
    dot += profile.vector[feature]! * weight;

    const parts: TermSource[] = [];
    if (length > 0) {
      if (profile.followed.has(feature)) {
        parts.push({ signal: 'follow', titleId: null, contribution: (profile.weights.follow * weight) / length });
      }
      for (const { title: other, component } of sources.get(feature) ?? []) {
        for (const signal of other.signals) {
          const value = (profile.weights[signal] * component * weight) / length;
          if (value !== 0) parts.push({ signal, titleId: model.ids[other.index]!, contribution: value });
        }
      }
    }
    // A stable sort: equal parts stay in the order they were found in.
    parts.sort((a, b) => Math.abs(b.contribution) - Math.abs(a.contribution));

    terms.push({
      field: FIELDS[model.featureField[feature]!]!,
      name: model.featureName[feature]!,
      idf: model.featureIdf[feature]!,
      weight,
      profile: direction,
      contribution,
      sources: parts,
    });
  }
  // Stable again: equal terms stay in feature order.
  terms.sort((a, b) => b.contribution - a.contribution || b.weight - a.weight);

  const cause = profile.exclusion[title]!;
  return {
    id: model.ids[title]!,
    score: length > 0 ? roundScore(dot / length) : 0,
    excluded: cause === 0 ? null : EXCLUSION_CAUSES[cause - 1]!,
    terms,
  };
}

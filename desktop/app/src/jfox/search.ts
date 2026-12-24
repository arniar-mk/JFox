// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// Search semantics on the title index (spec M8 3.9), the same as the UI's MockApi
// (apps/ui/src/data/mock/search.ts, `matches` and `relevance`), with one addition: what a
// live search found. What is searched live on the sources has hits, the titles its answers
// became; a keyword matches its hits, and a person, series, director, studio or genre
// matches its hits where the title's own field is unknown. Unwanted (negated), such a
// value excludes every title its hits name, whatever the title's own field says: list
// items carry no cast, so the index alone cannot tell who is in them.
//
// People, series, directors, studios and genres are compared by who or what they are
// (EntityStore.keyOf), whichever of its names a token or a title has. A label with other
// names in brackets is of the one before them. The rest is text.
//
// Pure functions; this module does not import 'electron'.
import { badRequest } from './errors.js';
import { cleanName, createNameIndex, dialogueShare, foldName, foldText, nameParts, type NameKind } from './libs.js';
import type { ContentKind, FilterToken, SubtitleSummary, TitleQuery, TitleSummary } from './types.js';

export const MAX_TOKENS = 32;
/** Words and names one request searches the sources for. */
export const MAX_LIVE_WORDS = 8;
export const MAX_RESULTS = 2000;
const MAX_ID = 512;
const KINDS: readonly ContentKind[] = ['live-action', 'animation'];

const HIGH_DIALOGUE = 0.2;
const LOW_DIALOGUE = 0.15;
const shareOf = (title: Indexed) => (title.subtitles ? dialogueShare(title.subtitles.band, title.subtitles.durationMs) : -1);
const sourceCountOf = (title: Indexed) => title.sourceCount ?? 1;
const runtimeKnown = (title: Indexed) => title.runtimeMinutes !== null && title.runtimeMinutes > 0;
const qualityTie = (title: Indexed) => (title.summary.editions?.length ?? 0) + (title.subtitles ? 1 : 0);

/** A title of the pool with everything matching reads. */
export interface Indexed {
  readonly id: string;
  readonly kind: ContentKind;
  readonly code: string | null;
  readonly names: readonly string[];
  readonly cast: readonly string[];
  readonly series: string | null;
  readonly studio: string | null;
  readonly director: string | null;
  readonly genres: readonly string[];
  readonly releaseDate: string | null;
  readonly runtimeMinutes: number | null;
  readonly subtitles?: SubtitleSummary | null;
  readonly sourceCount?: number;
  readonly seenAt?: string | null;
  readonly hotRank?: number;
  readonly summary: TitleSummary;
}

/** One key for all names of the same person, series, director, studio or genre. */
export type KeyOf = (kind: NameKind, value: string) => string;

/** Where the one with this key stands in the maps and sets of an EntityMatchContext. */
export const nameKey = (kind: NameKind, key: string): string => kind + '\0' + key;

/** Who the names in a request are, and what the sources gave for them, by `nameKey`. */
export interface EntityMatchContext {
  /** EntityStore.keyOf. Without it a name is told by its spelling, a genre also by the table of @jfox/names. */
  readonly keyOf?: KeyOf;
  /** EntityStore.namesOf: every name of a person, as written. */
  readonly namesOf?: (kind: NameKind, value: string) => readonly string[];
  /** Titles on the pages the sources keep of it. */
  readonly entityHits?: Hits;
  /** Titles a search for its names found, where there was no page or nothing on it. Without either, the hits of the token's own words count. */
  readonly nameHits?: Hits;
  /** People who were searched for by their names. A title found so must have one of these in its own name. */
  readonly strictFallback?: ReadonlySet<string>;
}

/** Per-query upstream ordering hints derived from live source answers. */
export interface SearchRanking {
  /** What the list shows already: title id → its place, which it keeps in every order. What is new comes after it. */
  readonly shown?: ReadonlyMap<string, number>;
  /** Combined upstream rank (0 = best) from live word/category calls for this query. */
  readonly liveRank?: ReadonlyMap<string, number>;
  /** True when upstream live calls themselves were sorted by newest (e.g. post_date/released_at/release_date). */
  readonly liveSortedNewest?: boolean;
  readonly entity?: EntityMatchContext;
}

/** What was searched live → ids of the titles found. */
export type Hits = ReadonlyMap<string, ReadonlySet<string>>;

type Value = Record<string, unknown>;
const STRING_TYPES = new Set(['keyword', 'code', 'person', 'series', 'director', 'studio', 'genre', 'subtitleLanguage', 'similarTo']);
const YEAR_TYPES = new Set(['releasedFrom', 'releasedUntil']);
const MINUTE_TYPES = new Set(['maxRuntime', 'minRuntime']);

/** Checks a SearchRequest (TitleQuery) as it came over the wire, or 400. */
export function readQuery(input: unknown): TitleQuery {
  const given = input && typeof input === 'object' && !Array.isArray(input) ? (input as Value) : null;
  if (!given || !Array.isArray(given.tokens) || given.tokens.length > MAX_TOKENS) throw badRequest('tokens must be an array of at most ' + MAX_TOKENS);
  const tokens = given.tokens.map((raw): FilterToken => {
    const token = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Value) : {};
    const type = String(token.type);
    if (token.negated !== undefined && token.negated !== true) throw badRequest('negated must be true or absent');
    const negated = token.negated === true ? { negated: true as const } : {};
    if (STRING_TYPES.has(type) || type === 'kind') {
      if (typeof token.value !== 'string' || token.value.length < 1 || token.value.length > 256) throw badRequest(type + ' needs a value of 1 to 256 characters');
      if (type === 'kind' && !KINDS.includes(token.value as ContentKind)) throw badRequest('unknown kind');
      if (type === 'code' && token.variant !== undefined && (typeof token.variant !== 'string' || token.variant.length > 256)) throw badRequest('variant must be a string');
      return { ...token, type, value: token.value, ...negated } as FilterToken;
    }
    if (YEAR_TYPES.has(type)) {
      if (!Number.isInteger(token.year)) throw badRequest(type + ' needs a year');
      return { type, year: Number(token.year), ...negated } as FilterToken;
    }
    if (MINUTE_TYPES.has(type)) {
      if (!Number.isInteger(token.minutes) || Number(token.minutes) < 0) throw badRequest(type + ' needs minutes');
      return { type, minutes: Number(token.minutes), ...negated } as FilterToken;
    }
    if (type === 'hasSubtitles') return { type, ...negated } as FilterToken;
    if (type === 'dialogue') {
      if (token.level !== 'high' && token.level !== 'low') throw badRequest('dialogue needs a level');
      return { type, level: token.level, ...negated } as FilterToken;
    }
    throw badRequest('unknown token type');
  });
  if (given.kind !== undefined && !KINDS.includes(given.kind as ContentKind)) throw badRequest('unknown kind');
  if (given.sort !== undefined && !['relevance', 'popular', 'newest', 'longest', 'shortest', 'dialogue'].includes(String(given.sort))) throw badRequest('unknown sort');
  if (given.limit !== undefined && (!Number.isInteger(given.limit) || Number(given.limit) < 0 || Number(given.limit) > MAX_RESULTS)) throw badRequest('limit must be 0 to ' + MAX_RESULTS);
  if (given.offset !== undefined && (!Number.isInteger(given.offset) || Number(given.offset) < 0)) throw badRequest('offset must be a non-negative integer');
  const isId = (id: unknown) => typeof id === 'string' && id.length >= 1 && id.length <= MAX_ID;
  if (given.shown !== undefined && (!Array.isArray(given.shown) || given.shown.length > MAX_RESULTS || !given.shown.every(isId))) throw badRequest('shown must hold at most ' + MAX_RESULTS + ' ids');
  return {
    tokens,
    ...(given.kind !== undefined ? { kind: given.kind as ContentKind } : {}),
    ...(given.sort !== undefined ? { sort: given.sort as TitleQuery['sort'] } : {}),
    ...(given.limit !== undefined ? { limit: Number(given.limit) } : {}),
    ...(given.offset !== undefined ? { offset: Number(given.offset) } : {}),
    ...(given.shown !== undefined ? { shown: given.shown as string[] } : {}),
  };
}

/** The tokens that name somebody or something. A live hit stands in for the field where a title does not know it. */
type NameToken = Extract<FilterToken, { type: NameKind }>;
const NAME_TYPES: ReadonlySet<string> = new Set<NameKind>(['person', 'series', 'director', 'studio', 'genre']);
export const isName = (token: FilterToken): token is NameToken => NAME_TYPES.has(token.type);

/** Names nobody has said anything about: two are one when they are one name in another spelling. */
const bySpelling: KeyOf = createNameIndex([]).key;

/** What is written without spaces: Chinese characters, kana, hangul. */
const CHARACTERS = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/;
const WORDS = /(?:(?![\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af])[\p{L}\p{N}\p{M}])+/gu;
const wordsOf = (text: string): readonly string[] => foldText(text).match(WORDS) ?? [];
/** With a space on either side, so that only whole words are found in it. */
const spaced = (text: string) => ' ' + wordsOf(text).join(' ') + ' ';

/**
 * The names to look for somebody by, each without what stands in brackets. One Latin word
 * (`Hana`) may be anybody, or a part of other words: a person who has a name in characters,
 * or one of several words, is not looked for by it.
 */
export function tellingNames(kind: NameKind, names: readonly string[]): readonly string[] {
  const all = names.map((name) => cleanName(nameParts(kind, name)[0] ?? name));
  if (kind !== 'person' && kind !== 'director') return all;
  const telling = all.filter((name) => CHARACTERS.test(name) || wordsOf(name).length > 1);
  return telling.length ? telling : all;
}

/** Tells whether a text has one of these names of somebody in it: in characters anywhere, in Latin letters as whole words. */
export function nameFinder(kind: NameKind, names: readonly string[]): (text: string) => boolean {
  const telling = tellingNames(kind, names);
  const anywhere = telling.filter((name) => CHARACTERS.test(name)).map((name) => foldName(kind, name)).filter(Boolean);
  const asWords = telling.filter((name) => !CHARACTERS.test(name) && wordsOf(name).length).map(spaced);
  return (text) => anywhere.some((name) => foldName(kind, text).includes(name)) || asWords.some((name) => spaced(text).includes(name));
}

/** Something a request names that the sources are asked for. */
export interface LiveSubject {
  /** null: words, searched for as they are (a code, a keyword, a title that others are to be like). */
  readonly kind: NameKind | null;
  readonly value: string;
  readonly wanted: boolean;
}

/**
 * What to ask the sources for (step 1): the wanted codes (canonical), keywords, people,
 * series, directors, studios, genres and similarTo values, in order; then the unwanted
 * keywords, people, series, directors, studios and genres, whose live hits a negation
 * excludes. Each once, under whichever names it is given. `kindOf`: whether what others are
 * to be like is somebody or something with a name.
 */
export function liveSubjects(
  tokens: readonly FilterToken[],
  canonical: (code: string) => string | null,
  keyOf: KeyOf = bySpelling,
  kindOf: (value: string) => NameKind | null = () => null,
): LiveSubject[] {
  const subjects = new Map<string, LiveSubject>();
  const add = (at: string, subject: LiveSubject) => {
    if (!subjects.has(at)) subjects.set(at, subject);
  };
  for (const wanted of [true, false]) {
    for (const token of tokens) {
      if ((token.negated !== true) !== wanted) continue;
      const kind = isName(token) ? token.type : token.type === 'similarTo' && wanted ? kindOf(token.value) : null;
      if (kind !== null && 'value' in token) add(nameKey(kind, keyOf(kind, token.value)), { kind, value: token.value, wanted });
      else if (token.type === 'code' && wanted) {
        const value = canonical(token.value) ?? token.value;
        add(value, { kind: null, value, wanted });
      } else if (token.type === 'keyword' || (token.type === 'similarTo' && wanted)) add(token.value, { kind: null, value: token.value, wanted });
    }
  }
  return [...subjects.values()];
}

export interface Matcher {
  /** Whether a title satisfies one token, `negated` included. */
  holds(title: Indexed, token: FilterToken): boolean;
}

/** What a title says in the field for one kind of names. */
function labelsOf(title: Indexed, kind: NameKind): readonly string[] {
  if (kind === 'person') return title.cast;
  if (kind === 'genre') return title.genres;
  const label = title[kind];
  return label === null ? [] : [label];
}

/**
 * Step 3. What a token needs from the pool (the anchors of a similarTo, the canonical key
 * of a code, the folded keyword) and who a name is are worked out once per value, not
 * once per title.
 */
export function matcher(all: readonly Indexed[], hits: Hits, canonical: (code: string) => string | null, entity: EntityMatchContext = {}): Matcher {
  const once = <A extends string[], T>(work: (...values: A) => T) => {
    const known = new Map<string, T>();
    return (...values: A): T => {
      const at = values.join('\0');
      if (!known.has(at)) known.set(at, work(...values));
      return known.get(at) as T;
    };
  };
  const codeKey = once((value: string) => canonical(value) ?? value);
  const sameCode = (code: string | null, value: string) => code !== null && code === codeKey(value);
  const folded = once(foldText);
  const keyOf = once(entity.keyOf ?? bySpelling);
  /** Whether a title's own field names one of these; null when the title does not know the field. */
  const names = (title: Indexed, kind: NameKind, keys: ReadonlySet<string>): boolean | null => {
    const labels = labelsOf(title, kind);
    return labels.length ? labels.some((label) => keys.has(keyOf(kind, label))) : null;
  };
  const only = once((kind: NameKind, value: string): ReadonlySet<string> => new Set([keyOf(kind, value)]));
  /** The series and directors of the titles a similarTo value names. */
  const anchorsOf = once((value: string) => {
    const series = new Set<string>();
    const directors = new Set<string>();
    const kinds = ['series', 'person', 'director', 'studio'] as const;
    for (const other of all) {
      const named = other.id === value || sameCode(other.code, value) || other.names.includes(value) || kinds.some((kind) => names(other, kind, only(kind, value)));
      if (!named) continue;
      if (other.series !== null) series.add(keyOf('series', other.series));
      if (other.director !== null) directors.add(keyOf('director', other.director));
    }
    return { series, directors };
  });
  const finderOf = once((person: string) => nameFinder('person', entity.namesOf?.('person', person) ?? [person]));
  const matches = (title: Indexed, token: Exclude<FilterToken, NameToken>): boolean => {
    const year = title.releaseDate ? Number(title.releaseDate.slice(0, 4)) : null;
    switch (token.type) {
      case 'keyword': {
        const needle = folded(token.value);
        const haystack = [title.code, ...title.names, ...title.cast, title.series, title.studio, title.director, ...title.genres];
        return haystack.some((value) => typeof value === 'string' && foldText(value).includes(needle)) || (hits.get(token.value)?.has(title.id) ?? false);
      }
      case 'kind':
        return title.kind === token.value;
      case 'code':
        // A variant (JFX-204-C) never makes another title.
        return sameCode(title.code, token.value);
      case 'releasedFrom':
        return year !== null && year >= token.year;
      case 'releasedUntil':
        return year !== null && year <= token.year;
      case 'maxRuntime':
        return title.runtimeMinutes !== null && title.runtimeMinutes <= token.minutes;
      case 'minRuntime':
        return title.runtimeMinutes !== null && title.runtimeMinutes >= token.minutes;
      case 'subtitleLanguage':
        return title.subtitles != null && title.subtitles.languages.includes(token.value);
      case 'hasSubtitles':
        return title.subtitles != null;
      case 'dialogue': {
        const value = shareOf(title);
        if (value < 0) return false;
        return token.level === 'high' ? value >= HIGH_DIALOGUE : value < LOW_DIALOGUE;
      }
      case 'similarTo': {
        const anchors = anchorsOf(token.value);
        return names(title, 'series', anchors.series) === true || names(title, 'director', anchors.directors) === true;
      }
    }
  };
  return {
    holds(title, token) {
      if (!isName(token)) return matches(title, token) !== (token.negated === true);
      const at = nameKey(token.type, keyOf(token.type, token.value));
      const own = names(title, token.type, only(token.type, token.value));
      const pages = entity.entityHits?.get(at);
      const searched = entity.nameHits?.get(at);
      const named = own === true || (pages?.has(title.id) ?? false);
      const found = (searched ?? hits.get(token.value))?.has(title.id) ?? false;
      // Unwanted: a title the sources found for the value is out, whatever its own field
      // says (a list item carries no cast, so a known field may still be incomplete).
      if (token.negated) return !named && !found;
      // A search for a name also finds others: where the title says who is in it, that counts. With pages, it is asked for only when one of them has nothing.
      if (named || own === false || (pages && !searched) || !found) return named;
      return !entity.strictFallback?.has(at) || title.names.some(finderOf(token.value));
    },
  };
}

/** How strongly a request's words name a title (MockApi's relevance, preferring subtitled titles). */
export function relevance(title: Indexed, tokens: readonly FilterToken[]): number {
  let score = title.subtitles != null ? 0.5 : 0;
  for (const token of tokens) {
    if (token.type !== 'keyword' || token.negated) continue;
    const needle = foldText(token.value);
    const has = (value: string | null | undefined) => typeof value === 'string' && foldText(value).includes(needle);
    if (title.names.some((name) => foldText(name) === needle) || title.code === token.value) score += 6;
    else if (title.names.some(has) || has(title.code)) score += 4;
    else if (title.cast.some(has) || has(title.series) || has(title.director) || has(title.studio)) score += 2;
    else if (title.genres.some(has)) score += 1;
  }
  return score;
}

/** Newest first, unknown dates last, then last seen descending, then by id. */
export const newest = (a: Indexed, b: Indexed) =>
  (b.releaseDate ?? '').localeCompare(a.releaseDate ?? '') ||
  (b.seenAt ?? '').localeCompare(a.seenAt ?? '') ||
  a.id.localeCompare(b.id);

/** Steps 3 to 5: match, order, page. */
export function searchIndex(
  all: readonly Indexed[],
  query: TitleQuery,
  hits: Hits,
  canonical: (code: string) => string | null,
  ranking?: SearchRanking,
): { titles: TitleSummary[]; total: number } {
  const asked = query.tokens.some((token) => token.type === 'kind' && !token.negated);
  const pool = asked || query.kind === undefined ? all : all.filter((title) => title.kind === query.kind);
  const check = matcher(all, hits, canonical, ranking?.entity);
  let found = pool.filter((title) => query.tokens.every((token) => check.holds(title, token)));
  const liveRank = ranking?.liveRank;
  const byLiveRank = (a: Indexed, b: Indexed) => {
    const aLive = liveRank?.get(a.id);
    const bLive = liveRank?.get(b.id);
    return (aLive !== undefined ? 0 : 1) - (bLive !== undefined ? 0 : 1) || (aLive ?? Infinity) - (bLive ?? Infinity);
  };
  if (query.sort === 'dialogue') {
    found = [...found].sort((a, b) => shareOf(b) - shareOf(a) || newest(a, b));
  } else if (query.sort === 'longest') {
    found = [...found].sort(
      (a, b) =>
        (runtimeKnown(b) ? 1 : 0) - (runtimeKnown(a) ? 1 : 0) ||
        (b.runtimeMinutes ?? 0) - (a.runtimeMinutes ?? 0) ||
        sourceCountOf(b) - sourceCountOf(a) ||
        newest(a, b),
    );
  } else if (query.sort === 'shortest') {
    found = [...found].sort(
      (a, b) =>
        (runtimeKnown(b) ? 1 : 0) - (runtimeKnown(a) ? 1 : 0) ||
        (a.runtimeMinutes ?? 0) - (b.runtimeMinutes ?? 0) ||
        sourceCountOf(b) - sourceCountOf(a) ||
        newest(a, b),
    );
  } else if (query.sort === 'popular') {
    found = [...found].sort(
      (a, b) =>
        byLiveRank(a, b) ||
        (a.hotRank ?? Infinity) - (b.hotRank ?? Infinity) ||
        sourceCountOf(b) - sourceCountOf(a) ||
        qualityTie(b) - qualityTie(a) ||
        newest(a, b),
    );
  } else if (query.sort === 'relevance') {
    const score = new Map(
      found.map((title) => {
        const rank = liveRank?.get(title.id);
        const liveBonus = rank !== undefined ? 0.25 / (1 + rank * 0.1) : 0;
        return [title.id, relevance(title, query.tokens) + liveBonus];
      }),
    );
    found = [...found].sort((a, b) => (score.get(b.id) ?? 0) - (score.get(a.id) ?? 0) || sourceCountOf(b) - sourceCountOf(a) || newest(a, b));
  } else if (ranking?.liveSortedNewest && liveRank && liveRank.size > 0) {
    found = [...found].sort((a, b) => byLiveRank(a, b) || newest(a, b));
  } else {
    found = [...found].sort(newest);
  }
  const { shown } = ranking ?? {};
  if (shown?.size) {
    const placeOf = ({ id }: Indexed) => shown.get(id) ?? shown.size;
    found = [...found].sort((a, b) => placeOf(a) - placeOf(b));
  }
  const offset = query.offset ?? 0;
  const limit = query.limit ?? MAX_RESULTS;
  return { titles: found.slice(offset, offset + limit).map((title) => title.summary), total: found.length };
}

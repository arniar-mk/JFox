// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// Search semantics on the title index (spec M8 3.9), the same as the UI's MockApi
// (apps/ui/src/data/mock/search.ts, `matches` and `relevance`), with one addition: what a
// live search found. A word searched live on the sources has hits, the titles its answers
// became; a keyword matches its hits, and a person, series, director, studio or genre
// matches its hits where the title's own field is unknown. Unwanted (negated), such a
// value excludes every title its hits name, whatever the title's own field says: list
// items carry no cast, so the index alone cannot tell who is in them.
//
// Pure functions; this module does not import 'electron'.
import { foldEntityName, type EntityKind } from './entities.js';
import { badRequest } from './errors.js';
import { dialogueShare, foldText } from './libs.js';
import type { ContentKind, FilterToken, SubtitleSummary, TitleQuery, TitleSummary } from './types.js';

export const MAX_TOKENS = 32;
export const MAX_LIVE_WORDS = 8;
export const MAX_RESULTS = 2000;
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

/** Exact taxonomy page hits, alias folding and strict fallback controls for entity tokens. */
export interface EntityMatchContext {
  /** Exact verified taxonomy page hits keyed by `${type}\0${value}`. */
  readonly entityHits?: ReadonlyMap<string, ReadonlySet<string>>;
  /** Returns all folded aliases (via foldEntityName) for an entity token. */
  readonly aliasesOf?: (kind: EntityKind, value: string) => ReadonlySet<string>;
  /** Entity keys (`${type}\0${value}`) that fell back to fuzzy search and require strict name confirmation. */
  readonly strictFallback?: ReadonlySet<string>;
}

/** Per-query upstream ordering hints derived from live source answers. */
export interface SearchRanking {
  /** Combined upstream rank (0 = best) from live word/category calls for this query. */
  readonly liveRank?: ReadonlyMap<string, number>;
  /** True when upstream live calls themselves were sorted by newest (e.g. post_date/released_at/release_date). */
  readonly liveSortedNewest?: boolean;
  /** Exact taxonomy entity matching context when enabled sources provide entity pages. */
  readonly entity?: EntityMatchContext;
}

/** word → ids of the titles a live search for it found. */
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
  return {
    tokens,
    ...(given.kind !== undefined ? { kind: given.kind as ContentKind } : {}),
    ...(given.sort !== undefined ? { sort: given.sort as TitleQuery['sort'] } : {}),
    ...(given.limit !== undefined ? { limit: Number(given.limit) } : {}),
    ...(given.offset !== undefined ? { offset: Number(given.offset) } : {}),
  };
}

/** The token types whose unknown field a live hit stands in for. */
const FIELD_TYPES = new Set(['person', 'series', 'director', 'studio', 'genre']);
/** Searched live when unwanted too: what they exclude depends on what the sources say. */
const UNWANTED_LIVE = new Set(['keyword', ...FIELD_TYPES]);
const WANTED_LIVE = new Set(['keyword', ...FIELD_TYPES, 'similarTo']);

/**
 * The words to search live (step 1): values of the wanted code (canonical), keyword,
 * person, series, director, studio, genre and similarTo tokens, in order; then the values
 * of the unwanted keyword, person, series, director, studio and genre tokens, whose live
 * hits a negation excludes. Each once, at most 8.
 */
export function liveWords(tokens: readonly FilterToken[], canonical: (code: string) => string | null): string[] {
  const words: string[] = [];
  const add = (word: string) => {
    if (words.length < MAX_LIVE_WORDS && !words.includes(word)) words.push(word);
  };
  for (const token of tokens) {
    if (token.negated) continue;
    if (token.type === 'code') add(canonical(token.value) ?? token.value);
    else if (WANTED_LIVE.has(token.type)) add((token as { value: string }).value);
  }
  for (const token of tokens) if (token.negated && UNWANTED_LIVE.has(token.type)) add((token as { value: string }).value);
  return words;
}

export interface Matcher {
  /** Whether a title satisfies one token, `negated` included. */
  holds(title: Indexed, token: FilterToken): boolean;
}

/**
 * Step 3. What a token needs from the pool (the anchors of a similarTo, the canonical key
 * of a code, the folded keyword) is worked out once per value, not once per title.
 */
export function matcher(
  all: readonly Indexed[],
  hits: Hits,
  canonical: (code: string) => string | null,
  categoryHits?: Hits,
  entity?: EntityMatchContext,
): Matcher {
  const found = (value: string, id: string) => hits.get(value)?.has(id) ?? false;
  const once = <T>(work: (value: string) => T) => {
    const known = new Map<string, T>();
    return (value: string): T => {
      if (!known.has(value)) known.set(value, work(value));
      return known.get(value) as T;
    };
  };
  const keyOf = once((value) => canonical(value) ?? value);
  const sameCode = (code: string | null, value: string) => code !== null && code === keyOf(value);
  const folded = once(foldText);
  const aliasesFor = (kind: EntityKind, value: string): ReadonlySet<string> => {
    const resolved = entity?.aliasesOf?.(kind, value);
    if (resolved && resolved.size > 0) return resolved;
    const base = foldEntityName(value);
    return new Set(base ? [base] : []);
  };
  /** The series and directors of the titles a similarTo value names. */
  const anchorsOf = once((value) => {
    const series = new Set<string>();
    const directors = new Set<string>();
    for (const other of all) {
      const named = other.series === value || other.id === value || sameCode(other.code, value) || other.names.includes(value) || other.cast.includes(value) || other.director === value || other.studio === value;
      if (!named) continue;
      if (other.series !== null) series.add(other.series);
      if (other.director !== null) directors.add(other.director);
    }
    return { series, directors };
  });
  /** The field's own answer: true, false, or null when the title does not know the field. */
  const field = (title: Indexed, type: string, value: string): boolean | null => {
    switch (type) {
      case 'person': {
        if (!title.cast.length) return null;
        const aliases = aliasesFor('person', value);
        return title.cast.some((member) => aliases.has(foldEntityName(member)));
      }
      case 'genre':
        return title.genres.length ? title.genres.includes(value) : null;
      case 'series': {
        if (title.series === null) return null;
        return aliasesFor('series', value).has(foldEntityName(title.series));
      }
      case 'director': {
        if (title.director === null) return null;
        return aliasesFor('director', value).has(foldEntityName(title.director));
      }
      default: {
        if (title.studio === null) return null;
        return aliasesFor('studio', value).has(foldEntityName(title.studio));
      }
    }
  };
  const matches = (title: Indexed, token: FilterToken): boolean => {
    const year = title.releaseDate ? Number(title.releaseDate.slice(0, 4)) : null;
    switch (token.type) {
      case 'keyword': {
        const needle = folded(token.value);
        const haystack = [title.code, ...title.names, ...title.cast, title.series, title.studio, title.director, ...title.genres];
        return haystack.some((value) => typeof value === 'string' && foldText(value).includes(needle)) || found(token.value, title.id);
      }
      case 'kind':
        return title.kind === token.value;
      case 'code':
        // A variant (JFX-204-C) never makes another title.
        return sameCode(title.code, token.value);
      case 'person':
      case 'series':
      case 'director':
      case 'studio':
      case 'genre':
        return field(title, token.type, token.value) ?? found(token.value, title.id);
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
        return (title.series !== null && anchors.series.has(title.series)) || (title.director !== null && anchors.directors.has(title.director));
      }
    }
  };
  return {
    holds(title, token) {
      if (!token.negated) {
        if (token.type === 'genre' && categoryHits?.get(token.value)?.has(title.id)) return true;
        if (token.type === 'person' || token.type === 'series' || token.type === 'director' || token.type === 'studio') {
          const ekey = token.type + '\0' + token.value;
          const exactHits = entity?.entityHits?.get(ekey);
          if (exactHits) {
            return exactHits.has(title.id) || field(title, token.type, token.value) === true;
          }
          if (entity?.strictFallback?.has(ekey)) {
            const own = field(title, token.type, token.value);
            if (own !== null) return own;
            if (!found(token.value, title.id)) return false;
            if (token.type === 'person') {
              const aliases = aliasesFor('person', token.value);
              const foldedNames = title.names.map(foldEntityName);
              return [...aliases].some((alias) => alias.length > 0 && foldedNames.some((name) => name.includes(alias)));
            }
            return true;
          }
        }
        return matches(title, token);
      }
      // Unwanted: a title the sources found for the value is out, whatever its own field
      // says (a list item carries no cast, so a known field may still be incomplete).
      if (FIELD_TYPES.has(token.type)) return !(field(title, token.type, (token as { value: string }).value) === true || found((token as { value: string }).value, title.id));
      return !matches(title, token);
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
  categoryHits?: Hits,
  ranking?: SearchRanking,
): { titles: TitleSummary[]; total: number } {
  const asked = query.tokens.some((token) => token.type === 'kind' && !token.negated);
  const pool = asked || query.kind === undefined ? all : all.filter((title) => title.kind === query.kind);
  const check = matcher(all, hits, canonical, categoryHits, ranking?.entity);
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
  const offset = query.offset ?? 0;
  const limit = query.limit ?? MAX_RESULTS;
  return { titles: found.slice(offset, offset + limit).map((title) => title.summary), total: found.length };
}

import type { TextRange } from '@jfox/subtitle-core';
import type { ContentKind, LanguageCode, LocalizedText, TitleSummary } from './titles';

/** One condition a title is matched against. A plain-language request is interpreted into these. */
export type FilterCondition =
  | { readonly type: 'keyword'; readonly value: string }
  | { readonly type: 'kind'; readonly value: ContentKind }
  /**
   * A catalogue code, canonical (`JFX-204`). `variant`: what the request said
   * about the release beside the code (`JFX-204-C`: subtitled), as the codes
   * library names it (`sub`, `uncut+sub`, `cd2`). The work is the same: a
   * variant never makes another title.
   */
  | { readonly type: 'code'; readonly value: string; readonly variant?: string }
  | { readonly type: 'person'; readonly value: string }
  | { readonly type: 'series'; readonly value: string }
  | { readonly type: 'director'; readonly value: string }
  | { readonly type: 'studio'; readonly value: string }
  | { readonly type: 'genre'; readonly value: string }
  | { readonly type: 'releasedFrom'; readonly year: number }
  | { readonly type: 'releasedUntil'; readonly year: number }
  | { readonly type: 'maxRuntime'; readonly minutes: number }
  | { readonly type: 'minRuntime'; readonly minutes: number }
  | { readonly type: 'subtitleLanguage'; readonly value: LanguageCode }
  | { readonly type: 'hasSubtitles' }
  | { readonly type: 'dialogue'; readonly level: 'high' | 'low' }
  | { readonly type: 'similarTo'; readonly value: string };

/**
 * One structured filter: a condition, wanted or (`negated`) excluded. 不要演员甲
 * is `{ type: 'person', value: '演员甲', negated: true }`. `negated` is absent,
 * never `false`, on a wanted condition, so two equal filters serialise alike.
 */
export type FilterToken = FilterCondition & { readonly negated?: true };

/** Half-open `[start, end)` in UTF-16 code units of the request as typed. */
export type TextSpan = readonly [start: number, end: number];

export interface Interpretation {
  /** The request as typed. Every span refers to this string. */
  readonly text: string;
  /** In the order of the request. Nothing typed is dropped: what no rule knows is a `keyword`. */
  readonly tokens: readonly FilterToken[];
  /**
   * Where each token was read from: `spans[i]` is the stretch of `text`
   * behind `tokens[i]`, a 不要 in front of it included. Two tokens read from
   * one phrase (2020 到 2023 年: from and until) share a span.
   */
  readonly spans: readonly TextSpan[];
  /** An order the request asked for (最新, 对白最多), or `null`. An order the search has not is a keyword. */
  readonly sort: TitleQuery['sort'] | null;
  /** Words that carry no condition (我想看, 的片子, 和, a bracketed tag before a code) and repeats. */
  readonly ignored: readonly TextSpan[];
  /** What the interpreter did not understand: each is inside the span of a `keyword` token. */
  readonly remainder: readonly TextSpan[];
}

export interface TitleQuery {
  readonly tokens: readonly FilterToken[];
  /** The selected content kind. A `kind` token in `tokens` wins over it. */
  readonly kind?: ContentKind;
  /**
   * `relevance`: how strongly the request's words name a title, then upstream rank and newest.
   * `popular`: upstream hot/popular rank and multi-source consensus.
   * `newest`: release date descending, falling back to upstream newest / last seen.
   * `longest` / `shortest`: runtime minutes descending / ascending, unknown last.
   * `dialogue`: dialogue share descending. Default `newest`.
   */
  readonly sort?: 'relevance' | 'popular' | 'newest' | 'longest' | 'shortest' | 'dialogue';
  readonly limit?: number;
  readonly offset?: number;
  /**
   * The ids a list shows already, in its order: those that still match come
   * first and stay at their places, whatever `sort` says by now. What is new
   * comes after them. A list that grows sends it; at most 2000.
   */
  readonly shown?: readonly string[];
}

export interface TitleSearchResult {
  readonly titles: readonly TitleSummary[];
  /** Total number of matches, before `limit` and `offset`. */
  readonly total: number;
  /** True when the remote sources can still supply further pages for this search. */
  readonly hasMore?: boolean;
  /** True when a source did not answer and there is room for what it has: asked for more, it is asked again. */
  readonly unanswered?: boolean;
}

export interface CategoryOption {
  readonly label: string;
  readonly source?: string;
  readonly value?: string;
}

export interface SearchFacets {
  readonly categories: readonly CategoryOption[];
  readonly studios: readonly string[];
  readonly people: readonly string[];
  readonly series?: readonly string[];
  readonly directors?: readonly string[];
  readonly years: readonly number[];
}

export interface ActressEntry {
  readonly name: string;
  readonly avatarUrl: string | null;
  readonly workCount?: number;
  readonly source?: string;
  readonly aliases?: readonly string[];
}

export type ActressSort = 'popular' | 'count';

export interface ActressListRequest {
  readonly q?: string;
  readonly sort?: ActressSort;
  readonly cursor?: string;
  readonly limit?: number;
}

export interface ActressListPage {
  readonly items: readonly ActressEntry[];
  readonly nextCursor?: string;
  readonly hasMore: boolean;
}

export interface FacetSearchResult {
  readonly items: readonly string[];
}

export interface SubtitleQuery {
  readonly text: string;
  /** Languages to search. Default: all. */
  readonly languages?: readonly LanguageCode[];
  /** Restrict to one title (the player's own search). */
  readonly titleId?: string;
  /** With `titleId`: restrict to one episode. */
  readonly episodeId?: string;
  /** Restrict to these titles (the titles a set of filter tokens matched). */
  readonly titleIds?: readonly string[];
  readonly kind?: ContentKind;
  /** Lines answered with, 1 to `MAX_LINE_HITS` of `@jfox/subtitle-core`. Default 50. */
  readonly limit?: number;
}

export interface SubtitleHit {
  readonly title: TitleSummary;
  /** `null` for a film. */
  readonly episodeId: string | null;
  /** The episode's number, for display; `null` for a film or a special. */
  readonly episodeNumber: number | null;
  readonly cueIndex: number;
  readonly startMs: number;
  readonly endMs: number;
  readonly text: LocalizedText;
  /** Hit ranges per language, for highlighting. */
  readonly ranges: Readonly<Record<LanguageCode, readonly TextRange[]>>;
}

export interface SubtitleSearchResult {
  readonly hits: readonly SubtitleHit[];
  readonly total: number;
}

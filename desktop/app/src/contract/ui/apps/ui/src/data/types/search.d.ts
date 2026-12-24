import type { TextRange } from '../../../../../packages/subtitle-core/src/index.js';
import type { ContentKind, LanguageCode, LocalizedText, TitleSummary } from './titles.js';
export type FilterCondition = {
    readonly type: 'keyword';
    readonly value: string;
} | {
    readonly type: 'kind';
    readonly value: ContentKind;
} | {
    readonly type: 'code';
    readonly value: string;
    readonly variant?: string;
} | {
    readonly type: 'person';
    readonly value: string;
} | {
    readonly type: 'series';
    readonly value: string;
} | {
    readonly type: 'director';
    readonly value: string;
} | {
    readonly type: 'studio';
    readonly value: string;
} | {
    readonly type: 'genre';
    readonly value: string;
} | {
    readonly type: 'releasedFrom';
    readonly year: number;
} | {
    readonly type: 'releasedUntil';
    readonly year: number;
} | {
    readonly type: 'maxRuntime';
    readonly minutes: number;
} | {
    readonly type: 'minRuntime';
    readonly minutes: number;
} | {
    readonly type: 'subtitleLanguage';
    readonly value: LanguageCode;
} | {
    readonly type: 'hasSubtitles';
} | {
    readonly type: 'dialogue';
    readonly level: 'high' | 'low';
} | {
    readonly type: 'similarTo';
    readonly value: string;
};
export type FilterToken = FilterCondition & {
    readonly negated?: true;
};
export type TextSpan = readonly [start: number, end: number];
export interface Interpretation {
    readonly text: string;
    readonly tokens: readonly FilterToken[];
    readonly spans: readonly TextSpan[];
    readonly sort: TitleQuery['sort'] | null;
    readonly ignored: readonly TextSpan[];
    readonly remainder: readonly TextSpan[];
}
export interface TitleQuery {
    readonly tokens: readonly FilterToken[];
    readonly kind?: ContentKind;
    readonly sort?: 'relevance' | 'popular' | 'newest' | 'longest' | 'shortest' | 'dialogue';
    readonly limit?: number;
    readonly offset?: number;
    readonly shown?: readonly string[];
}
export interface TitleSearchResult {
    readonly titles: readonly TitleSummary[];
    readonly total: number;
    readonly hasMore?: boolean;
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
    readonly languages?: readonly LanguageCode[];
    readonly titleId?: string;
    readonly episodeId?: string;
    readonly titleIds?: readonly string[];
    readonly kind?: ContentKind;
    readonly limit?: number;
}
export interface SubtitleHit {
    readonly title: TitleSummary;
    readonly episodeId: string | null;
    readonly episodeNumber: number | null;
    readonly cueIndex: number;
    readonly startMs: number;
    readonly endMs: number;
    readonly text: LocalizedText;
    readonly ranges: Readonly<Record<LanguageCode, readonly TextRange[]>>;
}
export interface SubtitleSearchResult {
    readonly hits: readonly SubtitleHit[];
    readonly total: number;
}

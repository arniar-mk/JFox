import type { ContentKind, Interval, LanguageCode } from '../../../../../packages/subtitle-core/src/index.js';
export type { ContentKind, LanguageCode };
export type LocalizedText = Readonly<Partial<Record<LanguageCode, string>>>;
export type CoverPalette = readonly [string, string, string, string];
export interface CoverArt {
    readonly palette: CoverPalette | null;
    readonly imageUrl: string | null;
}
export interface SubtitleSummary {
    readonly languages: readonly LanguageCode[];
    readonly revision: number;
    readonly origin: 'library' | 'local';
    readonly updatedAt: string | null;
    readonly durationMs: number;
    readonly band: readonly Interval[];
}
export interface SubtitleCoverage {
    readonly total: number;
    readonly withSubtitles: number;
    readonly available: readonly boolean[];
}
export interface TitleRef {
    readonly id: string;
    readonly code: string | null;
    readonly name: LocalizedText;
}
export interface TitleSummary {
    readonly id: string;
    readonly kind: ContentKind;
    readonly code: string | null;
    readonly name: LocalizedText;
    readonly cast: readonly string[];
    readonly series: string | null;
    readonly releaseDate: string | null;
    readonly runtimeMinutes: number | null;
    readonly cover: CoverArt;
    readonly subtitles: SubtitleSummary | null;
    readonly episodeCount: number | null;
    readonly coverage: SubtitleCoverage | null;
    readonly editions?: readonly string[];
}
export interface Episode {
    readonly id: string;
    readonly season: number | null;
    readonly number: number | null;
    readonly label: string | null;
    readonly name: LocalizedText | null;
    readonly releaseDate: string | null;
    readonly runtimeMinutes: number | null;
    readonly subtitles: SubtitleSummary | null;
}
export interface TitleDetail extends TitleSummary {
    readonly studio: string | null;
    readonly director: string | null;
    readonly genres: readonly string[];
    readonly stills: readonly CoverArt[];
    readonly episodes: readonly Episode[];
    readonly similar: readonly Recommendation[];
    readonly hasMoreSimilar?: boolean;
}
export interface TitleRequest {
    readonly hidden?: readonly string[];
}
export interface PlayableRef {
    readonly titleId: string;
    readonly episodeId?: string | null;
}
export declare function playableKey(ref: PlayableRef): string;
export declare function hasSubtitles(title: Pick<TitleSummary, 'subtitles' | 'coverage'>): boolean;
export declare function isEpisodic(title: Pick<TitleSummary, 'episodeCount'>): boolean;
export declare function toTitleRef(title: Pick<TitleSummary, 'id' | 'code' | 'name'>): TitleRef;
export interface ReasonSource {
    readonly ref: TitleRef;
    readonly signal: 'favourite' | 'finished';
}
export type RecommendationReason = {
    readonly kind: 'followedPerson';
    readonly name: string;
} | {
    readonly kind: 'followedSeries';
    readonly name: string;
} | {
    readonly kind: 'sameSeriesAsFavourite';
    readonly ref: TitleRef;
    readonly series: string;
} | {
    readonly kind: 'sameSeriesAndDirectorAsWatched';
    readonly ref: TitleRef;
} | {
    readonly kind: 'sharedGenres';
    readonly ref: TitleRef;
    readonly genres: readonly string[];
} | {
    readonly kind: 'sameSeries';
    readonly series: string;
    readonly source?: ReasonSource;
} | {
    readonly kind: 'sameCast';
    readonly name: string;
    readonly source?: ReasonSource;
} | {
    readonly kind: 'sameDirector';
    readonly name: string;
    readonly source?: ReasonSource;
} | {
    readonly kind: 'sameStudio';
    readonly name: string;
    readonly source?: ReasonSource;
} | {
    readonly kind: 'sameGenres';
    readonly genres: readonly string[];
} | {
    readonly kind: 'followedStudio';
    readonly name: string;
} | {
    readonly kind: 'followedDirector';
    readonly name: string;
} | {
    readonly kind: 'followedGenre';
    readonly name: string;
} | {
    readonly kind: 'popular';
    readonly rank: number;
} | {
    readonly kind: 'related';
};
export interface Recommendation {
    readonly title: TitleSummary;
    readonly reason: RecommendationReason;
}
export interface SimilarTitlesPage {
    readonly items: readonly Recommendation[];
    readonly hasMore: boolean;
    readonly nextCursor?: string;
}

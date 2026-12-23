import type { SubtitlePackage } from '../../../../../packages/subtitle-core/src/index.js';
import type { ActressListPage, ApiTopic, AppLockStatus, AppUpdate, Catalog, ChartEntry, ContentKind, FacetSearchResult, HomeFeedChannel, HomeShelves, ImportedTrack, LanguageCode, NameGroup, NetworkConfig, PhoneAccess, PlayableRef, RepositoryCheck, SearchFacets, SharedUserState, Source, Stream, SubtitleImportResult, SubtitleLibraryStatus, SubtitleSearchResult, TitleDetail, TitleQuery, TitleSearchResult, TitleSummary, UserStateSaved } from '../types/index.js';
export interface ErrorEnvelope {
    readonly error: {
        readonly code: string;
        readonly messageKey: string;
        readonly retryable: boolean;
        readonly requestId: string;
        readonly operation?: string;
        readonly causeCategory?: string;
        readonly details?: Readonly<Record<string, unknown>>;
    };
}
export interface BackendEnv {
    readonly backend: 'jfox';
    readonly version: 1;
}
export type CatalogResponse = Catalog;
export interface TitleFeaturesWire {
    readonly id: string;
    readonly cast: readonly string[];
    readonly series: string | null;
    readonly studio: string | null;
    readonly director: string | null;
    readonly genres: readonly string[];
    readonly releaseDate: string | null;
    readonly hasSubtitles: boolean;
}
export type FeaturesResponse = {
    readonly revision: number;
    readonly kind: ContentKind;
    readonly mode: 'unchanged';
} | {
    readonly revision: number;
    readonly kind: ContentKind;
    readonly mode: 'changes';
    readonly upserted: readonly TitleFeaturesWire[];
    readonly removed: readonly string[];
} | {
    readonly revision: number;
    readonly kind: ContentKind;
    readonly mode: 'full';
    readonly titles: readonly TitleFeaturesWire[];
};
export type VocabularyResponse = {
    readonly revision: number;
    readonly unchanged: true;
} | {
    readonly revision: number;
    readonly unchanged: false;
    readonly people: readonly string[];
    readonly series: readonly string[];
    readonly directors: readonly string[];
    readonly studios: readonly string[];
    readonly genres: readonly string[];
    readonly codeLabels: readonly string[];
    readonly kinds: readonly ContentKind[];
};
export type FacetsResponse = SearchFacets;
export type FacetSearchResponse = FacetSearchResult;
export type ActressesResponse = ActressListPage;
export type NamesResponse = {
    readonly revision: number;
    readonly unchanged: true;
} | {
    readonly revision: number;
    readonly unchanged: false;
    readonly groups: readonly NameGroup[];
};
export interface HomeResponse {
    readonly latest: readonly TitleSummary[];
    readonly chart: readonly ChartEntry[];
    readonly nextCursor?: string;
    readonly feeds?: readonly HomeFeedChannel[];
}
export type HomeShelvesResponse = HomeShelves;
export interface SummariesRequest {
    readonly ids: readonly string[];
}
export interface SummariesResponse {
    readonly titles: readonly TitleSummary[];
}
export type TitleDetailWire = Omit<TitleDetail, 'similar' | 'hasMoreSimilar'> & {
    readonly relatedTitles?: readonly TitleSummary[];
};
export interface TitleResponse {
    readonly title: TitleDetailWire | null;
}
export type SimilarMatchHint = {
    readonly kind: 'related';
} | {
    readonly kind: 'sameCast';
    readonly name: string;
} | {
    readonly kind: 'sameStudio';
    readonly name: string;
} | {
    readonly kind: 'sameGenres';
    readonly genre: string;
};
export interface SimilarWireItem {
    readonly title: TitleSummary;
    readonly match?: SimilarMatchHint;
}
export interface MoreSimilarRequest {
    readonly exclude?: readonly string[];
    readonly limit?: number;
    readonly cursor?: string;
}
export interface MoreSimilarResponse {
    readonly items: readonly SimilarWireItem[];
    readonly nextCursor?: string;
    readonly hasMore: boolean;
}
export type SearchRequest = TitleQuery;
export type SearchResponse = TitleSearchResult;
export interface StreamsResponse {
    readonly streams: readonly Stream[];
}
export interface SourcesResponse {
    readonly sources: readonly Source[];
}
export interface EnabledRequest {
    readonly enabled: boolean;
}
export interface SourceResponse {
    readonly source: Source;
}
export interface InspectRequest {
    readonly address: string;
}
export type InspectResponse = RepositoryCheck;
export interface InstallRequest {
    readonly address: string;
    readonly ids: readonly string[];
}
export interface InstallResponse {
    readonly sources: readonly Source[];
}
export type LockResponse = AppLockStatus;
export interface PasscodeRequest {
    readonly passcode: string;
}
export interface VerifyResponse {
    readonly ok: boolean;
}
export interface SetPasscodeRequest {
    readonly passcode: string | null;
    readonly current?: string;
}
export interface ChangeEvent {
    readonly topic: ApiTopic;
}
export type NetworkConfigResponse = NetworkConfig;
export interface SetNetworkRequest {
    readonly proxyUrl: string | null;
}
export interface RestartResponse {
    readonly restarting: boolean;
}
export type UpdateResponse = AppUpdate;
export interface SetUpdateChecksRequest {
    readonly automatic: boolean;
}
export type PhoneAccessResponse = PhoneAccess;
export interface SetPhoneAccessRequest {
    readonly enabled: boolean;
}
export type UserStateResponse = SharedUserState;
export interface SaveUserStateRequest {
    readonly base: number;
    readonly state: Readonly<Record<string, unknown>>;
}
export type SaveUserStateResponse = UserStateSaved;
export type { SubtitlePackage } from '../../../../../packages/subtitle-core/src/index.js';
export type { ImportedTrack, SubtitleImportRequest, SubtitleImportResult, SubtitleLibraryStatus, SubtitleQuery, SubtitleSearchResult, } from '../types/index.js';
export type SubtitleLibraryResponse = SubtitleLibraryStatus;
export type SubtitleImportResponse = SubtitleImportResult;
export interface SubtitleRemoveRequest {
    readonly target: PlayableRef;
    readonly language?: LanguageCode;
}
export interface SubtitleRemoveResponse {
    readonly ok: boolean;
    readonly removed: readonly ImportedTrack[];
}
export interface SubtitleRestoreRequest {
    readonly target: PlayableRef;
    readonly track: ImportedTrack;
}
export interface SubtitleRestoreResponse {
    readonly ok: boolean;
}
export interface SubtitlePackageResponse {
    readonly package: SubtitlePackage | null;
}
export type SubtitleSearchResponse = SubtitleSearchResult;

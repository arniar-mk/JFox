import type { SubtitlePackage } from '../../../../packages/subtitle-core/src/index.js';
import type { ActressListPage, ActressListRequest, ApiTopic, AppLockStatus, AppUpdate, Catalog, ContentKind, HomeFeed, HomeFeedRequest, HomeLatestPage, HomeShelves, ImportedTrack, Interpretation, KnownNames, LanguageCode, NetworkConfig, PhoneAccess, PlayableRef, RepositoryCheck, SearchFacets, SharedUserState, SimilarTitlesPage, Source, Stream, SubtitleImportRequest, SubtitleImportResult, SubtitleLibraryStatus, SubtitleQuery, SubtitleSearchResult, TitleDetail, TitleQuery, TitleRequest, TitleSearchResult, TitleSummary, UserStateSaved } from './types/index.js';
export type ApiErrorCode = 'not-found' | 'invalid' | 'unavailable' | 'needs-verification' | 'throttled';
export declare class ApiError extends Error {
    readonly code: ApiErrorCode;
    readonly retryAfterMs: number | null;
    constructor(code: ApiErrorCode, message?: string, options?: {
        retryAfterMs?: number;
    });
}
export interface Api {
    getCatalog(): Promise<Catalog>;
    getHomeFeed(request: HomeFeedRequest): Promise<HomeFeed>;
    getMoreLatest?(request: {
        readonly kind: ContentKind;
        readonly cursor: string;
        readonly hidden?: readonly string[];
    }): Promise<HomeLatestPage>;
    getHomeShelves?(kind: ContentKind, source?: string): Promise<HomeShelves>;
    getTitle(id: string, options?: TitleRequest): Promise<TitleDetail | null>;
    getMoreSimilar?(request: {
        readonly id: string;
        readonly kind: ContentKind;
        readonly exclude: readonly string[];
        readonly hidden?: readonly string[];
        readonly limit?: number;
        readonly cursor?: string;
    }): Promise<SimilarTitlesPage>;
    getTitles(ids: readonly string[]): Promise<TitleSummary[]>;
    getStreams(ref: PlayableRef): Promise<Stream[]>;
    getNames?(): Promise<KnownNames>;
    interpretRequest(text: string): Promise<Interpretation>;
    searchTitles(query: TitleQuery): Promise<TitleSearchResult>;
    searchSubtitles(query: SubtitleQuery): Promise<SubtitleSearchResult>;
    getSearchFacets?(kind: ContentKind): Promise<SearchFacets>;
    searchFacetValues?(kind: ContentKind, facet: 'studio' | 'person', query: string): Promise<readonly string[]>;
    listActresses?(request?: ActressListRequest): Promise<ActressListPage>;
    getSubtitlePackage(ref: PlayableRef): Promise<SubtitlePackage | null>;
    getSubtitleLibrary(): Promise<SubtitleLibraryStatus>;
    syncSubtitleLibrary(): Promise<SubtitleLibraryStatus>;
    importSubtitles(request: SubtitleImportRequest): Promise<SubtitleImportResult>;
    removeImportedSubtitles(target: PlayableRef, language?: LanguageCode): Promise<readonly ImportedTrack[]>;
    restoreImportedSubtitles(target: PlayableRef, tracks: readonly ImportedTrack[]): Promise<void>;
    getSources(): Promise<Source[]>;
    setSourceEnabled(id: string, enabled: boolean): Promise<Source>;
    inspectRepository(address: string): Promise<RepositoryCheck>;
    installPlugins(address: string, pluginIds: readonly string[]): Promise<Source[]>;
    removeSource(id: string): Promise<void>;
    checkSource(id: string): Promise<Source>;
    verifySource(id: string): Promise<Source>;
    getPhoneAccess(): Promise<PhoneAccess>;
    setPhoneAccessEnabled(enabled: boolean): Promise<PhoneAccess>;
    approveDevice(id: string): Promise<PhoneAccess>;
    declineDevice(id: string): Promise<PhoneAccess>;
    removeDevice(id: string): Promise<PhoneAccess>;
    getAppLock(): Promise<AppLockStatus>;
    verifyAppLock(passcode: string): Promise<boolean>;
    setAppLock(passcode: string | null, current?: string): Promise<AppLockStatus>;
    unlockApp(passcode: string): Promise<AppLockStatus>;
    lockApp(): Promise<AppLockStatus>;
    getNetworkConfig?(): Promise<NetworkConfig>;
    setNetworkConfig?(proxyUrl: string | null): Promise<NetworkConfig>;
    restartApp?(): Promise<boolean>;
    getUpdate?(): Promise<AppUpdate>;
    checkUpdate?(): Promise<AppUpdate>;
    setUpdateChecks?(automatic: boolean): Promise<AppUpdate>;
    getUserState?(since?: number): Promise<SharedUserState>;
    saveUserState?(base: number, state: Readonly<Record<string, unknown>>): Promise<UserStateSaved>;
    watch(topic: ApiTopic, listener: () => void): () => void;
}

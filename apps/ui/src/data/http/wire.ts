/*
 * The wire contract of the desktop backend's JFox routes (/api/v1/jfox/*).
 * One definition for both sides: HttpApi imports it, and desktop/ type-checks
 * its routes against the generated snapshot of it (pnpm check:contract).
 * Types only: no runtime values.
 */
import type { SubtitlePackage } from '@jfox/subtitle-core';
import type {
  ActressListPage,
  ApiTopic,
  AppLockStatus,
  AppUpdate,
  Catalog,
  ChartEntry,
  ContentKind,
  FacetSearchResult,
  HomeFeedChannel,
  HomeShelves,
  ImportedTrack,
  LanguageCode,
  NameGroup,
  NetworkConfig,
  PhoneAccess,
  PlayableRef,
  RepositoryCheck,
  SearchFacets,
  SharedUserState,
  Source,
  Stream,
  SubtitleImportResult,
  SubtitleLibraryStatus,
  SubtitleSearchResult,
  TitleDetail,
  TitleQuery,
  TitleSearchResult,
  TitleSummary,
  UserStateSaved,
} from '../types';

/** Upstream's error envelope; every JFox route answers errors in it. */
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

/** S1 GET /__jfox/env.json: present only on a page served by JFox. */
export interface BackendEnv {
  readonly backend: 'jfox';
  readonly version: 1;
}

/** R1 GET /api/v1/jfox/catalog */
export type CatalogResponse = Catalog;

/** One title of the features pool: what @jfox/recommend and the follow shelf need. */
export interface TitleFeaturesWire {
  readonly id: string;
  readonly cast: readonly string[];
  readonly series: string | null;
  readonly studio: string | null;
  readonly director: string | null;
  readonly genres: readonly string[];
  /** ISO date, YYYY-MM-DD. */
  readonly releaseDate: string | null;
  readonly hasSubtitles: boolean;
}

/**
 * R2 GET /api/v1/jfox/catalog/features?kind=&since=
 * `full`: the whole pool. `changes`: what changed after `since` (upserted
 * titles replace or join the pool; removed ids leave it). `unchanged`: `since`
 * is the current revision.
 */
export type FeaturesResponse =
  | { readonly revision: number; readonly kind: ContentKind; readonly mode: 'unchanged' }
  | {
      readonly revision: number;
      readonly kind: ContentKind;
      readonly mode: 'changes';
      readonly upserted: readonly TitleFeaturesWire[];
      readonly removed: readonly string[];
    }
  | {
      readonly revision: number;
      readonly kind: ContentKind;
      readonly mode: 'full';
      readonly titles: readonly TitleFeaturesWire[];
    };

/** R3 GET /api/v1/jfox/catalog/vocabulary?kind=&since= */
export type VocabularyResponse =
  | { readonly revision: number; readonly unchanged: true }
  | {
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

/** R3b GET /api/v1/jfox/catalog/facets?kind= */
export type FacetsResponse = SearchFacets;

/** R3c GET /api/v1/jfox/catalog/facets/search?kind=&facet=&q= */
export type FacetSearchResponse = FacetSearchResult;

/** R3d GET /api/v1/jfox/actresses?q=&sort=&cursor=&limit= */
export type ActressesResponse = ActressListPage;

/**
 * R3e GET /api/v1/jfox/catalog/names?since=
 * Which names belong together. The same whatever language is asked for, so
 * `since` holds across a change of it. Topic `names` says when to ask again.
 */
export type NamesResponse =
  | { readonly revision: number; readonly unchanged: true }
  | { readonly revision: number; readonly unchanged: false; readonly groups: readonly NameGroup[] };

/** R4 GET /api/v1/jfox/home?kind=&feed=&category=&cursor= */
export interface HomeResponse {
  readonly latest: readonly TitleSummary[];
  readonly chart: readonly ChartEntry[];
  readonly nextCursor?: string;
  readonly feeds?: readonly HomeFeedChannel[];
}

/** R4b GET /api/v1/jfox/home/shelves?kind= */
export type HomeShelvesResponse = HomeShelves;

/** R5 POST /api/v1/jfox/titles/summaries */
export interface SummariesRequest {
  /** 1 to 2000 ids or codes as typed. */
  readonly ids: readonly string[];
}
export interface SummariesResponse {
  readonly titles: readonly TitleSummary[];
}

/** R6 GET /api/v1/jfox/titles/:id. `similar` is added by HttpApi. */
export type TitleDetailWire = Omit<TitleDetail, 'similar' | 'hasMoreSimilar'> & {
  /** Upstream source-native related titles (transient summaries, omitted when none). */
  readonly relatedTitles?: readonly TitleSummary[];
};
export interface TitleResponse {
  readonly title: TitleDetailWire | null;
}

/** R6b POST /api/v1/jfox/titles/:id/similar/more */
export type SimilarMatchHint =
  | { readonly kind: 'related' }
  | { readonly kind: 'sameCast'; readonly name: string }
  | { readonly kind: 'sameStudio'; readonly name: string }
  | { readonly kind: 'sameGenres'; readonly genre: string };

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

/** R7 POST /api/v1/jfox/titles/search */
export type SearchRequest = TitleQuery;
export type SearchResponse = TitleSearchResult;

/** R8 GET /api/v1/jfox/titles/:id/streams?episode= */
export interface StreamsResponse {
  readonly streams: readonly Stream[];
}

/** R12 GET /api/v1/jfox/sources */
export interface SourcesResponse {
  readonly sources: readonly Source[];
}

/** R13 POST /api/v1/jfox/sources/:id/enabled */
export interface EnabledRequest {
  readonly enabled: boolean;
}

/** R13, R14 */
export interface SourceResponse {
  readonly source: Source;
}

/** R17 POST /api/v1/jfox/repositories/inspect */
export interface InspectRequest {
  readonly address: string;
}
export type InspectResponse = RepositoryCheck;

/** R18 POST /api/v1/jfox/repositories/install */
export interface InstallRequest {
  readonly address: string;
  /** 1 to 16 distinct plugin ids from the last inspection of `address`. */
  readonly ids: readonly string[];
}
export interface InstallResponse {
  readonly sources: readonly Source[];
}

/** R19, R21, R22, R23 */
export type LockResponse = AppLockStatus;

/** R20 POST /api/v1/jfox/lock/verify, R22 POST /api/v1/jfox/lock/unlock */
export interface PasscodeRequest {
  readonly passcode: string;
}

/** R20 */
export interface VerifyResponse {
  readonly ok: boolean;
}

/** R21 POST /api/v1/jfox/lock/passcode */
export interface SetPasscodeRequest {
  readonly passcode: string | null;
  readonly current?: string;
}

/** R24 GET /api/v1/jfox/events: the data of each `change` event. */
export interface ChangeEvent {
  readonly topic: ApiTopic;
}

/** R25 GET /api/v1/jfox/network */
export type NetworkConfigResponse = NetworkConfig;
/** R26 POST /api/v1/jfox/network */
export interface SetNetworkRequest {
  readonly proxyUrl: string | null;
}
/** R27 POST /api/v1/jfox/app/restart */
export interface RestartResponse {
  readonly restarting: boolean;
}

/** R34 GET /api/v1/jfox/update, R35 POST /api/v1/jfox/update/check */
export type UpdateResponse = AppUpdate;
/** R36 POST /api/v1/jfox/update/automatic; answers `UpdateResponse`. */
export interface SetUpdateChecksRequest {
  readonly automatic: boolean;
}

/**
 * R37 GET /api/v1/jfox/phone-access. R38 POST …/enabled and R39-R41 POST
 * …/devices/:id/approve, /decline and /remove answer the same.
 */
export type PhoneAccessResponse = PhoneAccess;
/** R38 */
export interface SetPhoneAccessRequest {
  readonly enabled: boolean;
}

/** R42 GET /api/v1/jfox/user-state?since=<revision> */
export type UserStateResponse = SharedUserState;
/** R43 POST /api/v1/jfox/user-state */
export interface SaveUserStateRequest {
  /** The revision the change was made to. */
  readonly base: number;
  readonly state: Readonly<Record<string, unknown>>;
}
export type SaveUserStateResponse = UserStateSaved;

export type { SubtitlePackage } from '@jfox/subtitle-core';
export type {
  ImportedTrack,
  SubtitleImportRequest,
  SubtitleImportResult,
  SubtitleLibraryStatus,
  SubtitleQuery,
  SubtitleSearchResult,
} from '../types';

/** R28 GET /api/v1/jfox/subtitles/library & R29 POST /api/v1/jfox/subtitles/sync */
export type SubtitleLibraryResponse = SubtitleLibraryStatus;
/** R30 POST /api/v1/jfox/subtitles/import */
export type SubtitleImportResponse = SubtitleImportResult;
/** R31 POST /api/v1/jfox/subtitles/remove */
export interface SubtitleRemoveRequest {
  readonly target: PlayableRef;
  /** Absent: every language. */
  readonly language?: LanguageCode;
}
export interface SubtitleRemoveResponse {
  readonly ok: boolean;
  readonly removed: readonly ImportedTrack[];
}
/** R44 POST /api/v1/jfox/subtitles/restore: one language a request, which is no larger than the import was. */
export interface SubtitleRestoreRequest {
  readonly target: PlayableRef;
  readonly track: ImportedTrack;
}
export interface SubtitleRestoreResponse {
  readonly ok: boolean;
}
/** R32 GET /api/v1/jfox/subtitles/package?titleId=&episodeId= */
export interface SubtitlePackageResponse {
  readonly package: SubtitlePackage | null;
}
/** R33 POST /api/v1/jfox/subtitles/search */
export type SubtitleSearchResponse = SubtitleSearchResult;

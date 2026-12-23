import type { SubtitlePackage } from '@jfox/subtitle-core';
import type {
  ActressListPage,
  ActressListRequest,
  ApiTopic,
  AppLockStatus,
  AppUpdate,
  Catalog,
  ContentKind,
  HomeFeed,
  HomeFeedRequest,
  HomeLatestPage,
  HomeShelves,
  ImportedTrack,
  Interpretation,
  KnownNames,
  LanguageCode,
  NetworkConfig,
  PhoneAccess,
  PlayableRef,
  RepositoryCheck,
  SearchFacets,
  SharedUserState,
  SimilarTitlesPage,
  Source,
  Stream,
  SubtitleImportRequest,
  SubtitleImportResult,
  SubtitleLibraryStatus,
  SubtitleQuery,
  SubtitleSearchResult,
  TitleDetail,
  TitleQuery,
  TitleRequest,
  TitleSearchResult,
  TitleSummary,
  UserStateSaved,
} from './types';

/**
 * `throttled`: too many wrong passcodes; nothing is checked until
 * `retryAfterMs` has passed (`verifyAppLock`, `setAppLock`).
 */
export type ApiErrorCode = 'not-found' | 'invalid' | 'unavailable' | 'needs-verification' | 'throttled';

/** Every rejection from an `Api` method is an `ApiError`. */
export class ApiError extends Error {
  readonly code: ApiErrorCode;
  /** With `throttled`: how long until the call is accepted again, ms. Otherwise `null`. */
  readonly retryAfterMs: number | null;
  constructor(code: ApiErrorCode, message?: string, options: { retryAfterMs?: number } = {}) {
    super(message ?? code);
    this.name = 'ApiError';
    this.code = code;
    this.retryAfterMs = options.retryAfterMs ?? null;
  }
}

/**
 * Everything the interface asks of the world outside it. The interface never
 * fetches on its own: `MockApi` implements this with demo data, `HttpApi`
 * (`data/http`) over the desktop backend's routes.
 *
 * Conventions: methods are async and reject only with `ApiError`; "no such
 * thing" is `null`, not an error; times are milliseconds unless a field says
 * otherwise; returned objects are immutable snapshots. `watch` is the one
 * synchronous method: it only registers a listener.
 */
export interface Api {
  /* Catalogue */

  /** What this installation offers: content kinds, who is asking, what this build can do. */
  getCatalog(): Promise<Catalog>;
  /** Recommendations, new releases from follows, the weekly chart and the sources' latest, for one content kind. */
  getHomeFeed(request: HomeFeedRequest): Promise<HomeFeed>;
  /** Loads the next page of Home "latest" titles from enabled remote sources using `nextCursor`. */
  getMoreLatest?(request: {
    readonly kind: ContentKind;
    readonly cursor: string;
    readonly hidden?: readonly string[];
  }): Promise<HomeLatestPage>;
  /** Curated Home discovery shelves: Today's Top 5, popular category lanes, and featured producers. */
  getHomeShelves?(kind: ContentKind, source?: string): Promise<HomeShelves>;
  /**
   * Full record of one title, with its episodes and the titles most like it;
   * `null` when unknown. `id` may also be the title's catalogue code as typed
   * (`jfx204`, `JFX-00204`). `hidden`: titles the user hid, never among the
   * similar ones. The answer's `id` may differ from the one asked (a code as
   * typed, an id that was superseded): it is the title's canonical id. For
   * a code nobody has described yet the sources are asked; rejects
   * `needs-verification` when they answer with their human check, and
   * `unavailable` when none answers.
   */
  getTitle(id: string, options?: TitleRequest): Promise<TitleDetail | null>;
  /** Loads additional similar titles beyond the initial shelf. */
  getMoreSimilar?(request: {
    readonly id: string;
    readonly kind: ContentKind;
    readonly exclude: readonly string[];
    readonly hidden?: readonly string[];
    readonly limit?: number;
    readonly cursor?: string;
  }): Promise<SimilarTitlesPage>;
  /** Summaries for known ids (or codes), in the order asked. Unknown ids are left out. */
  getTitles(ids: readonly string[]): Promise<TitleSummary[]>;
  /**
   * Streams that can play a title (or one of its episodes), best first.
   * Rejects `not-found` for an unknown title, `needs-verification` when every
   * source that could play it asks for verification.
   */
  getStreams(ref: PlayableRef): Promise<Stream[]>;

  /**
   * Which names the sources use for one person, series, director, studio or
   * genre. Learnt as titles are read, so it grows: `watch('names')`.
   */
  getNames?(): Promise<KnownNames>;

  /* Search */

  /** Turns a plain-language request into filter tokens. Never searches. */
  interpretRequest(text: string): Promise<Interpretation>;
  /**
   * Titles matching every token. Rejects `needs-verification` or
   * `unavailable` only when the sources could not be asked and nothing known
   * matches.
   */
  searchTitles(query: TitleQuery): Promise<TitleSearchResult>;
  /** Lines of dialogue containing the text, across the subtitle library. */
  searchSubtitles(query: SubtitleQuery): Promise<SubtitleSearchResult>;
  /** Filter choices for Find (live source categories + catalogue studios, cast and years). */
  getSearchFacets?(kind: ContentKind): Promise<SearchFacets>;
  /** Searches live upstream studio or actress options for Find FilterBar. */
  searchFacetValues?(kind: ContentKind, facet: 'studio' | 'person', query: string): Promise<readonly string[]>;
  /** Lists AV actresses with portraits, counts, search, sort and cursor pagination. */
  listActresses?(request?: ActressListRequest): Promise<ActressListPage>;

  /* Subtitles */

  /** The subtitle package for a playable unit; `null` when the library has none. */
  getSubtitlePackage(ref: PlayableRef): Promise<SubtitlePackage | null>;
  getSubtitleLibrary(): Promise<SubtitleLibraryStatus>;
  /** Starts a sync and resolves with the status once it has finished. Watch `subtitle-library` for progress. */
  syncSubtitleLibrary(): Promise<SubtitleLibraryStatus>;
  /**
   * Attaches a local .srt or .vtt file to a title or an episode, which holds
   * one per language. The file stays on this device. Rejects `invalid` when
   * no cue of it can be used, or when it is over `MAX_FILE_BYTES`.
   */
  importSubtitles(request: SubtitleImportRequest): Promise<SubtitleImportResult>;
  /**
   * Removes what was imported (listed in `SubtitleLibraryStatus.imported`) in
   * one language, or in all, and resolves with it; the library's own
   * subtitles, if any, come back.
   */
  removeImportedSubtitles(target: PlayableRef, language?: LanguageCode): Promise<readonly ImportedTrack[]>;
  /**
   * Undoes a removal or a replacement: puts back what it handed back, as it
   * was. A language imported again since then stays as it is.
   */
  restoreImportedSubtitles(target: PlayableRef, tracks: readonly ImportedTrack[]): Promise<void>;

  /* Sources */

  getSources(): Promise<Source[]>;
  setSourceEnabled(id: string, enabled: boolean): Promise<Source>;
  /**
   * Looks into a plugin repository and installs nothing: the plugins it
   * holds, what each may contact and asks permission for, or why it cannot
   * be used. Rejects with `invalid` when the text is not an address.
   */
  inspectRepository(address: string): Promise<RepositoryCheck>;
  /**
   * Installs the `new` plugins and applies the `update`s of a repository
   * (ids from `inspectRepository`), all or nothing: when one fails, those
   * already installed by the call are removed and those already updated are
   * rolled back.
   */
  installPlugins(address: string, pluginIds: readonly string[]): Promise<Source[]>;
  removeSource(id: string): Promise<void>;
  /** Checks one source now; resolves with what the check found. */
  checkSource(id: string): Promise<Source>;
  /** Opens the source's own verification page for the user and waits for the outcome. */
  verifySource(id: string): Promise<Source>;

  /* Phone access */

  getPhoneAccess(): Promise<PhoneAccess>;
  setPhoneAccessEnabled(enabled: boolean): Promise<PhoneAccess>;
  /** Allows a device that scanned the pairing code. Only when `canManage`. */
  approveDevice(id: string): Promise<PhoneAccess>;
  /** Turns down a device that scanned the code and waits. Only when `canManage`. */
  declineDevice(id: string): Promise<PhoneAccess>;
  /** Forgets a paired device. Only when `canManage`. */
  removeDevice(id: string): Promise<PhoneAccess>;

  /* App lock */

  /*
   * Wrong passcodes are throttled, wherever they are tried (the lock screen,
   * Settings, a phone): after five in a row the backend checks nothing for
   * 30 seconds, then 1, 5 and 15 minutes after each further wrong one; a
   * right one starts the count again. `AppLockStatus.retryAfterMs` says how
   * long is left, and the `app-lock` topic fires when a wait starts.
   */

  getAppLock(): Promise<AppLockStatus>;
  /**
   * Whether a passcode is the current one (to check it before asking for a
   * new one). Changes nothing but the count of wrong passcodes. Rejects with
   * `throttled` (and `retryAfterMs`) during a wait.
   */
  verifyAppLock(passcode: string): Promise<boolean>;
  /**
   * Sets, changes (`current` required once a passcode exists) or, with
   * `null`, removes the passcode. Rejects with `invalid` when `current` is
   * wrong or the new passcode is not 4 to 8 digits, with `throttled` during
   * a wait.
   */
  setAppLock(passcode: string | null, current?: string): Promise<AppLockStatus>;
  /**
   * Tries a passcode. Resolves either way; `locked` says whether it worked,
   * `retryAfterMs` whether the next try has to wait (during a wait nothing
   * is checked).
   */
  unlockApp(passcode: string): Promise<AppLockStatus>;
  /** Locks now. Does nothing without a passcode. */
  lockApp(): Promise<AppLockStatus>;

  /* Network proxy (computer only) */

  getNetworkConfig?(): Promise<NetworkConfig>;
  setNetworkConfig?(proxyUrl: string | null): Promise<NetworkConfig>;
  restartApp?(): Promise<boolean>;

  /* Updates (computer only) */

  /** What is known about a newer version; asks nobody. Watch `update`: the daily check may find one. */
  getUpdate?(): Promise<AppUpdate>;
  /** Asks now. Rejects `unavailable` when the releases could not be read. */
  checkUpdate?(): Promise<AppUpdate>;
  /** Turns the daily check on or off. */
  setUpdateChecks?(automatic: boolean): Promise<AppUpdate>;

  /* What the user keeps, shared by the computer and its phones */

  /** The document as it is now; without its `state` when that is still revision `since`. */
  getUserState?(since?: number): Promise<SharedUserState>;
  /** Replaces the document, if `base` is still its revision; else answers what is there now. */
  saveUserState?(base: number, state: Readonly<Record<string, unknown>>): Promise<UserStateSaved>;

  /* Changes */

  /**
   * Calls `listener` whenever something behind a topic changes on its own: a
   * phone asks to pair, a sync advances, a source's health changes, the app
   * locks. The listener gets no payload: read the state again with the
   * matching `get…` method. Returns the function that stops listening.
   */
  watch(topic: ApiTopic, listener: () => void): () => void;
}

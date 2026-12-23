// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// JFox's own backend state (spec M8 3.4): jfox.sqlite with the title index, the health
// store and the app lock, the event bus, the per-session caches, the live-search word
// cache and the install candidates, and the facts of the installed sources read from the
// running core.
//
// Opened before the core exists (backend.ts) and bound to it once createCore has
// resolved: routes are registered while upstream's buildApp runs, and must not reach the
// core before then.
//
// This module does not import 'electron'.
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import type { Core } from '../../../packages/core/dist/index.js';
import type { VerificationCoordinator } from '../verification.js';
import { EntityStore } from './entities.js';
import { jfoxError, type Outcome } from './errors.js';
import { EventBus, KEEP_ALIVE_MS } from './events.js';
import { HealthStore } from './health.js';
import { LockStore } from './lock.js';
import { sourceInfo, type SourceInfo } from './permissions.js';
import { BoundedMap, IMAGES_TTL_MS, Sessions } from './sessions.js';
import { Store } from './store.js';
import { SubtitleStore } from './subtitles.js';
import { TitleStore } from './titles.js';
import type { ContentKind, PluginPreview, TitleSummary } from './types.js';
import { UpdateChecker, type UpdateOptions } from './update.js';
import { UserStateStore } from './user-state.js';
import { PhoneAccess, type PhoneOptions } from '../phone/access.js';

/** How long a route waits for its inner calls before it answers with what it has (spec M8 2.3). */
export interface Deadlines {
  /** R6 */
  readonly title: number;
  /** R7 */
  readonly search: number;
  /** R8 */
  readonly streams: number;
  /** R17, R18 */
  readonly repository: number;
}
export const DEADLINES: Deadlines = Object.freeze({ title: 25_000, search: 30_000, streams: 25_000, repository: 90_000 });

export interface NetworkControl {
  readonly activeProxyUrl: string | null;
  readSavedProxy(): Promise<string | null>;
  saveProxy(proxyUrl: string | null): Promise<string | null>;
  readonly canRestart: boolean;
  restart?: () => void;
}

export interface JfoxOptions {
  /** <userData>/jfox.sqlite */
  readonly database: string;
  /** SHA-256 of the @jfox/codes bundle; a new one re-keys the title index. */
  readonly codesHash: string;
  /** The clock of every JFox rule (lock waits, caches, candidate expiry, detail age). Tests move it. */
  readonly now?: () => number;
  readonly deadlines?: Partial<Deadlines>;
  readonly keepAliveMs?: number;
  /** Rows the change log keeps; smaller in tests. */
  readonly changeLogRows?: number;
  readonly capabilities?: { readonly browserSources?: boolean; readonly verificationWindow?: boolean; readonly subtitles?: boolean };
  readonly verifier?: VerificationCoordinator;
  readonly networkControl?: NetworkControl;
  /** The version running and whether newer ones are looked for. Default: version 0.0.0, asked by hand only. */
  readonly update?: UpdateOptions;
  /** Phone access: which addresses and ports, and how often the address is looked at. Default: the home network's. */
  readonly phone?: PhoneOptions;
}

/**
 * Where a live search goes on, for each of its lists (a scope, a source, a page a source
 * keeps of somebody): the cursor of the next page, '' for the first. A list that was read
 * to its end is not in it.
 */
export type ScopeCursors = ReadonlyMap<string, string>;

/** A live search, for a word or for somebody: the titles it found, the best first, and when. */
export interface WordEntry {
  readonly at: number;
  readonly hits: readonly string[];
  readonly cursors?: ScopeCursors;
  /** The names it searched for; its cursors go on with these and no others. */
  readonly words?: readonly string[];
  /** The request it was last read for (R7). The same again, under whichever names, reads no further. */
  readonly asked?: string;
  /** The sources whose page had nothing on it. */
  readonly bare?: readonly string[];
}

/** One page of a source for a list of Home: the titles on it, and where the source goes on. */
export interface HomeCursorPage {
  readonly ids: readonly string[];
  readonly upstreamCursor?: string;
  readonly done: boolean;
  /** Why there is no page. */
  readonly outcome?: Outcome;
}

export interface HomeCursorSource {
  readonly source: string;
  readonly feed?: string;
  readonly filters?: Readonly<Record<string, unknown>>;
  readonly noteLabel?: string;
  upstreamCursor?: string;
  done: boolean;
  /** Its next page, asked for by an answer that did not wait for it. */
  page?: Promise<HomeCursorPage>;
}

export interface HomeCursorEntry {
  readonly kind: string;
  readonly seen: Set<string>;
  /** Titles its sources gave already, for which no answer had room yet. */
  readonly buffered: string[];
  readonly sources: HomeCursorSource[];
  expiresAt: number;
}

export interface LiveCategoryTarget {
  readonly source: string;
  readonly feed: string;
  readonly filterKey: string;
  readonly value: string;
  readonly label: string;
}

export interface CategoryCacheEntry {
  readonly at: number;
  readonly fingerprint: string;
  readonly items: readonly LiveCategoryTarget[];
}

export interface DirectoryCacheEntry {
  readonly at: number;
  readonly fingerprint: string;
  readonly items: readonly string[];
}

export interface ActressCursorSource {
  readonly source: string;
  readonly board: string;
  readonly sort?: 'popular' | 'count';
  readonly q?: string;
  upstreamCursor?: string;
  done: boolean;
}

/** A row of a ranking of performers. */
export interface PersonRow {
  readonly source: string;
  /** What the source wrote, with other names in brackets; `name` is the one before them. */
  readonly label: string;
  readonly name: string;
  /** What it links to, `/` for nothing. */
  readonly path: string;
  readonly avatarUrl: string | null;
  readonly workCount: number | undefined;
  /** Its place on its page when the sources take turns. */
  readonly rank: number;
}

/** What the lists of performers last said of somebody, by their page (`source\0page`). */
export interface PersonRows {
  get(page: string): PersonRow | undefined;
  set(page: string, row: PersonRow): void;
}

/** Somebody the directory of performers has come to; the rows of later pages are compared with theirs. */
export interface ListedPerson {
  rows: readonly PersonRow[];
  /** Who has the card they are on, by the place in the list, when not they themselves: their names only come out alike in Latin letters. */
  shownWith: number | null;
}

export interface ActressCursorEntry {
  readonly listed: readonly ListedPerson[];
  readonly sources: ActressCursorSource[];
  expiresAt: number;
}

export interface CachedHomeShelf {
  readonly id: string;
  readonly title: string;
  readonly kind: 'feed' | 'category';
  readonly key: string;
  readonly titles: readonly TitleSummary[];
  readonly buffered?: readonly TitleSummary[];
  readonly noteLabel?: string;
  readonly sources?: readonly HomeCursorSource[];
  readonly source?: string;
  readonly feed?: string;
  readonly filters?: Readonly<Record<string, unknown>>;
  readonly upstreamCursor?: string;
}

/** One way to more titles like one. `name` and `genre`: as that title has them. */
export type SimilarTask = (
  | {
      readonly kind: 'sameCast' | 'sameStudio';
      readonly name: string;
      /** The pages sources keep of them; without any, `words` are searched for. */
      readonly pages: ReadonlyArray<{ readonly source: SourceInfo; readonly category: string }>;
      readonly words: readonly string[];
    }
  | { readonly kind: 'sameGenres'; readonly genre: string; readonly pages: readonly LiveCategoryTarget[] }
) & {
  cursors?: ScopeCursors;
  /** Found, but the last answer had no room for them. */
  rest?: readonly string[];
  done: boolean;
};

export interface SimilarCursorEntry {
  readonly titleId: string;
  readonly kind: ContentKind;
  readonly seen: Set<string>;
  readonly tasks: SimilarTask[];
  expiresAt: number;
}

export interface HomeShelvesCacheEntry {
  readonly at: number;
  readonly fingerprint: string;
  readonly todayHot: readonly TitleSummary[];
  readonly shelves: readonly CachedHomeShelf[];
}
/** How long a word searched live is not searched again (spec M8 3.7). */
export const WORD_TTL_MS = 10 * 60 * 1000;
/** The same when a source gave less than it probably has. */
export const RETRY_MS = 30_000;
/**
 * How long a page of Home or of the actresses can be continued: an evening,
 * for a list left open while a film plays. Upstream's own cursors under it
 * last ten minutes; a lost one is read again from the first page.
 */
export const CURSOR_TTL_MS = 6 * 60 * 60 * 1000;
/** Rows of the lists of performers that are kept (personRowsOf). */
const MAX_PERSON_ROWS = 4096;
/** How long no name must have been learnt before the UI hears of it: one answer often teaches many. */
export const NAMES_QUIET_MS = 300;

/** An install candidate upstream holds for one plugin of one repository (spec M8 5.1). */
export interface Candidate {
  readonly address: string;
  readonly key: string;
  readonly candidateId: string;
  readonly sha256: string;
  readonly version: string;
  readonly currentVersion: string | null;
  readonly expiresAt: number;
  readonly manifest: Record<string, unknown>;
}

/** One plugin of an inspection as its row showed it: the state, and the exact candidate behind it. */
export interface InspectedPlugin {
  readonly state: PluginPreview['state'];
  /** The candidate whose bytes, version, hosts and permissions the row showed; null when there was none. */
  readonly candidate: Candidate | null;
}
/** An inspection whose answer reached the caller: what a confirmation (R18) may install. */
export interface Inspection {
  readonly at: number;
  /** By plugin id, in the order of the repository's index. */
  readonly plugins: Map<string, InspectedPlugin>;
}

/**
 * Counters of what happened to a source's cached results: `invalidated` by every internal
 * invalidation (its media authorisations may be revoked), `recovered` when its health
 * turned good again (results built while it failed are incomplete). A fan-out compares
 * them before and after its calls.
 */
export interface Stamp {
  readonly invalidated: number;
  readonly recovered: number;
}

export const requestKey = () => 'jfox-' + randomUUID();

export class Jfox {
  readonly store: Store;
  readonly subtitles: SubtitleStore;
  readonly entities: EntityStore;
  readonly titles: TitleStore;
  readonly health: HealthStore;
  readonly lock: LockStore;
  readonly update: UpdateChecker;
  /** Phones on the home network (phone/access.ts). */
  readonly phone: PhoneAccess;
  /** What the user keeps, shared by the computer and its phones. */
  readonly userState: UserStateStore;
  readonly events = new EventBus();
  readonly sessions: Sessions;
  /** (scope, fingerprint, word) → what the word found; 10 minutes (rememberWord). */
  readonly words = new Map<string, WordEntry>();
  /** Home "latest" continuation cursors. */
  readonly homeCursors = new Map<string, HomeCursorEntry>();
  /** Dynamic category options from enabled live sources. */
  categoryCache: CategoryCacheEntry | null = null;
  /** Dynamic maker options from enabled live sources. */
  makerCache: DirectoryCacheEntry | null = null;
  /** Dynamic popular actress options from enabled live sources. */
  actorFacetCache: DirectoryCacheEntry | null = null;
  /** Paginated actress directory cursors. */
  readonly actressCursors = new Map<string, ActressCursorEntry>();
  /** `source\0page\0session` → the last row of somebody, and since when it has had its picture (personRowsOf). */
  private readonly personRows = new BoundedMap<string, { readonly row: PersonRow; readonly since: number }>(MAX_PERSON_ROWS);
  /** Curated Home shelves cache keyed by content kind and optional source scope. */
  readonly homeShelvesCache = new Map<string, HomeShelvesCacheEntry>();
  /** Cross-source code lookup timestamps for R8 streams. */
  readonly streamLookupCache = new Map<string, number>();
  /** Similar-titles expansion cursors. */
  readonly similarCursors = new Map<string, SimilarCursorEntry>();
  /** Recent hot-feed title id lists keyed by `${sourceKey}:${feedKey}` for consensus popular ranking. */
  readonly hotBySource = new Map<string, readonly string[]>();
  /** Last timestamp the hot-feed ranking cache was warmed. */
  hotWarmedAt = 0;
  /** When the sources were last probed for pages of somebody, by `nameKey(kind, entities.keyOf(kind, name))`: once for all names. */
  readonly entityProbeAt = new Map<string, number>();
  /** Recent lazy cross-source cover backfill timestamps keyed by `titleId`. */
  readonly coverBackfillAt = new Map<string, number>();
  private readonly syncedSourceLang = new Map<string, 'cn' | 'en' | 'ja'>();
  private localeSync: Promise<void> = Promise.resolve();
  /** (canonical repository address, key) → a live candidate, reused by the next inspection. */
  readonly candidates = new Map<string, Candidate>();
  /** The last inspection of each repository whose answer was sent: R18 installs from it alone. */
  readonly inspections = new Map<string, Inspection>();
  readonly now: () => number;
  readonly deadlines: Deadlines;
  readonly keepAliveMs: number;
  readonly capabilities: { readonly browserSources: boolean; readonly verificationWindow: boolean; readonly subtitles: boolean };
  readonly verifier: VerificationCoordinator | undefined;
  readonly networkControl: NetworkControl;
  private bound: Core | undefined;
  /** The installed keys at the last look (see sources()). */
  private installedKeys: string | undefined;
  private readonly stamps = new Map<string, Stamp>();
  private namesTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(options: JfoxOptions) {
    this.now = options.now ?? Date.now;
    this.deadlines = { ...DEADLINES, ...options.deadlines };
    this.keepAliveMs = options.keepAliveMs ?? KEEP_ALIVE_MS;
    this.capabilities = Object.freeze({
      browserSources: options.capabilities?.browserSources === true,
      verificationWindow: options.capabilities?.verificationWindow === true,
      subtitles: options.capabilities?.subtitles !== false,
    });
    this.verifier = options.verifier;
    if (options.networkControl) {
      this.networkControl = options.networkControl;
    } else {
      let savedProxy: string | null = null;
      this.networkControl = {
        activeProxyUrl: null,
        readSavedProxy: async () => savedProxy,
        saveProxy: async (proxyUrl) => {
          savedProxy = proxyUrl;
          return savedProxy;
        },
        canRestart: false,
      };
    }
    this.sessions = new Sessions(this.now);
    this.store = new Store(options.database);
    try {
      this.subtitles = new SubtitleStore(join(dirname(options.database), 'subtitles'), this.now);
      this.entities = new EntityStore(join(dirname(options.database), 'entities.json'), () => this.namesChanged());
      this.titles = new TitleStore(this.store, () => this.sources(), {
        now: this.now,
        ...(options.changeLogRows ? { changeLogRows: options.changeLogRows } : {}),
        subtitleSummaryOf: (id) => this.subtitles.summaryOf(id),
      });
      this.titles.rekey(options.codesHash);
      this.titles.backfillStudios();
      this.titles.backfillLanguages();
      this.health = new HealthStore(this.store, this.now, {
        changed: () => this.events.emit('sources'),
        turnedBad: (source) => this.failed(source),
        turnedGood: (source) => this.recovered(source),
      });
      this.phone = new PhoneAccess(this.store, this.now, () => this.events.emit('phone-access'), options.phone);
      this.userState = new UserStateStore(this.store, this.now, () => this.events.emit('user-state'));
      this.lock = new LockStore(this.store, this.now, () => this.events.emit('app-lock'));
      this.update = new UpdateChecker(this.store, options.update ?? { current: '0.0.0' }, this.now, () => this.events.emit('update'));
    } catch (error) {
      this.store.close();
      throw error;
    }
  }

  /** Binds the running core; the works of sources that are no longer installed leave the index. */
  bind(core: Core): void {
    this.bound = core;
    this.reconcile();
    this.titles.backfillLanguages();
    try {
      const rawDb = (core.db as { db?: { prepare?: (sql: string) => { run?: () => unknown } } })?.db;
      rawDb
        ?.prepare?.(
          "UPDATE works SET cover = REPLACE(REPLACE(cover, 'https://fourhoi.com/', 'https://d.surrit.com/'), 'http://fourhoi.com/', 'https://d.surrit.com/') WHERE source = 'missav' AND (cover LIKE 'https://fourhoi.com/%' OR cover LIKE 'http://fourhoi.com/%')",
        )
        ?.run?.();
    } catch {
      // Legacy cover URL healing must never block backend startup.
    }
    try {
      this.entities.hydrateFromCore(this.titles, core);
    } catch {
      // Entity hydration must never block backend startup.
    }
  }

  /** Tells the UI once that names were learnt, however many: it reads all of them again (R3e). */
  private namesChanged(): void {
    clearTimeout(this.namesTimer);
    this.namesTimer = setTimeout(() => this.events.emit('names'), NAMES_QUIET_MS);
    this.namesTimer.unref();
  }

  /** Syncs source plugins supporting a `language` setting to the caller's `x-jfox-locale` header. */
  async syncLocale(rawLocale: unknown): Promise<void> {
    if (typeof rawLocale !== 'string') return;
    const target: 'cn' | 'en' | 'ja' | null =
      rawLocale === 'zh-CN' ? 'cn' : rawLocale === 'en' ? 'en' : rawLocale === 'es' ? 'ja' : null;
    if (!target || !this.bound) return;
    const needsSync = (source: SourceInfo) => {
      if (!source.enabled) return false;
      const manifestSettings = Array.isArray(source.manifest.settings) ? source.manifest.settings : [];
      const hasLanguage = manifestSettings.some(
        (spec) => spec && typeof spec === 'object' && (spec as { key?: unknown }).key === 'language',
      );
      return hasLanguage && this.syncedSourceLang.get(source.key) !== target;
    };
    if (![...this.sources().values()].some(needsSync)) return;
    const core = this.bound;
    const run = this.localeSync.then(async () => {
      let changed = false;
      for (const source of this.sources().values()) {
        if (!needsSync(source)) continue;
        try {
          const current = await core.host.getSettings(source.key);
          if (current.settings.language !== target) {
            await core.host.updateSettings(source.key, { ...current.settings, language: target }, current.version);
            this.titles.resetDetails(source.key);
            changed = true;
          }
          this.syncedSourceLang.set(source.key, target);
        } catch {
          // Locale sync must never block catalogue requests; leave unsynced so the next request retries.
        }
      }
      // The cursors stay, here and whenever a source changes: without its cursor a list that is being read would just end.
      if (changed) {
        this.homeShelvesCache.clear();
        this.categoryCache = null;
        this.makerCache = null;
        this.actorFacetCache = null;
        this.words.clear();
        this.hotBySource.clear();
        this.hotWarmedAt = 0;
        this.entityProbeAt.clear();
      }
    });
    this.localeSync = run.catch(() => {});
    await run;
  }

  get core(): Core {
    if (!this.bound) throw jfoxError(503, 'UNAVAILABLE', 'the backend is starting');
    return this.bound;
  }

  /**
   * The installed sources, in upstream's registry order. When the set of installed keys
   * changed since the last look (a source written outside JFox's routes, such as by the
   * debug page), the works of the sources that are gone leave the index first.
   */
  sources(): ReadonlyMap<string, SourceInfo> {
    if (!this.bound) return new Map();
    const sources = new Map(this.bound.host.registry.list().map((record, index) => [record.source, sourceInfo(record, index)]));
    const keys = [...sources.keys()].sort().join('\n');
    if (keys !== this.installedKeys) {
      this.installedKeys = keys;
      this.titles.reconcile(new Set(sources.keys()));
    }
    return sources;
  }

  /** After any source write: drops the works of sources that are gone. */
  reconcile(): void {
    this.titles.reconcile(new Set(this.sources().keys()));
  }

  /** What has happened to a source's cached results so far (see Stamp). */
  stamp(source: string): Stamp {
    return this.stamps.get(source) ?? { invalidated: 0, recovered: 0 };
  }

  /**
   * Internal invalidation of one source (spec M8 3.4): install, update, rollback, removal,
   * enabling or disabling. Separate from the `sources` event. A list that is being read goes
   * on: without its cursor it would just end.
   */
  invalidate(source: string): void {
    this.categoryCache = null;
    this.failed(source);
  }

  /** The same for a source whose health turned bad: its pages of genres are where they were. */
  private failed(source: string): void {
    const stamp = this.stamp(source);
    this.stamps.set(source, { ...stamp, invalidated: stamp.invalidated + 1 });
    this.sessions.dropSource(source, this.titlesOf(source));
    for (const [key] of this.personRows) if (key.startsWith(source + '\0')) this.personRows.delete(key);
    this.dropWords(source);
    this.makerCache = null;
    this.actorFacetCache = null;
    this.homeShelvesCache.clear();
    this.streamLookupCache.clear();
    for (const key of this.hotBySource.keys()) {
      if (key.startsWith(source + ':')) this.hotBySource.delete(key);
    }
    this.hotWarmedAt = 0;
    this.entityProbeAt.clear();
    this.syncedSourceLang.delete(source);
  }

  /**
   * A source's health turned good again: the stream lists and searched words built while
   * it failed lack what it would have given. Its plays, covers and stills stay: nothing
   * was revoked.
   */
  private recovered(source: string): void {
    const stamp = this.stamp(source);
    this.stamps.set(source, { ...stamp, recovered: stamp.recovered + 1 });
    this.sessions.dropStreams(this.titlesOf(source));
    this.dropWords(source);
    this.categoryCache = null;
    this.makerCache = null;
    this.actorFacetCache = null;
    this.homeShelvesCache.clear();
    this.streamLookupCache.clear();
    for (const key of this.hotBySource.keys()) {
      if (key.startsWith(source + ':')) this.hotBySource.delete(key);
    }
    this.hotWarmedAt = 0;
    this.entityProbeAt.clear();
  }

  /** Records a deduped ordered list of title ids from a source's hot feed. */
  recordHotFeed(sourceKey: string, feedKey: string, titleIds: readonly string[]): void {
    const seen = new Set<string>();
    const deduped: string[] = [];
    for (const id of titleIds) {
      if (seen.has(id)) continue;
      seen.add(id);
      deduped.push(id);
    }
    if (deduped.length > 0) this.hotBySource.set(sourceKey + ':' + feedKey, deduped);
  }

  /** Consensus hot-feed rank across enabled sources (0 = best). */
  hotRankMap(): Map<string, number> {
    const sources = this.sources();
    const stats = new Map<string, { count: number; rankSum: number }>();
    for (const [key, ids] of this.hotBySource) {
      const colon = key.indexOf(':');
      const sourceKey = colon >= 0 ? key.slice(0, colon) : key;
      if (!sources.get(sourceKey)?.enabled) continue;
      ids.forEach((id, index) => {
        const existing = stats.get(id);
        if (existing) {
          existing.count += 1;
          existing.rankSum += index;
        } else {
          stats.set(id, { count: 1, rankSum: index });
        }
      });
    }
    const ordered = [...stats.entries()].sort(
      (a, b) => b[1].count - a[1].count || a[1].rankSum / a[1].count - b[1].rankSum / b[1].count || a[0].localeCompare(b[0]),
    );
    const ranks = new Map<string, number>();
    ordered.forEach(([id], index) => ranks.set(id, index));
    return ranks;
  }

  /** Keeps what a word found; words past their 10 minutes go first. */
  rememberWord(key: string, entry: WordEntry): void {
    this.words.delete(key);
    // In order of writing: the first is the oldest.
    for (const [oldest, kept] of this.words) {
      if (this.now() - kept.at < WORD_TTL_MS) break;
      this.words.delete(oldest);
    }
    this.words.set(key, entry);
  }

  rememberHomeCursor(entry: HomeCursorEntry): string {
    const now = this.now();
    for (const [key, value] of this.homeCursors) {
      if (value.expiresAt <= now) this.homeCursors.delete(key);
    }
    while (this.homeCursors.size >= 200) {
      const oldest = this.homeCursors.keys().next().value;
      if (!oldest) break;
      this.homeCursors.delete(oldest);
    }
    const token = randomUUID();
    this.homeCursors.set(token, entry);
    return token;
  }

  rememberSimilarCursor(entry: SimilarCursorEntry): string {
    const now = this.now();
    for (const [key, value] of this.similarCursors) {
      if (value.expiresAt <= now) this.similarCursors.delete(key);
    }
    while (this.similarCursors.size >= 200) {
      const oldest = this.similarCursors.keys().next().value;
      if (!oldest) break;
      this.similarCursors.delete(oldest);
    }
    const token = randomUUID();
    this.similarCursors.set(token, entry);
    return token;
  }

  rememberActressCursor(entry: ActressCursorEntry): string {
    const now = this.now();
    for (const [key, value] of this.actressCursors) {
      if (value.expiresAt <= now) this.actressCursors.delete(key);
    }
    while (this.actressCursors.size >= 64) {
      const oldest = this.actressCursors.keys().next().value;
      if (!oldest) break;
      this.actressCursors.delete(oldest);
    }
    const token = randomUUID();
    this.actressCursors.set(token, entry);
    return token;
  }

  /**
   * What the lists of performers last said, for one session: a source finds people by its own
   * names only, and who is found by another one has the picture and the number from here.
   * The address of a picture works for the session it was made for, and for half an hour at
   * least; upstream gives the same one out again, so its age counts from the first time.
   */
  personRowsOf(session: string): PersonRows {
    return {
      get: (page) => {
        const kept = this.personRows.get(page + '\0' + session);
        return kept && this.now() - kept.since >= IMAGES_TTL_MS ? { ...kept.row, avatarUrl: null } : kept?.row;
      },
      set: (page, row) => {
        const key = page + '\0' + session;
        const kept = this.personRows.get(key);
        this.personRows.set(key, { row, since: kept && kept.row.avatarUrl === row.avatarUrl ? kept.since : this.now() });
      },
    };
  }

  private titlesOf(source: string): Set<string> {
    return new Set(this.store.all('SELECT DISTINCT title_id FROM works WHERE source = ?', source).map((row) => String(row.title_id)));
  }

  /** The words whose search asked the source (its key is in the cache key's fingerprint). */
  private dropWords(source: string): void {
    for (const key of this.words.keys()) if (key.split('\n')[1]?.split(',').some((part) => part.split('@')[0] === source)) this.words.delete(key);
  }

  recordVerification(source: string): void {
    const digest = this.bound?.host.registry.get(source)?.sha256;
    if (!digest) return;
    this.store.run(
      'INSERT INTO source_verifications (source, sha256, verified_at) VALUES (?, ?, ?) ON CONFLICT(source) DO UPDATE SET sha256 = excluded.sha256, verified_at = excluded.verified_at',
      source,
      digest,
      new Date(this.now()).toISOString(),
    );
  }

  isHumanVerified(source: string, sha256: string): boolean {
    const row = this.store.get('SELECT sha256 FROM source_verifications WHERE source = ?', source);
    return row !== undefined && String(row.sha256) === sha256;
  }

  clearVerification(source: string): void {
    this.store.run('DELETE FROM source_verifications WHERE source = ?', source);
  }

  close(): void {
    clearTimeout(this.namesTimer);
    this.update.close();
    this.events.closeAll();
    this.store.close();
  }
}

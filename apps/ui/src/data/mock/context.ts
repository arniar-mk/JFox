import { createNameIndex, type NameIndex } from '@jfox/names';
import type { SubtitlePackage } from '@jfox/subtitle-core';
import { ApiError, type ApiErrorCode } from '../api';
import { getFixtureCatalog, toSummary, type TitleRecord } from '../fixtures/catalog';
import { NAME_GROUPS, underEnglishNames } from '../fixtures/names';
import { buildDevices, buildSources, RECENT_UPDATES, updateTime, type PhoneScenario } from '../fixtures/system';
import { setNames } from '../names';
import type {
  ApiTopic,
  Capabilities,
  ContentKind,
  KnownNames,
  NameGroup,
  PairedDevice,
  PlayableRef,
  Source,
  SyncFailureReason,
  TitleSummary,
} from '../types';

/** The part of `Storage` the mock keeps its state in. */
export interface MockStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/**
 * How the subtitle library starts. `synced`: index 317 was synced 38 minutes
 * ago and 318 is out. `never`: nothing synced yet. `syncing`: a sync of 318
 * under way, stuck at 42%. `failing`: the library's host does not answer.
 * `tampered`: the host serves an index changed after it was signed.
 */
export type LibraryScenario = 'synced' | 'never' | 'syncing' | 'failing' | 'tampered';
/** Which sources the mock starts with. */
export type SourcesScenario = 'demo' | 'none' | 'error' | 'down' | 'unsupported' | 'off' | 'removed';

/**
 * How much the sources hold. `demo`: the fixtures. `large`: some hundred
 * titles more, so that lists have further pages. `broken`: as `large`, but
 * the first request for each further page fails. `long`: the fixtures under
 * names as long as the ones sources give (55 characters are usual, over 400
 * happen), some with nothing else known of them.
 */
export type CatalogueScenario = 'demo' | 'large' | 'broken' | 'long';

export interface MockApiOptions {
  /** Artificial delay for every call, ms. Default 0 (still asynchronous). */
  readonly latencyMs?: number;
  /**
   * Content calls never answer, so a screen stays in its loading state (for
   * screenshots). The shell's own calls (catalogue, names, app lock) still answer.
   */
  readonly hold?: boolean;
  /** Content kinds on offer. Default: live action only. */
  readonly kinds?: readonly ContentKind[];
  /** Clock, for tests. */
  readonly now?: () => number;
  /** Starts with a passcode set: locked, unless `locked` is false. Default: no app lock. */
  readonly appLock?: { readonly passcode: string; readonly locked?: boolean };
  /** How long a sync takes, ms, about (the library's host paces itself by it). Default 1600. */
  readonly syncMs?: number;
  /**
   * Sources at the start. `demo`: five built-in ones (the default, which
   * tests rely on). `none`: a new installation, which is how the app ships.
   * `error`: the demo's, one of which failed its last check. `unsupported`:
   * the demo's, one of which needs a way of loading its site this build has
   * not (`error`, problem `unsupported`). `off`: the demo's, every one
   * switched off. `removed`: none, every source removed after they
   * described the catalogue (its titles stay nameable).
   */
  readonly sources?: SourcesScenario;
  readonly catalogue?: CatalogueScenario;
  /** The subtitle library at the start (`LibraryScenario`). `failing`, `tampered`: every sync fails. Default `synced`. */
  readonly library?: LibraryScenario;
  /** Phone access at the start. Default `paired`: on, one phone allowed. */
  readonly phone?: PhoneScenario;
  /**
   * Who this client is: `computer`, the machine the backend runs on, which
   * may manage phone access; `phone`, a paired device. Default `computer`.
   */
  readonly client?: 'computer' | 'phone';
  /** Version of the app, for plugin compatibility and updates. Default `0.1.0`. */
  readonly appVersion?: string;
  /** A newer version of the app that a check has found. Default: none. */
  readonly newerVersion?: string;
  /**
   * Where the mock keeps what the user changed (app lock, imported
   * subtitles, sources, phone access), so it survives a reload as it would
   * with the backend. Omit for memory only (tests, previews).
   */
  readonly storage?: MockStorage | null;
  /** Default `jfox.mock`. */
  readonly storageKey?: string;
  /** What this build can do; missing members are true. */
  readonly capabilities?: Partial<Capabilities>;
  /** The weekly chart (default true). False: `chart` is empty, as under the M8 backend. */
  readonly chart?: boolean;
  /** Start with the sites asking for verification, as after `setChallenge(true)` and a check of every enabled source. */
  readonly challenge?: boolean;
  /**
   * The sources have several names for some people and things
   * (`fixtures/names.ts`): JFX-209 comes from one with English pages, and
   * `getNames` says which names belong together. Default: it knows of none.
   */
  readonly names?: boolean;
}

/** A subtitle file the user imported, kept so that it can be read again after a reload. */
export interface ImportRecord {
  readonly target: PlayableRef;
  readonly filename: string;
  readonly language: string;
  readonly content: string;
  /** Epoch ms. */
  readonly at: number;
}

/** State that changes while the mock runs. */
export interface MockState {
  sources: Source[];
  devices: PairedDevice[];
  phoneEnabled: boolean;
  /** 0..1 while a sync runs, else `null`. */
  syncProgress: number | null;
  syncFailure: { reason: SyncFailureReason; at: number } | null;
  lastSync: { added: number; updated: number } | null;
  passcode: string | null;
  locked: boolean;
  /** Wrong passcodes in a row, and until when (epoch ms) nothing is checked. */
  lockFailures: number;
  lockWaitUntil: number;
  imports: ImportRecord[];
  /** The sites ask for verification (`MockApi.setChallenge`). */
  challenge: boolean;
  /** Sources the challenge turned to `needs-verification`, which a check finds `ok` once it is off. */
  challenged: Set<string>;
  /** What `getNames` answers (`MockApiOptions.names`, `MockApi.learnNames`). */
  names: KnownNames;
  /**
   * A source has described the catalogue: its titles stay nameable by id
   * or code once every source is gone again, as the backend's index keeps
   * them (orphans). False until the first source is installed.
   */
  indexed: boolean;
}

/** What the domain files of the mock share. */
export interface MockContext {
  readonly kinds: readonly ContentKind[];
  /** `MockApiOptions.capabilities` with every missing member true. */
  readonly capabilities: Capabilities;
  readonly now: () => number;
  readonly syncMs: number;
  readonly options: MockApiOptions;
  /**
   * Every fixture title, whether or not a source has described it (`known`,
   * `pool`). Replaced entry by entry when something changes (an import).
   * Without a central library (`capabilities.subtitleSync` or `subtitles`
   * false) no title or episode has subtitles of its own.
   */
  readonly records: Map<string, TitleRecord>;
  /** Subtitle packages keyed by `playableKey`. Without a central library: the imported ones. */
  readonly packages: Map<string, SubtitlePackage>;
  readonly state: MockState;
  /** Answers a content call: after the latency, or never while `hold` is on. */
  reply<T>(value: T): Promise<T>;
  /** Answers a call the shell needs to show anything (catalogue, names, app lock): never held. */
  replyNow<T>(value: T): Promise<T>;
  wait(ms: number): Promise<void>;
  fail(code: ApiErrorCode, options?: { retryAfterMs?: number }): Promise<never>;
  /** Whether this request for a further page (`key` names it) fails: the first one of each does under `broken`. */
  pageFails(key: string): boolean;
  emit(topic: ApiTopic): void;
  watch(topic: ApiTopic, listener: () => void): () => void;
  summary(id: string): TitleSummary | undefined;
  /** Every fixture title of the kinds on offer, optionally of one kind, whether or not a source holds it. */
  titles(kind?: ContentKind): TitleRecord[];
  /**
   * The titles search, Home, the request reader and recommendations work
   * on: the catalogue while a source is installed (enabled or not), nothing
   * without one. Optionally of one kind.
   */
  pool(kind?: ContentKind): TitleRecord[];
  /** A title by id that a source has described (`MockState.indexed`): what `getTitle` and `getTitles` can name. */
  known(id: string): TitleRecord | undefined;
  /** Who is who by `MockState.names`: what the backend goes by. */
  names(): NameIndex;
  /** The sources say something else about names: a new revision, announced. */
  learnNames(groups: readonly NameGroup[]): void;
  /**
   * Brings `data/names.ts` up to date, as HttpApi does before it works out
   * Home, similar titles or a request. A mock that never knew any names
   * leaves it as it is.
   */
  shareNames(): void;
  /** Writes what persists to `storage`. */
  save(): void;
}

/** What is kept across reloads. */
interface Persisted {
  readonly version: 1;
  readonly passcode: string | null;
  /** The throttle on wrong passcodes survives a reload too, or a reload would lift it. */
  readonly lockFailures?: number;
  readonly lockWaitUntil?: number;
  readonly sources: Source[];
  readonly devices: PairedDevice[];
  readonly phoneEnabled: boolean;
  readonly imports: ImportRecord[];
  /** `MockState.indexed`. */
  readonly indexed?: boolean;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function readPersisted(storage: MockStorage | null, key: string): Partial<Persisted> {
  try {
    const raw: unknown = JSON.parse(storage?.getItem(key) ?? 'null');
    if (!isRecord(raw) || raw.version !== 1) return {};
    return {
      passcode: typeof raw.passcode === 'string' && /^\d{4,8}$/.test(raw.passcode) ? raw.passcode : null,
      lockFailures: typeof raw.lockFailures === 'number' && raw.lockFailures >= 0 ? raw.lockFailures : undefined,
      lockWaitUntil: typeof raw.lockWaitUntil === 'number' ? raw.lockWaitUntil : undefined,
      sources: Array.isArray(raw.sources) ? (raw.sources as Source[]).filter((s) => isRecord(s)) : undefined,
      devices: Array.isArray(raw.devices) ? (raw.devices as PairedDevice[]).filter((d) => isRecord(d)) : undefined,
      phoneEnabled: typeof raw.phoneEnabled === 'boolean' ? raw.phoneEnabled : undefined,
      imports: Array.isArray(raw.imports)
        ? (raw.imports as ImportRecord[]).filter(
            (i) => isRecord(i) && isRecord(i.target) && typeof i.content === 'string' && typeof i.filename === 'string',
          )
        : undefined,
      indexed: typeof raw.indexed === 'boolean' ? raw.indexed : undefined,
    };
  } catch {
    return {};
  }
}

/** A title as a build without a central subtitle library describes it: no subtitles, for the film or any episode. */
function withoutSubtitles(record: TitleRecord): TitleRecord {
  return {
    ...record,
    subtitles: null,
    coverage: null,
    episodes: record.episodes.map((episode) => ({ ...episode, subtitles: null })),
  };
}

/** Another hundred and twenty films in the fixtures' manner, older than any of them, each with someone else in it. */
function moreTitles(fixtures: readonly TitleRecord[]): TitleRecord[] {
  const films = fixtures.filter((record) => record.kind === 'live-action');
  return Array.from({ length: 120 }, (_, i) => {
    const base = films[i % films.length]!;
    const id = `JFX-${900 - i}`;
    const month = new Date(Date.UTC(2022, 11 - i, 1 + (i % 27)));
    return {
      ...withoutSubtitles(base),
      id,
      code: id,
      name: { zh: `${base.name.zh} ${i + 1}`, ja: `${base.name.ja ?? base.name.zh} ${i + 1}` },
      cast: [`演员${String(i + 1).padStart(3, '0')}`],
      releaseDate: month.toISOString().slice(0, 10),
    };
  });
}

const LONG_ZH = [
  '下着雨的夜晚末班车已经开走，那位忽然来敲门的访客说只想借一把伞，却一直坐到天亮都没有离开的故事',
  '搬到海边小镇的第一个夏天，隔壁房间的邻居每天傍晚都会在阳台上放同一张旧唱片',
  '【完整版】同学会结束以后只剩下两个人留在车站，十年前没有说出口的那句话终于在末班电车进站之前说了出来，而那时雪也刚好开始下了起来，谁都没有带伞',
] as const;
const LONG_JA = [
  '雨の降る夜、終電がもう行ってしまったあとに突然ドアを叩いた訪問者は傘を一本借りたいだけだと言ったのに、夜が明けるまでずっと帰らなかった話',
  '海辺の小さな町に引っ越して最初の夏、隣の部屋の人は毎日夕方になるとベランダで同じ古いレコードをかけていた',
  '【完全版】同窓会が終わったあと駅に残ったのは二人だけで、十年前に言えなかった一言を終電がホームに入ってくる前にようやく言えたとき、ちょうど雪が降りはじめた',
] as const;
const LONG_EN = [
  'The Visitor Who Knocked After the Last Train Had Gone, Asked Only to Borrow an Umbrella, and Stayed Until the Morning',
  'The First Summer in a Small Town by the Sea, Where the Neighbour Played the Same Old Record on the Balcony Every Evening',
  '[Complete Edition] Only Two of Them Were Left at the Station After the Reunion, and the Words Unsaid for Ten Years Came Out Just Before the Last Train Pulled In',
] as const;

/** The same titles as sources describe them: long names (one of over 400 characters), every third one with nothing more. */
function longNames(fixtures: readonly TitleRecord[]): TitleRecord[] {
  return fixtures.map((record, i) => {
    const long = (names: readonly string[], name: string | undefined) => {
      const text = `${name ?? ''} ${names[i % names.length]!}`.trim();
      return record.id === 'JFX-251'
        ? Array.from({ length: Math.ceil(400 / text.length) }, () => text).join(' ')
        : text;
    };
    return {
      ...record,
      name: { zh: long(LONG_ZH, record.name.zh), ja: long(LONG_JA, record.name.ja), en: long(LONG_EN, record.name.en) },
      ...(i % 3 === 2
        ? { cast: [], series: null, studio: null, director: null, genres: [], runtimeMinutes: null }
        : {}),
    };
  });
}

export function createMockContext(options: MockApiOptions = {}): MockContext {
  const fixtures = getFixtureCatalog();
  const latencyMs = options.latencyMs ?? 0;
  const kinds = options.kinds && options.kinds.length > 0 ? options.kinds : (['live-action'] as const);
  const now = options.now ?? Date.now;
  const started = now();
  const subtitles = options.capabilities?.subtitles ?? true;
  const subtitleSync = subtitles && (options.capabilities?.subtitleSync ?? true);
  // The fixtures' subtitles are the central library's: without it nothing has any (no band, no languages, no
  // coverage) until a file is imported.
  const records = new Map(
    subtitleSync ? fixtures.records : [...fixtures.records].map(([id, record]) => [id, withoutSubtitles(record)]),
  );
  if (options.names) records.set('JFX-209', underEnglishNames(records.get('JFX-209')!));
  if (options.catalogue === 'large' || options.catalogue === 'broken') {
    for (const record of moreTitles([...records.values()])) records.set(record.id, record);
  }
  if (options.catalogue === 'long') {
    for (const record of longNames([...records.values()])) records.set(record.id, record);
  }
  // Recently updated subtitles carry the date of their revision.
  for (const update of RECENT_UPDATES) {
    const record = records.get(update.id);
    if (!record?.subtitles || update.episodeId) continue;
    const at = new Date(updateTime(update, started)).toISOString();
    records.set(update.id, { ...record, subtitles: { ...record.subtitles, updatedAt: at } });
  }
  const listeners = new Map<ApiTopic, Set<() => void>>();
  const failedPages = new Set<string>();
  const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
  const storage = options.storage ?? null;
  const storageKey = options.storageKey ?? 'jfox.mock';
  const kept = readPersisted(storage, storageKey);

  const scenario = options.sources ?? 'demo';
  const sources = scenario === 'none' || scenario === 'removed' ? [] : buildSources(started, scenario);
  const phone = options.phone ?? 'paired';
  const passcode = kept.passcode ?? options.appLock?.passcode ?? null;
  const challenge = options.challenge === true;
  const challenged = new Set<string>();
  // Started with the challenge on: as if every enabled source had been checked while the sites asked.
  const checked = (kept.sources ?? sources).map((source): Source => {
    if (!challenge || !source.enabled || source.problem === 'unsupported') return source;
    challenged.add(source.id);
    return { ...source, health: 'needs-verification', problem: null, checkedAt: new Date(started).toISOString() };
  });

  const state: MockState = {
    sources: checked,
    devices: kept.devices ?? buildDevices(started, phone),
    phoneEnabled: kept.phoneEnabled ?? phone !== 'off',
    // The library's state comes from its sync (mock/library.ts), which sets these as it runs.
    syncProgress: null,
    syncFailure: null,
    lastSync: null,
    passcode,
    // A passcode that was set before the reload locks the app, as the backend would.
    locked: passcode !== null && (kept.passcode != null || options.appLock?.locked !== false),
    lockFailures: kept.lockFailures ?? 0,
    lockWaitUntil: kept.lockWaitUntil ?? 0,
    imports: kept.imports ?? [],
    challenge,
    challenged,
    names: options.names ? { revision: 1, groups: NAME_GROUPS } : { revision: 0, groups: [] },
    // The sources the mock starts with have described the catalogue already, and removed ones had.
    indexed: kept.indexed ?? (scenario === 'removed' || (kept.sources ?? sources).length > 0),
  };

  const titles = (kind?: ContentKind): TitleRecord[] =>
    [...records.values()].filter((record) => kinds.includes(record.kind) && (!kind || record.kind === kind));

  const answer = <T>(value: T): Promise<T> =>
    latencyMs > 0 ? wait(latencyMs).then(() => value) : Promise.resolve().then(() => value);

  const emit = (topic: ApiTopic) => listeners.get(topic)?.forEach((listener) => listener());

  let names = createNameIndex(state.names.groups);

  return {
    kinds,
    capabilities: {
      browserSources: options.capabilities?.browserSources ?? true,
      verificationWindow: options.capabilities?.verificationWindow ?? true,
      subtitles,
      subtitleSync,
      phoneAccess: options.capabilities?.phoneAccess ?? true,
    },
    now,
    syncMs: options.syncMs ?? 1600,
    options,
    records,
    packages: new Map(subtitleSync ? fixtures.packages : []),
    state,
    reply: (value) => (options.hold ? new Promise(() => undefined) : answer(value)),
    replyNow: answer,
    wait,
    fail: (code, details) => Promise.reject(new ApiError(code, undefined, details)),
    pageFails(key) {
      if (options.catalogue !== 'broken' || failedPages.has(key)) return false;
      failedPages.add(key);
      return true;
    },
    emit,
    watch(topic, listener) {
      let set = listeners.get(topic);
      if (!set) listeners.set(topic, (set = new Set()));
      set.add(listener);
      return () => void set.delete(listener);
    },
    summary(id) {
      const record = records.get(id);
      return record && toSummary(record);
    },
    titles,
    pool: (kind) => (state.sources.length > 0 ? titles(kind) : []),
    known(id) {
      return state.indexed ? records.get(id) : undefined;
    },
    names: () => names,
    learnNames(groups) {
      state.names = { revision: state.names.revision + 1, groups };
      names = createNameIndex(groups);
      emit('names');
    },
    shareNames() {
      if (state.names.revision > 0) setNames(state.names.groups);
    },
    save() {
      if (!storage) return;
      const persisted: Persisted = {
        version: 1,
        passcode: state.passcode,
        lockFailures: state.lockFailures,
        lockWaitUntil: state.lockWaitUntil,
        sources: state.sources,
        devices: state.devices,
        phoneEnabled: state.phoneEnabled,
        imports: state.imports.slice(0, 20),
        indexed: state.indexed,
      };
      try {
        storage.setItem(storageKey, JSON.stringify(persisted));
      } catch {
        // Full or unavailable: the mock goes on from memory.
      }
    },
  };
}

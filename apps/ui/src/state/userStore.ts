import { classifyHistory } from '@jfox/recommend';
import type { ContentKind, LanguageCode } from '@jfox/subtitle-core';
import { DEFAULT_LOCALE, type Locale } from '../i18n';
import { nameKey, sameFollow } from '../data/names';
import {
  playableKey,
  type FollowTarget,
  type PlayableRef,
  type TitleSummary,
  type UserSignals,
} from '../data/types';
import { firstOfEach } from '../lib/unique';

/** Which subtitle lines are shown. `primary: null` turns subtitles off. */
export interface SubtitleMode {
  readonly primary: LanguageCode | null;
  /** A second, smaller line above the primary one. */
  readonly secondary: LanguageCode | null;
}

/** How large subtitles are drawn over the video. */
export const SUBTITLE_SIZES = ['small', 'standard', 'large', 'largest'] as const;
export type SubtitleSize = (typeof SUBTITLE_SIZES)[number];

/** What a size multiplies `--subtitle-primary` and `--subtitle-secondary` by. */
export const SUBTITLE_SCALE: Readonly<Record<SubtitleSize, number>> = {
  small: 0.85,
  standard: 1,
  large: 1.2,
  largest: 1.45,
};

/** The playback speeds offered, as `MediaClock.setRate` takes them. */
export const PLAYBACK_RATES = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;
export type PlaybackRate = (typeof PLAYBACK_RATES)[number];

export interface Preferences {
  readonly subtitleMode: SubtitleMode;
  /** Size of the subtitles over the video (the player scales its two lines by `SUBTITLE_SCALE`). */
  readonly subtitleSize: SubtitleSize;
  /** The rate playback starts at. */
  readonly playbackRate: PlaybackRate;
  /** How loud the player was last left, 0..1. */
  readonly volume: number;
  readonly muted: boolean;
  /** At the end of an episode, go on to the next one. */
  readonly autoplayNext: boolean;
  /** Open a title where it was left. Off: from the beginning, unless a link names a time. */
  readonly rememberPosition: boolean;
  /** Names in the interface language where a translation exists. Off: the original (Japanese) name first. */
  readonly autoTranslate: boolean;
  /** When the subtitle library syncs. */
  readonly subtitleSync: 'daily' | 'manual';
  /** Blur real cover images until hovered. */
  readonly coverBlur: boolean;
  /** While on, nothing is written to progress, history or searches. */
  readonly incognito: boolean;
  readonly locale: Locale;
  /**
   * The content kind last selected. It may name a kind the catalogue does not
   * offer (any more): read the kind in effect with `useContentKind()`.
   */
  readonly contentKind: ContentKind;
}

export interface Favourite {
  readonly titleId: string;
  readonly kind: ContentKind;
  /** Epoch ms. */
  readonly addedAt: number;
}

export interface Progress {
  readonly titleId: string;
  readonly episodeId: string | null;
  /** Content kind of the title, so that each kind has its own history and its own "continue". */
  readonly kind: ContentKind;
  readonly positionMs: number;
  readonly durationMs: number;
  readonly completed: boolean;
  /** The stream last used, so the same one can be offered again. */
  readonly streamId: string | null;
  /** Epoch ms. */
  readonly updatedAt: number;
}

/** What is remembered about a video file of the user's own. */
export interface LocalFileMemory {
  /** The subtitle offset the user set for it, ms. Positive: subtitles appear later. */
  readonly offsetMs: number;
  /** Epoch ms. The oldest entries go first when the map is full. */
  readonly updatedAt: number;
}

export interface UserState {
  readonly version: 1;
  /** Most recent first. */
  readonly favourites: readonly Favourite[];
  /**
   * Most recent first, by the names they were followed under. Two of them may
   * be of one person (`selectFollows` has everybody once): both are kept, for
   * what is known about names may change.
   */
  readonly follows: readonly FollowTarget[];
  /** Keyed by `playableKey`. */
  readonly progress: Readonly<Record<string, Progress>>;
  /** Playable keys, most recent first, no duplicates. */
  readonly history: readonly string[];
  /** Manual subtitle offsets in ms, keyed by `playableKey` + `@` + stream id. */
  readonly subtitleOffsets: Readonly<Record<string, number>>;
  /**
   * Subtitle offsets for local files, keyed by `fileFingerprint`
   * (state/localPlayback.ts): a hash, never the file's name.
   */
  readonly localFiles: Readonly<Record<string, LocalFileMemory>>;
  /** Titles the user asked not to be recommended again. Most recent first. */
  readonly hidden: readonly string[];
  /** What was searched for, as it was typed. Most recent first, no duplicates. */
  readonly searches: readonly string[];
  readonly preferences: Preferences;
}

export interface ProgressInput extends PlayableRef {
  readonly kind: ContentKind;
  readonly positionMs: number;
  readonly durationMs: number;
  readonly streamId?: string | null;
}

/**
 * Everything the app remembers about its user. State is immutable: every
 * change produces a new object and notifies.
 *
 * It lives in this browser's localStorage. In the real app the computer and
 * its phones share it through the backend: state/userSync.ts brings the two
 * together. Screens only ever see this interface.
 */
export interface UserStore {
  getState(): UserState;
  subscribe(listener: () => void): () => void;

  /** Returns whether the title is a favourite afterwards. */
  toggleFavourite(title: Pick<TitleSummary, 'id' | 'kind'>): boolean;
  /**
   * A follow is of a person (series, studio, director, genre), not of a name:
   * nothing changes when they are followed under another one, and unfollowing
   * removes every name they are saved under.
   */
  setFollowing(target: FollowTarget, following: boolean): void;
  /**
   * Puts back a favourite or a follow that was just removed, at the place it
   * had (`index` in the full list, as `state.favourites` / `state.follows`
   * had it). For "undo"; of somebody saved under several names each is put
   * back, the first in the list first.
   */
  restoreFavourite(entry: Favourite, index: number): void;
  restoreFollow(target: FollowTarget, index: number): void;
  /** Records where playback is. Ignored while incognito. */
  recordProgress(input: ProgressInput): void;
  removeFromHistory(ref: PlayableRef): void;
  /**
   * Puts back a history entry that was just removed, with its progress, at
   * `index` in `state.history` (default: most recent). For "undo".
   */
  restoreHistory(entry: Progress, index?: number): void;
  /** Clears progress and history; with a kind, only that kind's. */
  clearHistory(kind?: ContentKind): void;
  /**
   * `null` removes the manual offset, returning to the automatic one. Setting
   * one is ignored while incognito (it would record what was watched): the
   * player keeps it for the session itself.
   */
  setSubtitleOffset(ref: PlayableRef, streamId: string, offsetMs: number | null): void;
  /**
   * Remembers the subtitle offset the user set for a local file, by its
   * `fileFingerprint`; `null` forgets it. Kept for the last 200 files.
   * Setting one is ignored while incognito, like `setSubtitleOffset`.
   */
  setLocalSubtitleOffset(fingerprint: string, offsetMs: number | null): void;
  /** Hides a title from recommendations (`true`) or shows it again. */
  setHidden(titleId: string, hidden: boolean): void;
  /**
   * Remembers a search that was run; one run before moves to the front. Kept
   * for the last `SEARCHES_LIMIT`. Ignored while incognito.
   */
  rememberSearch(text: string): void;
  clearSearches(): void;
  /**
   * The `Api` answered title `from` under another id `to` (a code as typed,
   * an id that was superseded): everything kept under `from` moves to `to`
   * (see `rekeyState`). Does nothing when nothing is kept under `from`.
   */
  rekeyTitle(from: string, to: string): void;
  setPreference<K extends keyof Preferences>(key: K, value: Preferences[K]): void;
  /** Takes a whole state as it is: what the sync made of this device's changes and another's. */
  adopt(next: UserState): void;
  /** Back to the initial state. */
  reset(): void;
}

/** The part of `Storage` the store needs. */
export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface UserStoreOptions {
  /** Where to persist. Omit for an in-memory store. */
  readonly storage?: StorageLike | null;
  readonly storageKey?: string;
  /**
   * State used when nothing is stored yet, and by `reset`. The demo passes a
   * seeded viewer; with a real backend this must be `EMPTY_USER_STATE`, or
   * `reset()` and unreadable storage would bring fake history back.
   */
  readonly initial?: UserState;
  readonly now?: () => number;
  /**
   * Subscribes to changes made elsewhere (another window, another device).
   * Called once with a function that re-reads storage; returns the unsubscribe.
   */
  readonly watch?: (reload: () => void) => () => void;
}

const clampIndex = (index: number, length: number) =>
  Number.isFinite(index) ? Math.max(0, Math.min(length, Math.round(index))) : 0;

/** Playback past this fraction of the runtime counts as watched. */
export const COMPLETED_AT = 0.95;
/** Progress shorter than this is not worth resuming. */
export const RESUME_MIN_MS = 30_000;
export const HISTORY_LIMIT = 500;
/** How many local files are remembered. */
export const LOCAL_FILES_LIMIT = 200;
/** How many searches are remembered. */
export const SEARCHES_LIMIT = 6;

export const DEFAULT_PREFERENCES: Preferences = {
  subtitleMode: { primary: 'zh', secondary: 'ja' },
  subtitleSize: 'standard',
  playbackRate: 1,
  volume: 1,
  muted: false,
  autoplayNext: true,
  rememberPosition: true,
  autoTranslate: true,
  subtitleSync: 'daily',
  coverBlur: false,
  incognito: false,
  locale: DEFAULT_LOCALE,
  contentKind: 'live-action',
};

export const EMPTY_USER_STATE: UserState = {
  version: 1,
  favourites: [],
  follows: [],
  progress: {},
  history: [],
  subtitleOffsets: {},
  localFiles: {},
  hidden: [],
  searches: [],
  preferences: DEFAULT_PREFERENCES,
};

/*
 * Selectors: pure functions of the state and of what is known about names
 * (data/names.ts). Pass a content kind to see one kind only.
 */

export const isFavourite = (state: UserState, titleId: string): boolean =>
  state.favourites.some((f) => f.titleId === titleId);

export const selectFavourites = (state: UserState, kind?: ContentKind): readonly Favourite[] =>
  kind ? state.favourites.filter((f) => f.kind === kind) : state.favourites;

export const isFollowing = (state: UserState, target: Pick<FollowTarget, 'kind' | 'name'>): boolean =>
  state.follows.some((f) => sameFollow(f, target));

/** Who (or what) a follow is of: one key for every name of them. */
export const followKey = ({ kind, name }: Pick<FollowTarget, 'kind' | 'name'>): string =>
  `${kind}:${nameKey(kind, name)}`;

/**
 * Follows that belong to a content kind, plus those that are not tied to one.
 * Somebody saved under several names is there once, where the first of them is.
 */
export const selectFollows = (state: UserState, kind?: ContentKind): readonly FollowTarget[] =>
  firstOfEach(
    kind ? state.follows.filter((f) => f.contentKind === undefined || f.contentKind === kind) : state.follows,
    followKey,
  );

/** A name somebody is followed under, and its place in the store's `follows`. */
export interface FollowPlace {
  readonly follow: FollowTarget;
  readonly index: number;
}

/** Every name a follow is saved under, in the order of their places. */
export const followPlaces = (follows: readonly FollowTarget[], target: FollowTarget): FollowPlace[] =>
  follows.flatMap((follow, index) => (sameFollow(follow, target) ? [{ follow, index }] : []));

/** Unfollows somebody. What it returns takes that back: every name of them is where it was. */
export function unfollow(store: UserStore, target: FollowTarget): () => void {
  const places = followPlaces(store.getState().follows, target);
  store.setFollowing(target, false);
  // From the first place to the last, so that each name finds those before it back already.
  return () => places.forEach(({ follow, index }) => store.restoreFollow(follow, index));
}

export const getProgress = (state: UserState, ref: PlayableRef): Progress | null =>
  state.progress[playableKey(ref)] ?? null;

export const offsetKey = (ref: PlayableRef, streamId: string): string => `${playableKey(ref)}@${streamId}`;

/** The manual offset for a title on a stream, or `null` when none was set. */
export const getSubtitleOffset = (state: UserState, ref: PlayableRef, streamId: string): number | null =>
  state.subtitleOffsets[offsetKey(ref, streamId)] ?? null;

/** The offset the user set for a local file (by `fileFingerprint`), or `null` when none was set. */
export const getLocalSubtitleOffset = (state: UserState, fingerprint: string): number | null =>
  state.localFiles[fingerprint]?.offsetMs ?? null;

/** History entries with their progress, most recent first. */
export function selectHistory(state: UserState, kind?: ContentKind): Progress[] {
  const all = state.history.flatMap((key) => state.progress[key] ?? []);
  return kind ? all.filter((p) => p.kind === kind) : all;
}

/**
 * What there is to go on with (of a kind), most recent first: units neither
 * finished nor barely started, and of each title only the one played last.
 * Nothing while positions are not remembered (`rememberPosition` off): the
 * player would start each of them over.
 */
export function selectUnfinished(state: UserState, kind?: ContentKind): Progress[] {
  if (!state.preferences.rememberPosition) return [];
  const seen = new Set<string>();
  return selectHistory(state, kind).filter((p) => {
    if (p.completed || p.positionMs < RESUME_MIN_MS || seen.has(p.titleId)) return false;
    seen.add(p.titleId);
    return true;
  });
}

/** The most recently played unit (of a kind) that is neither finished nor barely started. */
export function selectContinueWatching(state: UserState, kind?: ContentKind): Progress | null {
  return selectUnfinished(state, kind)[0] ?? null;
}

/** How far something was watched, as its cover shows it. */
export interface Watched {
  readonly positionMs: number;
  /** 0..1 of its runtime. */
  readonly fraction: number;
  readonly completed: boolean;
}

/**
 * How far a title was watched, or one episode of it when `ref` names one;
 * `null` when it was not, or barely. A series stands where the episode
 * played last stands; one finished episode does not make the series watched.
 * While positions are not remembered, only what was watched to its end counts.
 */
export function selectWatched(state: UserState, ref: PlayableRef): Watched | null {
  const key = playableKey(ref);
  const latest =
    ref.episodeId || key in state.progress ? key : state.history.find((entry) => entry.startsWith(`${ref.titleId}#`));
  const unit = latest === undefined ? undefined : state.progress[latest];
  if (!unit || !(unit.durationMs > 0)) return null;
  if (unit.completed ? unit.episodeId !== null && !ref.episodeId : unit.positionMs < RESUME_MIN_MS) return null;
  if (!unit.completed && !state.preferences.rememberPosition) return null;
  return {
    positionMs: unit.positionMs,
    fraction: unit.completed ? 1 : Math.min(1, unit.positionMs / unit.durationMs),
    completed: unit.completed,
  };
}

/**
 * What the device tells the feed about its user. The history is read by
 * @jfox/recommend's `classifyHistory`: finished (anything watched to the
 * end), in progress, and abandoned (left early and not touched for a month;
 * a glance of under two minutes that long ago is forgotten). `now` is epoch ms.
 */
export function selectSignals(state: UserState, now: number = Date.now()): UserSignals {
  const history = selectHistory(state);
  const lists = classifyHistory(history, now);
  // Most recent first, as the history is.
  const inOrder = (ids: readonly string[]) => {
    const wanted = new Set(ids);
    return [...new Set(history.map((p) => p.titleId))].filter((id) => wanted.has(id));
  };
  const abandoned = inOrder(lists.abandoned);
  return {
    favourites: state.favourites.map((f) => f.titleId),
    // Once for each content kind they are followed in: the feed reads one kind at a time.
    follows: firstOfEach(state.follows, (f) => `${f.contentKind ?? ''}:${followKey(f)}`),
    watched: inOrder(lists.finished),
    inProgress: inOrder(lists.inProgress),
    ...(abandoned.length > 0 ? { abandoned } : {}),
    ...(state.hidden.length > 0 ? { hidden: state.hidden } : {}),
  };
}

/** `MOCK-101` and `MOCK-101#ep-2` are keyed by `MOCK-101`; the rest of the key (`#episode`, `@stream`) stays. */
function movedKey(key: string, from: string, to: string, after: readonly string[]): string | null {
  if (key === from) return to;
  return after.some((mark) => key.startsWith(from + mark)) ? to + key.slice(from.length) : null;
}

/**
 * The state with everything kept under title `from` moved to `to`:
 * favourites, hidden titles, and the progress, history and subtitle offsets
 * whose `playableKey` names it. Where `to` has an entry already, the newer
 * of the two stays (`addedAt`, `updatedAt`; history keeps the more recent
 * place; an offset follows the progress of its unit, and `to`'s when neither
 * has any). The same object when nothing is kept under `from`.
 */
export function rekeyState(state: UserState, from: string, to: string): UserState {
  if (from === to) return state;
  const playable = (key: string) => movedKey(key, from, to, ['#']);
  const keyed = (key: string) => movedKey(key, from, to, ['#', '@']);
  const touched =
    state.favourites.some((f) => f.titleId === from) ||
    state.hidden.includes(from) ||
    Object.keys(state.progress).some((key) => playable(key) !== null) ||
    Object.keys(state.subtitleOffsets).some((key) => keyed(key) !== null);
  if (!touched) return state;

  const moved = state.favourites.map((f) => (f.titleId === from ? { ...f, titleId: to } : f));
  const newest = new Map<string, Favourite>();
  for (const f of moved) {
    const seen = newest.get(f.titleId);
    if (!seen || f.addedAt > seen.addedAt) newest.set(f.titleId, f);
  }
  const favourites = moved.filter((f) => newest.get(f.titleId) === f);

  const progress: Record<string, Progress> = {};
  for (const [key, entry] of Object.entries(state.progress)) {
    const next = playable(key);
    if (next === null) continue;
    const there = state.progress[next];
    if (!there || entry.updatedAt > there.updatedAt) progress[next] = { ...entry, titleId: to };
  }
  for (const [key, entry] of Object.entries(state.progress)) {
    if (playable(key) === null && !(key in progress)) progress[key] = entry;
  }

  // Which side of a unit was used last: its offsets go with it.
  const updated = (key: string) => state.progress[key]?.updatedAt ?? -1;
  const subtitleOffsets: Record<string, number> = {};
  for (const [key, offset] of Object.entries(state.subtitleOffsets)) {
    const next = keyed(key);
    if (next === null) {
      if (!(key in subtitleOffsets)) subtitleOffsets[key] = offset;
      continue;
    }
    const unit = key.split('@')[0]!;
    const theirs = state.subtitleOffsets[next];
    if (theirs === undefined || updated(unit) > updated(playable(unit)!)) subtitleOffsets[next] = offset;
  }

  return {
    ...state,
    favourites,
    progress,
    history: [...new Set(state.history.map((key) => playable(key) ?? key))].filter((key) => key in progress),
    subtitleOffsets,
    hidden: [...new Set(state.hidden.map((id) => (id === from ? to : id)))],
  };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isStringArray = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((v) => typeof v === 'string');
const isKind = (value: unknown): value is ContentKind => value === 'live-action' || value === 'animation';

/** Reads persisted JSON defensively. Anything unusable falls back to `fallback`. */
export function parseUserState(json: string | null, fallback: UserState): UserState {
  if (!json) return fallback;
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return fallback;
  }
  if (!isRecord(raw) || raw.version !== 1) return fallback;

  const follows: FollowTarget[] | readonly FollowTarget[] = Array.isArray(raw.follows)
    ? raw.follows.flatMap((f: unknown): FollowTarget[] => {
        if (!isRecord(f) || typeof f.name !== 'string') return [];
        if (f.kind !== 'person' && f.kind !== 'series' && f.kind !== 'studio' && f.kind !== 'director' && f.kind !== 'genre') return [];
        return [{ kind: f.kind, name: f.name, ...(isKind(f.contentKind) ? { contentKind: f.contentKind } : {}) }];
      })
    : fallback.follows;

  // Favourites were plain title ids at first; those read as live action.
  const favourites: Favourite[] | readonly Favourite[] = Array.isArray(raw.favourites)
    ? raw.favourites.flatMap((f: unknown): Favourite[] => {
        if (typeof f === 'string') return [{ titleId: f, kind: 'live-action', addedAt: 0 }];
        if (!isRecord(f) || typeof f.titleId !== 'string') return [];
        return [
          {
            titleId: f.titleId,
            kind: isKind(f.kind) ? f.kind : 'live-action',
            addedAt: typeof f.addedAt === 'number' ? f.addedAt : 0,
          },
        ];
      })
    : fallback.favourites;

  const progress: Record<string, Progress> = {};
  if (isRecord(raw.progress)) {
    for (const [key, value] of Object.entries(raw.progress)) {
      if (
        isRecord(value) &&
        typeof value.titleId === 'string' &&
        typeof value.positionMs === 'number' &&
        typeof value.durationMs === 'number'
      ) {
        progress[key] = {
          titleId: value.titleId,
          episodeId: typeof value.episodeId === 'string' ? value.episodeId : null,
          kind: isKind(value.kind) ? value.kind : 'live-action',
          positionMs: value.positionMs,
          durationMs: value.durationMs,
          completed: value.completed === true,
          streamId: typeof value.streamId === 'string' ? value.streamId : null,
          updatedAt: typeof value.updatedAt === 'number' ? value.updatedAt : 0,
        };
      }
    }
  }

  const offsets: Record<string, number> = {};
  if (isRecord(raw.subtitleOffsets)) {
    for (const [key, value] of Object.entries(raw.subtitleOffsets)) {
      if (typeof value === 'number' && Number.isFinite(value)) offsets[key] = value;
    }
  }

  // Absent in state stored before local playback existed.
  const localFiles: Record<string, LocalFileMemory> = {};
  if (isRecord(raw.localFiles)) {
    for (const [key, value] of Object.entries(raw.localFiles)) {
      if (isRecord(value) && typeof value.offsetMs === 'number' && Number.isFinite(value.offsetMs)) {
        localFiles[key] = {
          offsetMs: value.offsetMs,
          updatedAt: typeof value.updatedAt === 'number' ? value.updatedAt : 0,
        };
      }
    }
  }

  const stored = isRecord(raw.preferences) ? raw.preferences : {};
  const mode = isRecord(stored.subtitleMode) ? stored.subtitleMode : null;
  const text = (value: unknown): string | null => (typeof value === 'string' ? value : null);
  const flag = (value: unknown, otherwise: boolean) => (typeof value === 'boolean' ? value : otherwise);
  const preferences: Preferences = {
    subtitleMode: mode
      ? { primary: text(mode.primary), secondary: text(mode.secondary) }
      : fallback.preferences.subtitleMode,
    subtitleSize: SUBTITLE_SIZES.find((size) => size === stored.subtitleSize) ?? fallback.preferences.subtitleSize,
    playbackRate: PLAYBACK_RATES.find((rate) => rate === stored.playbackRate) ?? fallback.preferences.playbackRate,
    volume:
      typeof stored.volume === 'number' && stored.volume >= 0 && stored.volume <= 1
        ? stored.volume
        : fallback.preferences.volume,
    muted: flag(stored.muted, fallback.preferences.muted),
    autoplayNext: flag(stored.autoplayNext, fallback.preferences.autoplayNext),
    rememberPosition: flag(stored.rememberPosition, fallback.preferences.rememberPosition),
    autoTranslate: flag(stored.autoTranslate, fallback.preferences.autoTranslate),
    subtitleSync:
      stored.subtitleSync === 'manual' || stored.subtitleSync === 'daily'
        ? stored.subtitleSync
        : fallback.preferences.subtitleSync,
    coverBlur: typeof stored.coverBlur === 'boolean' ? stored.coverBlur : fallback.preferences.coverBlur,
    incognito: typeof stored.incognito === 'boolean' ? stored.incognito : fallback.preferences.incognito,
    locale:
      stored.locale === 'zh-CN' || stored.locale === 'en' || stored.locale === 'es'
        ? stored.locale
        : fallback.preferences.locale,
    contentKind: isKind(stored.contentKind) ? stored.contentKind : fallback.preferences.contentKind,
  };

  return {
    version: 1,
    favourites,
    follows,
    progress,
    history: isStringArray(raw.history) ? raw.history.filter((key) => key in progress) : [],
    subtitleOffsets: offsets,
    localFiles,
    hidden: isStringArray(raw.hidden) ? [...new Set(raw.hidden)] : fallback.hidden,
    // Absent in state stored before searches were kept.
    searches: isStringArray(raw.searches) ? raw.searches.slice(0, SEARCHES_LIMIT) : fallback.searches,
    preferences,
  };
}

export function createUserStore(options: UserStoreOptions = {}): UserStore {
  const storage = options.storage ?? null;
  const storageKey = options.storageKey ?? 'jfox.user';
  const initial = options.initial ?? EMPTY_USER_STATE;
  const now = options.now ?? Date.now;
  const listeners = new Set<() => void>();

  const read = (): UserState => {
    try {
      return parseUserState(storage?.getItem(storageKey) ?? null, initial);
    } catch {
      return initial;
    }
  };
  let state = read();

  const notify = () => listeners.forEach((listener) => listener());
  // Another window or device wrote: take its state as it is.
  options.watch?.(() => {
    const next = read();
    if (JSON.stringify(next) === JSON.stringify(state)) return;
    state = next;
    notify();
  });

  const commit = (next: UserState) => {
    if (next === state) return;
    state = next;
    try {
      storage?.setItem(storageKey, JSON.stringify(state));
    } catch {
      // Storage full or unavailable: keep working from memory.
    }
    notify();
  };

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    toggleFavourite(title) {
      const rest = state.favourites.filter((f) => f.titleId !== title.id);
      const on = rest.length === state.favourites.length;
      commit({ ...state, favourites: on ? [{ titleId: title.id, kind: title.kind, addedAt: now() }, ...rest] : rest });
      return on;
    },

    setFollowing(target, following) {
      const rest = state.follows.filter((f) => !sameFollow(f, target));
      if (following === (rest.length !== state.follows.length)) return;
      const entry: FollowTarget = {
        kind: target.kind,
        name: target.name,
        ...(target.contentKind ? { contentKind: target.contentKind } : {}),
      };
      commit({ ...state, follows: following ? [entry, ...rest] : rest });
    },

    restoreFavourite(entry, index) {
      if (state.favourites.some((f) => f.titleId === entry.titleId)) return;
      const favourites = [...state.favourites];
      favourites.splice(clampIndex(index, favourites.length), 0, entry);
      commit({ ...state, favourites });
    },

    restoreFollow(target, index) {
      // By its text: the second name of somebody comes back beside the first.
      if (state.follows.some((f) => f.kind === target.kind && f.name === target.name)) return;
      const follows = [...state.follows];
      follows.splice(clampIndex(index, follows.length), 0, target);
      commit({ ...state, follows });
    },

    recordProgress(input) {
      if (state.preferences.incognito) return;
      if (!(input.durationMs > 0) || !Number.isFinite(input.positionMs)) return;
      const key = playableKey(input);
      const positionMs = Math.min(input.durationMs, Math.max(0, Math.round(input.positionMs)));
      const previous = state.progress[key];
      const entry: Progress = {
        titleId: input.titleId,
        episodeId: input.episodeId ?? null,
        kind: input.kind,
        positionMs,
        durationMs: input.durationMs,
        completed: positionMs >= input.durationMs * COMPLETED_AT,
        streamId: input.streamId ?? previous?.streamId ?? null,
        updatedAt: now(),
      };
      commit({
        ...state,
        progress: { ...state.progress, [key]: entry },
        history: [key, ...state.history.filter((k) => k !== key)].slice(0, HISTORY_LIMIT),
      });
    },

    removeFromHistory(ref) {
      const key = playableKey(ref);
      if (!(key in state.progress)) return;
      const { [key]: _removed, ...progress } = state.progress;
      commit({ ...state, progress, history: state.history.filter((k) => k !== key) });
    },

    restoreHistory(entry, index = 0) {
      const key = playableKey(entry);
      const history = state.history.filter((k) => k !== key);
      history.splice(clampIndex(index, history.length), 0, key);
      commit({ ...state, progress: { ...state.progress, [key]: entry }, history: history.slice(0, HISTORY_LIMIT) });
    },

    clearHistory(kind) {
      const gone = Object.entries(state.progress)
        .filter(([, entry]) => kind === undefined || entry.kind === kind)
        .map(([key]) => key);
      const orphans = state.history.filter((key) => !(key in state.progress));
      if (gone.length === 0 && orphans.length === 0) return;
      const progress = Object.fromEntries(Object.entries(state.progress).filter(([key]) => !gone.includes(key)));
      // Subtitle times set by hand tell what was watched as well. Those of a saved title stay.
      const saved = new Set(state.favourites.map((favourite) => favourite.titleId));
      const subtitleOffsets = Object.fromEntries(
        Object.entries(state.subtitleOffsets).filter(([key]) => {
          const unit = key.split('@')[0]!;
          return unit in progress || saved.has(unit.split('#')[0]!);
        }),
      );
      commit({ ...state, progress, history: state.history.filter((key) => key in progress), subtitleOffsets });
    },

    setSubtitleOffset(ref, streamId, offsetMs) {
      const key = offsetKey(ref, streamId);
      if (offsetMs !== null && state.preferences.incognito) return;
      if (offsetMs === null) {
        if (!(key in state.subtitleOffsets)) return;
        const { [key]: _removed, ...rest } = state.subtitleOffsets;
        commit({ ...state, subtitleOffsets: rest });
      } else if (Number.isFinite(offsetMs) && state.subtitleOffsets[key] !== offsetMs) {
        commit({ ...state, subtitleOffsets: { ...state.subtitleOffsets, [key]: Math.round(offsetMs) } });
      }
    },

    setLocalSubtitleOffset(fingerprint, offsetMs) {
      if (fingerprint === '') return;
      if (offsetMs !== null && state.preferences.incognito) return;
      const { [fingerprint]: previous, ...rest } = state.localFiles;
      if (offsetMs === null) {
        if (previous) commit({ ...state, localFiles: rest });
        return;
      }
      if (!Number.isFinite(offsetMs)) return;
      const rounded = Math.round(offsetMs);
      if (previous?.offsetMs === rounded) return;
      // The newest files stay; the map does not grow with every file ever opened.
      const kept = Object.entries(rest)
        .sort((a, b) => b[1].updatedAt - a[1].updatedAt)
        .slice(0, LOCAL_FILES_LIMIT - 1);
      commit({
        ...state,
        localFiles: { ...Object.fromEntries(kept), [fingerprint]: { offsetMs: rounded, updatedAt: now() } },
      });
    },

    setHidden(titleId, hidden) {
      const rest = state.hidden.filter((id) => id !== titleId);
      if (hidden === (rest.length !== state.hidden.length)) return;
      commit({ ...state, hidden: hidden ? [titleId, ...rest] : rest });
    },

    rememberSearch(text) {
      const search = text.trim();
      if (search === '' || state.preferences.incognito || state.searches[0] === search) return;
      const same = search.toLowerCase();
      const rest = state.searches.filter((entry) => entry.toLowerCase() !== same);
      commit({ ...state, searches: [search, ...rest].slice(0, SEARCHES_LIMIT) });
    },

    clearSearches() {
      if (state.searches.length > 0) commit({ ...state, searches: [] });
    },

    rekeyTitle(from, to) {
      commit(rekeyState(state, from, to));
    },

    setPreference(key, value) {
      if (Object.is(state.preferences[key], value)) return;
      commit({ ...state, preferences: { ...state.preferences, [key]: value } });
    },

    adopt(next) {
      commit(next);
    },

    reset() {
      try {
        storage?.removeItem(storageKey);
      } catch {
        // Nothing to remove.
      }
      if (state !== initial) {
        state = initial;
        notify();
      }
    },
  };
}

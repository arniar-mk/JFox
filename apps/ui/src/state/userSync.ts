import { ApiError, type Api } from '../data/api';
import type { UserStateSaved } from '../data/types';
import {
  EMPTY_USER_STATE,
  HISTORY_LIMIT,
  parseUserState,
  SEARCHES_LIMIT,
  type Preferences,
  type StorageLike,
  type UserState,
  type UserStore,
} from './userStore';

/*
 * The computer and its phones keep one list of favourites, one history, one
 * place in every film. Each has its own copy (the user store, in this
 * browser's storage), which works at once and without the network; the
 * backend keeps the one they all agree on.
 *
 * What was last agreed on is remembered beside the copy (`base`). A change
 * made here since, and one made elsewhere since, are told apart by comparing
 * both with it, so that neither is lost and a favourite removed on the phone
 * does not come back from the computer.
 *
 * Preferences stay with each device: how large subtitles are on a phone says
 * nothing about the television. The computer's go along in the document only
 * to be where a new phone, or a window whose storage was lost, starts from.
 */

/** Equal by content; the order of an object's keys does not matter. */
export function sameContent(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const [x, y] = [a as Record<string, unknown>, b as Record<string, unknown>];
  const keys = Object.keys(x);
  return keys.length === Object.keys(y).length && keys.every((key) => key in y && sameContent(x[key], y[key]));
}

/** Per entry: whoever changed it since `base` is right; when both did, `newer` decides, and a change beats a removal. */
function mergeRecord<T>(
  base: Readonly<Record<string, T>>,
  mine: Readonly<Record<string, T>>,
  theirs: Readonly<Record<string, T>>,
  newer: (mine: T, theirs: T) => T,
): Record<string, T> {
  const out: Record<string, T> = {};
  for (const key of new Set([...Object.keys(mine), ...Object.keys(theirs)])) {
    const [b, m, t] = [base[key], mine[key], theirs[key]];
    const both = m === undefined ? t : t === undefined ? m : newer(m, t);
    const chosen = sameContent(m, b) ? t : sameContent(t, b) ? m : both;
    if (chosen !== undefined) out[key] = chosen;
  }
  return out;
}

/** A list without duplicates, most recent first. Changed on both sides: what either removed goes, what either added stays. */
function mergeList<T>(
  base: readonly T[],
  mine: readonly T[],
  theirs: readonly T[],
  keyOf: (item: T) => string,
  /** When an item was added, where the item says so. */
  time?: (item: T) => number,
): readonly T[] {
  if (sameContent(theirs, base) || sameContent(mine, theirs)) return mine;
  if (sameContent(mine, base)) return theirs;
  const keys = (items: readonly T[]) => new Set(items.map(keyOf));
  const [before, here, there] = [keys(base), keys(mine), keys(theirs)];
  const added = mine.filter((item) => !there.has(keyOf(item)) && !before.has(keyOf(item)));
  const kept = theirs.filter((item) => here.has(keyOf(item)) || !before.has(keyOf(item)));
  const merged = [...added, ...kept];
  return time ? merged.sort((a, b) => time(b) - time(a)) : merged;
}

const later = <T extends { readonly updatedAt: number }>(mine: T, theirs: T): T =>
  theirs.updatedAt > mine.updatedAt ? theirs : mine;

/** One state out of this device's and the backend's, given what both were (`base`). Preferences are this device's. */
export function mergeUserState(base: UserState, mine: UserState, theirs: UserState): UserState {
  const progress = mergeRecord(base.progress, mine.progress, theirs.progress, later);
  const time = (key: string) => progress[key]?.updatedAt ?? 0;
  const listed = mergeList(base.history, mine.history, theirs.history, (key) => key, time).filter(
    (key) => key in progress,
  );
  // Cleared on one side and watched again on the other: it is history again.
  const back = [...mine.history, ...theirs.history].filter((key) => key in progress && !listed.includes(key));
  const history = back.length === 0 ? listed : [...new Set([...listed, ...back])].sort((a, b) => time(b) - time(a));
  return {
    version: 1,
    favourites: mergeList(
      base.favourites,
      mine.favourites,
      theirs.favourites,
      (f) => f.titleId,
      (f) => f.addedAt,
    ),
    follows: mergeList(base.follows, mine.follows, theirs.follows, (f) => `${f.kind}\n${f.name}`),
    progress,
    history: history.slice(0, HISTORY_LIMIT),
    subtitleOffsets: mergeRecord(base.subtitleOffsets, mine.subtitleOffsets, theirs.subtitleOffsets, (m) => m),
    localFiles: mergeRecord(base.localFiles, mine.localFiles, theirs.localFiles, later),
    hidden: mergeList(base.hidden, mine.hidden, theirs.hidden, (id) => id),
    searches: mergeList(base.searches, mine.searches, theirs.searches, (text) => text.toLowerCase()).slice(
      0,
      SEARCHES_LIMIT,
    ),
    preferences: mine.preferences,
  };
}

/** The computer's preferences as the document carries them: not how loud it is. */
function carried({ volume: _volume, muted: _muted, ...rest }: Preferences): Partial<Preferences> {
  return rest;
}

/** What is compared and agreed on: everything but the preferences. */
const shared = ({ preferences: _preferences, ...rest }: UserState) => rest;

export interface UserSyncOptions {
  readonly store: UserStore;
  readonly api: Pick<Api, 'getUserState' | 'saveUserState' | 'watch'>;
  readonly storage: StorageLike | null;
  /** Where what was last agreed on is kept. */
  readonly baseKey: string;
  /** The computer, or one of its phones. */
  readonly computer: boolean;
  /** How long a change waits for the next one before it is sent, ms. */
  readonly delayMs?: number;
  /** How long after a failure it is tried again, ms. */
  readonly retryMs?: number;
}

export interface UserSync {
  /** The first exchange with the backend has been made, or has failed. */
  readonly ready: Promise<void>;
  stop(): void;
}

interface Agreed {
  readonly revision: number;
  readonly state: UserState;
  /** The computer's preferences, as the document carries them. */
  readonly preferences: unknown;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Keeps the user store and the backend's document the same, until stopped. */
export function syncUserStore(options: UserSyncOptions): UserSync {
  const { store, api, storage, baseKey, computer } = options;
  const { delayMs = 1000, retryMs = 15_000 } = options;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let running: Promise<void> | null = null;
  /** What to do once the exchange under way is over. */
  let next: 'push' | 'pull' | null = null;

  /** Whether this device starts with nothing of its own: storage was empty or could not be read. */
  let fresh = store.getState() === EMPTY_USER_STATE;

  const agreedOn = (revision: number, state: unknown): Agreed => ({
    revision,
    state: parseUserState(JSON.stringify(state), EMPTY_USER_STATE),
    preferences: isRecord(state) ? state.preferences : undefined,
  });
  const readBase = (): Agreed | null => {
    // A copy that is gone was not emptied by the user: with the old base it would look as if everything had been removed.
    if (fresh) return null;
    try {
      const kept: unknown = JSON.parse(storage?.getItem(baseKey) ?? 'null');
      return isRecord(kept) && typeof kept.revision === 'number' && isRecord(kept.state)
        ? agreedOn(kept.revision, kept.state)
        : null;
    } catch {
      return null;
    }
  };
  let base = readBase();

  const documentOf = (state: UserState, preferences: unknown): Record<string, unknown> => ({
    ...shared(state),
    ...(computer ? { preferences: carried(state.preferences) } : preferences === undefined ? {} : { preferences }),
  });

  const agree = (revision: number, state: Record<string, unknown>) => {
    base = agreedOn(revision, state);
    try {
      storage?.setItem(baseKey, JSON.stringify({ revision, state }));
    } catch {
      // Storage full: the next start compares with an older one, which only finds more changes than there were.
    }
  };

  /** Takes in what the backend has, and sends back what it does not have yet. */
  const exchange = async (pull: boolean): Promise<void> => {
    let answer: Pick<UserStateSaved, 'revision' | 'state'> =
      pull || !base ? await api.getUserState!(base?.revision) : { revision: base.revision };
    for (let round = 0; round < 5 && !stopped; round++) {
      const kept =
        answer.state === undefined ? base : answer.state === null ? null : agreedOn(answer.revision, answer.state);
      // Nothing kept, or an older document than the one agreed on (the backend's file was replaced): everything here is news to it.
      const before = kept && base && kept.revision >= base.revision ? base.state : EMPTY_USER_STATE;
      const mine = store.getState();
      let merged = mergeUserState(before, mine, kept?.state ?? EMPTY_USER_STATE);
      if (fresh && kept?.preferences !== undefined) {
        const { volume, muted, incognito } = mine.preferences;
        // That the computer remembers nothing right now is for its own window only, not for a new phone.
        merged = {
          ...merged,
          preferences: { ...kept.state.preferences, volume, muted, ...(computer ? {} : { incognito }) },
        };
      }
      fresh = false;
      if (kept && answer.state) agree(answer.revision, answer.state);
      if (!sameContent(merged, mine)) store.adopt(merged);

      const document = documentOf(merged, kept?.preferences);
      if (
        kept &&
        sameContent(shared(kept.state), shared(merged)) &&
        sameContent(document.preferences, kept.preferences)
      )
        return;
      const saved = await api.saveUserState!(answer.revision, document);
      if (saved.saved) return agree(saved.revision, document);
      answer = saved;
    }
  };

  const run = (kind: 'push' | 'pull'): Promise<void> => {
    if (running) {
      if (next !== 'pull') next = kind;
      return running;
    }
    running = exchange(kind === 'pull')
      .catch((error: unknown) => {
        // Locked: the unlocking says when to try again.
        if (!(error instanceof ApiError && error.message.startsWith('LOCKED'))) schedule('pull', retryMs);
      })
      .finally(() => {
        running = null;
        const waiting = next;
        next = null;
        if (waiting && !stopped) void run(waiting);
      });
    return running;
  };

  function schedule(kind: 'push' | 'pull', after: number) {
    if (timer !== null || stopped) return;
    timer = setTimeout(() => {
      timer = null;
      void run(kind);
    }, after);
  }

  const ready = run('pull');
  const stops = [
    store.subscribe(() => schedule('push', delayMs)),
    api.watch('user-state', () => void run('pull')),
    // While the app is locked the backend gives nothing out.
    api.watch('app-lock', () => void run('pull')),
  ];
  return {
    ready,
    stop() {
      stopped = true;
      if (timer !== null) clearTimeout(timer);
      stops.forEach((stop) => stop());
    },
  };
}

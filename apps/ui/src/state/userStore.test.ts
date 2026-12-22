import { afterEach, describe, expect, it, vi } from 'vitest';
import { setNames } from '../data/names';
import {
  createUserStore,
  DEFAULT_PREFERENCES,
  EMPTY_USER_STATE,
  followKey,
  getLocalSubtitleOffset,
  getProgress,
  getSubtitleOffset,
  isFavourite,
  isFollowing,
  LOCAL_FILES_LIMIT,
  parseUserState,
  SEARCHES_LIMIT,
  selectContinueWatching,
  selectFavourites,
  selectFollows,
  selectHistory,
  selectSignals,
  selectUnfinished,
  selectWatched,
  type StorageLike,
  type UserState,
} from './userStore';

function memoryStorage(initial: Record<string, string> = {}): StorageLike & { data: Record<string, string> } {
  const data = { ...initial };
  return {
    data,
    getItem: (key) => data[key] ?? null,
    setItem: (key, value) => {
      data[key] = value;
    },
    removeItem: (key) => {
      delete data[key];
    },
  };
}

const person = (name: string) => ({ kind: 'person', name }) as const;
const film = (id: string) => ({ id, kind: 'live-action' }) as const;
const ids = (state: UserState) => state.favourites.map((f) => f.titleId);

describe('searches', () => {
  it('keeps the last ones, newest first and each once', () => {
    const storage = memoryStorage();
    const store = createUserStore({ storage, storageKey: 'u' });
    store.rememberSearch('  演员甲 ');
    store.rememberSearch('jfx-204');
    store.rememberSearch('');
    store.rememberSearch('演员甲');
    store.rememberSearch('JFX-204');
    expect(store.getState().searches).toEqual(['JFX-204', '演员甲']);
    expect(createUserStore({ storage, storageKey: 'u' }).getState().searches).toEqual(['JFX-204', '演员甲']);
    for (let n = 0; n < SEARCHES_LIMIT + 3; n++) store.rememberSearch(`第 ${n} 次`);
    expect(store.getState().searches).toHaveLength(SEARCHES_LIMIT);
    store.clearSearches();
    expect(store.getState().searches).toEqual([]);
  });

  it('keeps none while incognito, and leaves the earlier ones alone', () => {
    const store = createUserStore();
    store.rememberSearch('演员甲');
    store.setPreference('incognito', true);
    store.rememberSearch('演员乙');
    expect(store.getState().searches).toEqual(['演员甲']);
  });

  it('reads state stored before there were any', () => {
    const { searches: _searches, ...before } = EMPTY_USER_STATE;
    expect(parseUserState(JSON.stringify(before), EMPTY_USER_STATE).searches).toEqual([]);
    expect(parseUserState(JSON.stringify({ ...before, searches: [1] }), EMPTY_USER_STATE).searches).toEqual([]);
  });
});

describe('favourites and follows', () => {
  it('toggles a favourite, newest first', () => {
    const store = createUserStore();
    expect(store.toggleFavourite(film('A'))).toBe(true);
    expect(store.toggleFavourite(film('B'))).toBe(true);
    expect(ids(store.getState())).toEqual(['B', 'A']);
    expect(isFavourite(store.getState(), 'A')).toBe(true);
    expect(store.toggleFavourite(film('A'))).toBe(false);
    expect(ids(store.getState())).toEqual(['B']);
  });

  it('follows and unfollows by kind and name', () => {
    const store = createUserStore();
    store.setFollowing(person('演员甲'), true);
    store.setFollowing({ kind: 'series', name: '演员甲' }, true);
    expect(store.getState().follows).toHaveLength(2);
    expect(isFollowing(store.getState(), person('演员甲'))).toBe(true);
    store.setFollowing(person('演员甲'), false);
    expect(isFollowing(store.getState(), person('演员甲'))).toBe(false);
    expect(isFollowing(store.getState(), { kind: 'series', name: '演员甲' })).toBe(true);
    store.setFollowing({ kind: 'director', name: '导演甲' }, true);
    store.setFollowing({ kind: 'genre', name: '剧情' }, true);
    expect(isFollowing(store.getState(), { kind: 'director', name: '导演甲' })).toBe(true);
    expect(isFollowing(store.getState(), { kind: 'genre', name: '剧情' })).toBe(true);
    const parsed = parseUserState(JSON.stringify(store.getState()), EMPTY_USER_STATE);
    expect(isFollowing(parsed, { kind: 'director', name: '导演甲' })).toBe(true);
    expect(isFollowing(parsed, { kind: 'genre', name: '剧情' })).toBe(true);
  });

  it('does not notify when nothing changes', () => {
    const store = createUserStore();
    store.setFollowing(person('演员甲'), true);
    const listener = vi.fn();
    store.subscribe(listener);
    store.setFollowing(person('演员甲'), true);
    store.setFollowing(person('演员乙'), false);
    store.setPreference('coverBlur', false);
    expect(listener).not.toHaveBeenCalled();
  });
});

describe('somebody with several names', () => {
  afterEach(() => setNames([]));
  const known = () => setNames([{ kind: 'person', names: ['山田花子', 'Hanako Yamada', '山田はな'] }]);
  const names = (follows: readonly { name: string }[]) => follows.map((f) => f.name);
  /** Followed twice before anybody knew it was one person, the English name last. */
  const twice = () => {
    const store = createUserStore();
    for (const name of ['佐藤', '山田花子', '演员甲', 'Hanako Yamada']) store.setFollowing(person(name), true);
    return store;
  };

  it('is followed once, where the first of the names is, and under any of them', () => {
    const store = twice();
    expect(names(selectFollows(store.getState()))).toEqual(['Hanako Yamada', '演员甲', '山田花子', '佐藤']);
    expect(isFollowing(store.getState(), person('山田はな'))).toBe(false);
    known();
    expect(names(selectFollows(store.getState()))).toEqual(['Hanako Yamada', '演员甲', '佐藤']);
    for (const name of ['山田花子', 'Hanako Yamada', '山田はな', 'hanako yamada']) {
      expect(isFollowing(store.getState(), person(name))).toBe(true);
      expect(followKey(person(name))).toBe(followKey(person('山田花子')));
    }
    expect(isFollowing(store.getState(), { kind: 'director', name: '山田花子' })).toBe(false);
  });

  it('is two again when the names turn out to be of two people: what is saved stays', () => {
    const store = twice();
    known();
    expect(selectFollows(store.getState())).toHaveLength(3);
    expect(store.getState().follows).toHaveLength(4);
    setNames([]);
    expect(selectFollows(store.getState())).toBe(store.getState().follows);
  });

  it('is not followed a second time under another name', () => {
    known();
    const store = createUserStore();
    store.setFollowing(person('山田花子'), true);
    const listener = vi.fn();
    store.subscribe(listener);
    store.setFollowing(person('Hanako Yamada'), true);
    expect(listener).not.toHaveBeenCalled();
    expect(names(store.getState().follows)).toEqual(['山田花子']);
  });

  it('is unfollowed under every name, and comes back with each at its place', () => {
    const store = twice();
    known();
    const { follows } = store.getState();
    store.setFollowing(person('山田はな'), false);
    expect(names(store.getState().follows)).toEqual(['演员甲', '佐藤']);
    store.restoreFollow(person('Hanako Yamada'), 0);
    store.restoreFollow(person('山田花子'), 2);
    expect(store.getState().follows).toEqual(follows);
    // Once: undo pressed twice puts nothing there a second time.
    store.restoreFollow(person('山田花子'), 2);
    expect(store.getState().follows).toEqual(follows);
  });

  it('is one signal for the feed, and one for each content kind they are followed in', () => {
    const store = twice();
    expect(selectSignals(store.getState()).follows).toBe(store.getState().follows);
    known();
    expect(names(selectSignals(store.getState()).follows)).toEqual(['Hanako Yamada', '演员甲', '佐藤']);
    store.setFollowing(person('山田花子'), false);
    store.restoreFollow({ ...person('山田花子'), contentKind: 'live-action' }, 0);
    store.restoreFollow({ ...person('Hanako Yamada'), contentKind: 'animation' }, 1);
    expect(names(selectSignals(store.getState()).follows)).toEqual(['山田花子', 'Hanako Yamada', '演员甲', '佐藤']);
    expect(names(selectFollows(store.getState(), 'animation'))).toEqual(['Hanako Yamada', '演员甲', '佐藤']);
    expect(names(selectFollows(store.getState(), 'live-action'))).toEqual(['山田花子', '演员甲', '佐藤']);
    expect(selectFollows(store.getState())).toHaveLength(3);
  });

  it('is known by the table where a genre is concerned', () => {
    const store = createUserStore();
    store.setFollowing({ kind: 'genre', name: '制服誘惑' }, true);
    expect(isFollowing(store.getState(), { kind: 'genre', name: 'Uniform' })).toBe(true);
    store.setFollowing({ kind: 'genre', name: 'uniform' }, false);
    expect(store.getState().follows).toEqual([]);
  });
});

describe('progress and history', () => {
  it('records progress and moves the title to the front of history', () => {
    let now = 1000;
    const store = createUserStore({ now: () => now });
    store.recordProgress({ kind: 'live-action', titleId: 'A', positionMs: 60_000, durationMs: 600_000 });
    now = 2000;
    store.recordProgress({
      kind: 'live-action',
      titleId: 'B',
      positionMs: 90_000,
      durationMs: 600_000,
      streamId: 's1',
    });
    now = 3000;
    store.recordProgress({ kind: 'live-action', titleId: 'A', positionMs: 120_000, durationMs: 600_000 });
    const state = store.getState();
    expect(state.history).toEqual(['A', 'B']);
    expect(getProgress(state, { titleId: 'A' })).toMatchObject({
      positionMs: 120_000,
      updatedAt: 3000,
      completed: false,
    });
    expect(getProgress(state, { titleId: 'B' })?.streamId).toBe('s1');
    expect(getProgress(state, { titleId: 'C' })).toBeNull();
  });

  it('keys episodes separately from their title', () => {
    const store = createUserStore();
    store.recordProgress({
      kind: 'animation',
      titleId: 'ani',
      episodeId: 'ep-01',
      positionMs: 60_000,
      durationMs: 1_440_000,
    });
    store.recordProgress({
      kind: 'animation',
      titleId: 'ani',
      episodeId: 'ep-02',
      positionMs: 30_000,
      durationMs: 1_440_000,
    });
    expect(store.getState().history).toEqual(['ani#ep-02', 'ani#ep-01']);
    expect(getProgress(store.getState(), { titleId: 'ani', episodeId: 'ep-01' })?.positionMs).toBe(60_000);
    expect(getProgress(store.getState(), { titleId: 'ani' })).toBeNull();
  });

  it('marks a title completed near the end and clamps the position', () => {
    const store = createUserStore();
    store.recordProgress({ kind: 'live-action', titleId: 'A', positionMs: 580_000, durationMs: 600_000 });
    expect(getProgress(store.getState(), { titleId: 'A' })?.completed).toBe(true);
    store.recordProgress({ kind: 'live-action', titleId: 'B', positionMs: 900_000, durationMs: 600_000 });
    expect(getProgress(store.getState(), { titleId: 'B' })?.positionMs).toBe(600_000);
    store.recordProgress({ kind: 'live-action', titleId: 'C', positionMs: -50, durationMs: 600_000 });
    expect(getProgress(store.getState(), { titleId: 'C' })?.positionMs).toBe(0);
  });

  it('ignores progress without a duration', () => {
    const store = createUserStore();
    store.recordProgress({ kind: 'live-action', titleId: 'A', positionMs: 10, durationMs: 0 });
    store.recordProgress({ kind: 'live-action', titleId: 'A', positionMs: Number.NaN, durationMs: 10 });
    expect(store.getState().history).toEqual([]);
  });

  it('writes nothing while incognito', () => {
    const store = createUserStore();
    store.setPreference('incognito', true);
    store.recordProgress({ kind: 'live-action', titleId: 'A', positionMs: 60_000, durationMs: 600_000 });
    expect(store.getState().history).toEqual([]);
    store.setPreference('incognito', false);
    store.recordProgress({ kind: 'live-action', titleId: 'A', positionMs: 60_000, durationMs: 600_000 });
    expect(store.getState().history).toEqual(['A']);
  });

  it('picks the most recent unfinished title to continue', () => {
    const store = createUserStore();
    expect(selectContinueWatching(store.getState())).toBeNull();
    store.recordProgress({ kind: 'live-action', titleId: 'old', positionMs: 100_000, durationMs: 600_000 });
    store.recordProgress({ kind: 'live-action', titleId: 'done', positionMs: 600_000, durationMs: 600_000 });
    store.recordProgress({ kind: 'live-action', titleId: 'barely', positionMs: 5000, durationMs: 600_000 });
    expect(selectContinueWatching(store.getState())?.titleId).toBe('old');
    expect(selectHistory(store.getState()).map((p) => p.titleId)).toEqual(['barely', 'done', 'old']);
  });

  it('lists every unfinished title once, most recent first', () => {
    const store = createUserStore();
    const at = (titleId: string, positionMs: number, episodeId?: string) =>
      store.recordProgress({ kind: 'live-action', titleId, episodeId, positionMs, durationMs: 600_000 });
    at('old', 100_000);
    at('series', 90_000, 'ep-1');
    at('done', 600_000);
    at('series', 60_000, 'ep-2');
    at('barely', 5000);
    expect(selectUnfinished(store.getState()).map((p) => [p.titleId, p.episodeId])).toEqual([
      ['series', 'ep-2'],
      ['old', null],
    ]);
    expect(selectUnfinished(store.getState(), 'animation')).toEqual([]);
  });

  it('has nothing to go on with, and no place to show, while positions are not remembered', () => {
    const store = createUserStore();
    store.recordProgress({ kind: 'live-action', titleId: 'half', positionMs: 300_000, durationMs: 600_000 });
    store.recordProgress({ kind: 'live-action', titleId: 'done', positionMs: 600_000, durationMs: 600_000 });
    store.setPreference('rememberPosition', false);
    expect(selectUnfinished(store.getState())).toEqual([]);
    expect(selectContinueWatching(store.getState())).toBeNull();
    expect(selectWatched(store.getState(), { titleId: 'half' })).toBeNull();
    expect(selectWatched(store.getState(), { titleId: 'done' })?.completed).toBe(true);
    // Nothing was forgotten: switched on again, it is all there.
    expect(selectHistory(store.getState())).toHaveLength(2);
    store.setPreference('rememberPosition', true);
    expect(selectUnfinished(store.getState()).map((p) => p.titleId)).toEqual(['half']);
  });

  it('says how far a title was watched', () => {
    const store = createUserStore();
    const at = (titleId: string, positionMs: number, episodeId?: string) =>
      store.recordProgress({ kind: 'live-action', titleId, episodeId, positionMs, durationMs: 600_000 });
    at('half', 300_000);
    at('done', 600_000);
    at('barely', 5000);
    const watched = (titleId: string, episodeId?: string) => selectWatched(store.getState(), { titleId, episodeId });
    expect(watched('half')).toEqual({ positionMs: 300_000, fraction: 0.5, completed: false });
    expect(watched('done')).toMatchObject({ fraction: 1, completed: true });
    expect(watched('barely')).toBeNull();
    expect(watched('unknown')).toBeNull();
    // Another title whose id merely begins the same is another title.
    expect(watched('hal')).toBeNull();
  });

  it('speaks for a series by the episode played last, and never calls it watched for one episode', () => {
    const store = createUserStore();
    const at = (episodeId: string, positionMs: number) =>
      store.recordProgress({ kind: 'animation', titleId: 'S', episodeId, positionMs, durationMs: 600_000 });
    at('ep-1', 600_000);
    expect(selectWatched(store.getState(), { titleId: 'S' })).toBeNull();
    expect(selectWatched(store.getState(), { titleId: 'S', episodeId: 'ep-1' })?.completed).toBe(true);
    at('ep-2', 150_000);
    expect(selectWatched(store.getState(), { titleId: 'S' })).toMatchObject({ fraction: 0.25, completed: false });
  });

  it('removes one entry or clears everything', () => {
    const store = createUserStore();
    store.recordProgress({ kind: 'live-action', titleId: 'A', positionMs: 60_000, durationMs: 600_000 });
    store.recordProgress({ kind: 'live-action', titleId: 'B', positionMs: 60_000, durationMs: 600_000 });
    store.removeFromHistory({ titleId: 'A' });
    expect(store.getState().history).toEqual(['B']);
    expect(getProgress(store.getState(), { titleId: 'A' })).toBeNull();
    store.clearHistory();
    expect(store.getState().history).toEqual([]);
    expect(store.getState().progress).toEqual({});
  });

  it('derives the signals the feed needs', () => {
    const store = createUserStore();
    store.toggleFavourite(film('F'));
    store.setFollowing(person('演员甲'), true);
    store.recordProgress({ kind: 'live-action', titleId: 'W', positionMs: 600_000, durationMs: 600_000 });
    store.recordProgress({ kind: 'live-action', titleId: 'P', positionMs: 60_000, durationMs: 600_000 });
    expect(selectSignals(store.getState())).toEqual({
      favourites: ['F'],
      follows: [person('演员甲')],
      watched: ['W'],
      inProgress: ['P'],
    });
  });
});

describe('preferences and subtitle offsets', () => {
  it('starts from the defaults and updates one preference at a time', () => {
    const store = createUserStore();
    expect(store.getState().preferences).toEqual(DEFAULT_PREFERENCES);
    store.setPreference('subtitleMode', { primary: 'en', secondary: null });
    store.setPreference('coverBlur', true);
    expect(store.getState().preferences).toMatchObject({
      subtitleMode: { primary: 'en', secondary: null },
      coverBlur: true,
      incognito: false,
    });
  });

  it('keeps an offset per title and stream', () => {
    const store = createUserStore();
    const ref = { titleId: 'JFX-204' };
    expect(getSubtitleOffset(store.getState(), ref, 'b')).toBeNull();
    store.setSubtitleOffset(ref, 'b', 2900);
    store.setSubtitleOffset(ref, 'a', -500);
    store.setSubtitleOffset({ titleId: 'ani', episodeId: 'ep-01' }, 'b', 100);
    expect(getSubtitleOffset(store.getState(), ref, 'b')).toBe(2900);
    expect(getSubtitleOffset(store.getState(), ref, 'a')).toBe(-500);
    expect(getSubtitleOffset(store.getState(), { titleId: 'ani', episodeId: 'ep-01' }, 'b')).toBe(100);
    store.setSubtitleOffset(ref, 'b', null);
    expect(getSubtitleOffset(store.getState(), ref, 'b')).toBeNull();
    expect(getSubtitleOffset(store.getState(), ref, 'a')).toBe(-500);
  });

  it('remembers the offset set for a local file, by its fingerprint', () => {
    let now = 1000;
    const listener = vi.fn();
    const store = createUserStore({ now: () => now });
    store.subscribe(listener);
    expect(getLocalSubtitleOffset(store.getState(), 'abc-1-2')).toBeNull();

    store.setLocalSubtitleOffset('abc-1-2', 1499.6);
    expect(getLocalSubtitleOffset(store.getState(), 'abc-1-2')).toBe(1500);
    expect(store.getState().localFiles['abc-1-2']).toEqual({ offsetMs: 1500, updatedAt: 1000 });
    // Zero is an offset too: the user said these subtitles are in time.
    store.setLocalSubtitleOffset('other', 0);
    expect(getLocalSubtitleOffset(store.getState(), 'other')).toBe(0);
    expect(listener).toHaveBeenCalledTimes(2);

    // The same value again, no fingerprint, not a number: nothing changes.
    now = 2000;
    store.setLocalSubtitleOffset('abc-1-2', 1500);
    store.setLocalSubtitleOffset('', 300);
    store.setLocalSubtitleOffset('abc-1-2', Number.NaN);
    expect(listener).toHaveBeenCalledTimes(2);
    expect(store.getState().localFiles['abc-1-2']!.updatedAt).toBe(1000);

    store.setLocalSubtitleOffset('abc-1-2', null);
    expect(getLocalSubtitleOffset(store.getState(), 'abc-1-2')).toBeNull();
    store.setLocalSubtitleOffset('abc-1-2', null);
    expect(listener).toHaveBeenCalledTimes(3);
    // An offset for a local file is not an offset for a title.
    expect(store.getState().subtitleOffsets).toEqual({});
  });

  it('keeps local offsets for the most recent files only', () => {
    let now = 0;
    const store = createUserStore({ now: () => ++now });
    for (let i = 0; i < LOCAL_FILES_LIMIT + 5; i++) store.setLocalSubtitleOffset(`file-${i}`, i + 1);
    const { localFiles } = store.getState();
    expect(Object.keys(localFiles)).toHaveLength(LOCAL_FILES_LIMIT);
    expect(localFiles['file-0']).toBeUndefined();
    expect(localFiles['file-4']).toBeUndefined();
    expect(localFiles['file-5']).toBeDefined();
    // Setting an old one again makes it the newest.
    store.setLocalSubtitleOffset('file-5', -200);
    store.setLocalSubtitleOffset('new', 1);
    expect(getLocalSubtitleOffset(store.getState(), 'file-5')).toBe(-200);
    expect(store.getState().localFiles['file-6']).toBeUndefined();
  });
});

describe('persistence', () => {
  it('writes every change and reads it back', () => {
    const storage = memoryStorage();
    const first = createUserStore({ storage, storageKey: 'k' });
    first.toggleFavourite(film('A'));
    first.setPreference('incognito', true);
    first.setSubtitleOffset({ titleId: 'A' }, 's', 500);
    first.setLocalSubtitleOffset('abc-1-2', -800);
    const second = createUserStore({ storage, storageKey: 'k' });
    expect(second.getState()).toEqual(first.getState());
  });

  it('starts from the initial state when nothing is stored, and returns to it on reset', () => {
    const initial: UserState = {
      ...EMPTY_USER_STATE,
      favourites: [{ titleId: 'seed', kind: 'live-action', addedAt: 1 }],
    };
    const storage = memoryStorage();
    const store = createUserStore({ storage, initial });
    expect(ids(store.getState())).toEqual(['seed']);
    store.toggleFavourite(film('seed'));
    expect(storage.data['jfox.user']).toBeDefined();
    const listener = vi.fn();
    store.subscribe(listener);
    store.reset();
    expect(store.getState()).toBe(initial);
    expect(storage.data['jfox.user']).toBeUndefined();
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('survives storage that throws', () => {
    const storage: StorageLike = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('full');
      },
      removeItem: () => {
        throw new Error('denied');
      },
    };
    const store = createUserStore({ storage });
    expect(() => store.toggleFavourite(film('A'))).not.toThrow();
    expect(ids(store.getState())).toEqual(['A']);
    expect(() => store.reset()).not.toThrow();
  });

  it('notifies subscribers and stops after unsubscribe', () => {
    const store = createUserStore();
    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);
    store.toggleFavourite(film('A'));
    unsubscribe();
    store.toggleFavourite(film('B'));
    expect(listener).toHaveBeenCalledTimes(1);
  });
});

describe('parseUserState', () => {
  const fallback: UserState = {
    ...EMPTY_USER_STATE,
    favourites: [{ titleId: 'fallback', kind: 'live-action', addedAt: 1 }],
  };

  it('falls back on missing, broken or foreign data', () => {
    expect(parseUserState(null, fallback)).toBe(fallback);
    expect(parseUserState('{not json', fallback)).toBe(fallback);
    expect(parseUserState('[]', fallback)).toBe(fallback);
    expect(parseUserState('{"version":2}', fallback)).toBe(fallback);
  });

  it('keeps what is valid and repairs the rest', () => {
    const state = parseUserState(
      JSON.stringify({
        version: 1,
        favourites: ['A'],
        follows: [{ kind: 'person', name: '演员甲' }, { kind: 'planet', name: 'x' }, 'junk'],
        progress: { A: { titleId: 'A', positionMs: 5, durationMs: 10 }, bad: { titleId: 3 } },
        history: ['A', 'gone'],
        subtitleOffsets: { 'A@s': 500, 'B@s': 'x' },
        localFiles: {
          'abc-1-2': { offsetMs: -800, updatedAt: 7 },
          old: { offsetMs: 40 },
          bad: { offsetMs: 'x' },
          junk: 3,
        },
        preferences: {
          coverBlur: true,
          incognito: 'yes',
          subtitleMode: { primary: 'en', secondary: 5 },
          contentKind: 'opera',
          extra: 1,
        },
      }),
      fallback,
    );
    // A favourite stored as a plain id (the first format) reads as live action.
    expect(state.favourites).toEqual([{ titleId: 'A', kind: 'live-action', addedAt: 0 }]);
    expect(state.follows).toEqual([{ kind: 'person', name: '演员甲' }]);
    expect(Object.keys(state.progress)).toEqual(['A']);
    expect(state.progress.A).toMatchObject({
      episodeId: null,
      kind: 'live-action',
      completed: false,
      streamId: null,
      updatedAt: 0,
    });
    expect(state.history).toEqual(['A']);
    expect(state.subtitleOffsets).toEqual({ 'A@s': 500 });
    expect(state.localFiles).toEqual({
      'abc-1-2': { offsetMs: -800, updatedAt: 7 },
      old: { offsetMs: 40, updatedAt: 0 },
    });
    // State stored before local playback existed has no such map.
    expect(parseUserState('{"version":1}', fallback).localFiles).toEqual({});
    expect(state.preferences).toEqual({
      ...DEFAULT_PREFERENCES,
      coverBlur: true,
      subtitleMode: { primary: 'en', secondary: null },
    });
  });
});

describe('two content kinds', () => {
  const setUp = () => {
    let now = 1000;
    const store = createUserStore({ now: () => now });
    const tick = () => (now += 1000);
    store.recordProgress({
      kind: 'animation',
      titleId: 'ani',
      episodeId: 'ep-03',
      positionMs: 500_000,
      durationMs: 1_440_000,
    });
    tick();
    store.recordProgress({ kind: 'live-action', titleId: 'film', positionMs: 100_000, durationMs: 600_000 });
    tick();
    store.toggleFavourite({ id: 'ani', kind: 'animation' });
    tick();
    store.toggleFavourite({ id: 'film', kind: 'live-action' });
    store.setFollowing({ kind: 'person', name: '声优甲', contentKind: 'animation' }, true);
    store.setFollowing({ kind: 'person', name: '演员甲', contentKind: 'live-action' }, true);
    store.setFollowing({ kind: 'series', name: '不分类型的系列' }, true);
    return store;
  };

  it('continues each kind with its own most recent title', () => {
    const state = setUp().getState();
    // A film played more recently does not hide the episode in progress.
    expect(selectContinueWatching(state)?.titleId).toBe('film');
    expect(selectContinueWatching(state, 'live-action')?.titleId).toBe('film');
    expect(selectContinueWatching(state, 'animation')).toMatchObject({
      titleId: 'ani',
      episodeId: 'ep-03',
      kind: 'animation',
    });
    expect(selectHistory(state, 'animation').map((p) => p.titleId)).toEqual(['ani']);
    expect(selectHistory(state).map((p) => p.titleId)).toEqual(['film', 'ani']);
  });

  it('lists favourites and follows per kind', () => {
    const state = setUp().getState();
    expect(selectFavourites(state).map((f) => f.titleId)).toEqual(['film', 'ani']);
    expect(selectFavourites(state, 'animation')).toEqual([{ titleId: 'ani', kind: 'animation', addedAt: 3000 }]);
    // A follow that is not tied to a kind shows under both.
    expect(selectFollows(state, 'animation').map((f) => f.name)).toEqual(['不分类型的系列', '声优甲']);
    expect(selectFollows(state, 'live-action').map((f) => f.name)).toEqual(['不分类型的系列', '演员甲']);
    expect(selectFollows(state)).toHaveLength(3);
    // The scope is not part of who is followed.
    expect(isFollowing(state, person('声优甲'))).toBe(true);
    expect(selectSignals(state).favourites).toEqual(['film', 'ani']);
  });

  it('keeps the kind of follows, favourites and progress through storage', () => {
    const storage = memoryStorage();
    const first = createUserStore({ storage });
    first.setFollowing({ kind: 'person', name: '声优甲', contentKind: 'animation' }, true);
    first.toggleFavourite({ id: 'ani', kind: 'animation' });
    first.recordProgress({
      kind: 'animation',
      titleId: 'ani',
      episodeId: 'ep-01',
      positionMs: 60_000,
      durationMs: 1_440_000,
    });
    first.setPreference('contentKind', 'animation');
    const second = createUserStore({ storage });
    expect(second.getState()).toEqual(first.getState());
    expect(second.getState().follows[0]).toEqual({ kind: 'person', name: '声优甲', contentKind: 'animation' });
  });
});

describe('changes made elsewhere', () => {
  it('re-reads storage when told and notifies only if something changed', () => {
    const storage = memoryStorage();
    let reload = () => {};
    const store = createUserStore({ storage, storageKey: 'k', watch: (run) => ((reload = run), () => {}) });
    const listener = vi.fn();
    store.subscribe(listener);
    reload();
    expect(listener).not.toHaveBeenCalled();

    // Another window, same storage.
    createUserStore({ storage, storageKey: 'k' }).toggleFavourite(film('A'));
    reload();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(isFavourite(store.getState(), 'A')).toBe(true);
    reload();
    expect(listener).toHaveBeenCalledTimes(1);
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../data/api';
import { setNames } from '../data/names';
import type { ApiTopic, SharedUserState } from '../data/types';
import { createUserStore, EMPTY_USER_STATE, selectFollows, type StorageLike, type UserState } from './userStore';
import { mergeUserState, sameContent, syncUserStore } from './userSync';

/** The backend's side of the document (user-state.ts there): one revision after another. */
function backend(initial: { revision: number; state: Record<string, unknown> | null } = { revision: 0, state: null }) {
  let kept = initial;
  const listeners = new Map<object, () => void>();
  const server = {
    locked: false,
    down: false,
    reads: 0,
    saves: 0,
    get kept() {
      return kept;
    },
    set kept(next) {
      kept = next;
    },
    client() {
      const gate = () => {
        if (server.down) throw new ApiError('unavailable', 'NETWORK -');
        if (server.locked) throw new ApiError('unavailable', 'LOCKED r1');
      };
      return {
        async getUserState(since?: number): Promise<SharedUserState> {
          server.reads++;
          gate();
          return since === kept.revision ? { revision: since } : structuredClone(kept);
        },
        async saveUserState(base: number, state: Readonly<Record<string, unknown>>) {
          server.saves++;
          gate();
          if (base !== kept.revision) return { ...structuredClone(kept), saved: false };
          kept = { revision: Math.max(base + 1, ++clock), state: structuredClone(state) as Record<string, unknown> };
          queueMicrotask(() => listeners.forEach((listener) => listener()));
          return { revision: kept.revision, saved: true };
        },
        watch(_topic: ApiTopic, listener: () => void) {
          const key = {};
          listeners.set(key, listener);
          return () => void listeners.delete(key);
        },
      };
    },
    tell: () => listeners.forEach((listener) => listener()),
  };
  return server;
}

function memory(initial: Record<string, string> = {}): StorageLike & { data: Map<string, string> } {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key),
  };
}

let clock = 1000;
/** The computer or a phone, with a storage of its own that outlives a restart. */
function device(server: ReturnType<typeof backend>, computer: boolean, storage = memory()) {
  const store = createUserStore({ storage, storageKey: 'p', now: () => ++clock });
  const sync = syncUserStore({ store, api: server.client(), storage, baseKey: 'p.base', computer });
  return { store, sync, storage, restart: () => (sync.stop(), device(server, computer, storage)) };
}

const title = (id: string) => ({ id, kind: 'live-action' as const });
const watch = (id: string, positionMs: number) => ({
  titleId: id,
  kind: 'live-action' as const,
  positionMs,
  durationMs: 6_000_000,
});
const ids = (state: UserState) => state.favourites.map((f) => f.titleId);
/** Long enough for a change to be sent, announced and taken in. */
const settle = () => vi.advanceTimersByTimeAsync(5000);

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe('one state for the computer and its phones', () => {
  it('sends what the computer already had, and a new phone starts from it', async () => {
    const server = backend();
    const old = createUserStore({ storage: memory(), storageKey: 'p' });
    old.toggleFavourite(title('JFX-204'));
    old.recordProgress(watch('JFX-101', 900_000));
    old.setPreference('locale', 'zh-CN');
    old.setPreference('volume', 0.2);
    old.setPreference('incognito', true);
    const computer = device(server, true, memory({ p: JSON.stringify(old.getState()) }));
    await computer.sync.ready;
    expect(computer.store.getState()).toEqual(old.getState());

    const phone = device(server, false);
    await phone.sync.ready;
    expect(ids(phone.store.getState())).toEqual(['JFX-204']);
    expect(phone.store.getState().history).toEqual(['JFX-101']);
    expect(phone.store.getState().preferences).toEqual({ ...EMPTY_USER_STATE.preferences, locale: 'zh-CN' });
  });

  it('carries a change over in both directions, and leaves preferences where they are', async () => {
    const server = backend();
    const [computer, phone] = [device(server, true), device(server, false)];
    await settle();
    computer.store.toggleFavourite(title('JFX-1'));
    await settle();
    phone.store.toggleFavourite(title('JFX-2'));
    phone.store.setPreference('subtitleSize', 'large');
    computer.store.setPreference('playbackRate', 1.5);
    await settle();
    expect(ids(computer.store.getState())).toEqual(['JFX-2', 'JFX-1']);
    expect(ids(phone.store.getState())).toEqual(['JFX-2', 'JFX-1']);
    expect(computer.store.getState().preferences.subtitleSize).toBe('standard');
    expect(phone.store.getState().preferences.playbackRate).toBe(1);

    phone.store.toggleFavourite(title('JFX-1'));
    phone.store.clearHistory();
    await settle();
    expect(ids(computer.store.getState())).toEqual(['JFX-2']);
  });

  it('is quiet when nothing changes', async () => {
    const server = backend();
    const [computer, phone] = [device(server, true), device(server, false)];
    await settle();
    computer.store.toggleFavourite(title('JFX-1'));
    await settle();
    const { reads, saves } = server;
    phone.store.setPreference('volume', 0.5);
    await vi.advanceTimersByTimeAsync(600_000);
    expect([server.reads, server.saves]).toEqual([reads, saves]);
  });

  it('keeps both changes when both were made at once, or while one was away', async () => {
    const server = backend();
    let [computer, phone] = [device(server, true), device(server, false)];
    computer.store.toggleFavourite(title('JFX-1'));
    computer.store.recordProgress(watch('JFX-1', 60_000));
    await settle();

    server.down = true;
    computer.store.toggleFavourite(title('JFX-1'));
    computer.store.recordProgress(watch('JFX-1', 120_000));
    phone.store.toggleFavourite(title('JFX-3'));
    phone.store.recordProgress(watch('JFX-1', 300_000));
    phone.store.recordProgress(watch('JFX-3', 90_000));
    // Both are closed before anything could be sent.
    phone = phone.restart();
    computer = computer.restart();
    await settle();
    server.down = false;
    await vi.advanceTimersByTimeAsync(60_000);
    for (const { store } of [computer, phone]) {
      expect(ids(store.getState())).toEqual(['JFX-3']);
      expect(store.getState().history).toEqual(['JFX-3', 'JFX-1']);
      expect(store.getState().progress['JFX-1']!.positionMs).toBe(300_000);
    }
  });

  it('waits while the app is locked, and goes on when it is told', async () => {
    const server = backend();
    server.locked = true;
    const computer = device(server, true);
    computer.store.toggleFavourite(title('JFX-1'));
    await settle();
    expect(server.kept.revision).toBe(0);
    const { reads } = server;
    await vi.advanceTimersByTimeAsync(600_000);
    expect(server.reads).toBe(reads);
    server.locked = false;
    server.tell();
    await settle();
    expect(ids(server.kept.state as unknown as UserState)).toEqual(['JFX-1']);
  });

  it('never takes a lost copy, on either side, for an emptied one', async () => {
    const server = backend();
    const computer = device(server, true);
    computer.store.toggleFavourite(title('JFX-1'));
    computer.store.setPreference('locale', 'es');
    computer.store.setPreference('incognito', true);
    await settle();
    computer.sync.stop();

    // The window's storage lost the profile but not what was agreed on.
    computer.storage.data.delete('p');
    const again = device(server, true, computer.storage);
    await settle();
    expect(ids(again.store.getState())).toEqual(['JFX-1']);
    expect(again.store.getState().preferences).toMatchObject({ locale: 'es', incognito: true });

    // An unreadable one.
    again.sync.stop();
    again.storage.data.set('p', '{');
    const third = device(server, true, again.storage);
    await settle();
    expect(ids(third.store.getState())).toEqual(['JFX-1']);

    // The backend's file is a new one, then an older one.
    for (const kept of [
      { revision: 0, state: null },
      { revision: 1, state: { version: 1, favourites: [{ titleId: 'JFX-9', kind: 'live-action', addedAt: 1 }] } },
    ]) {
      server.kept = kept;
      server.tell();
      await settle();
      expect(ids(third.store.getState())).toContain('JFX-1');
      expect(ids(server.kept.state as unknown as UserState)).toContain('JFX-1');
    }
    expect(ids(third.store.getState())).toEqual(['JFX-1', 'JFX-9']);
  });

  it('works without storage, and stops when told', async () => {
    const server = backend();
    const store = createUserStore();
    const sync = syncUserStore({ store, api: server.client(), storage: null, baseKey: 'b', computer: false });
    await sync.ready;
    sync.stop();
    const { saves } = server;
    store.toggleFavourite(title('JFX-1'));
    await settle();
    expect(server.saves).toBe(saves);
  });
});

describe('mergeUserState', () => {
  const state = (change: (store: ReturnType<typeof createUserStore>) => void, from = EMPTY_USER_STATE) => {
    const store = createUserStore({ initial: from, now: () => ++clock });
    change(store);
    return store.getState();
  };

  it('takes the only side that changed as it is, the order included', () => {
    const base = state((s) => ['A', 'B', 'C'].forEach((id) => s.toggleFavourite(title(id))));
    const mine = state((s) => {
      const [entry] = s.getState().favourites.slice(1);
      s.toggleFavourite(title('B'));
      s.restoreFavourite(entry!, 0);
    }, base);
    expect(ids(mergeUserState(base, mine, base))).toEqual(['B', 'C', 'A']);
    expect(ids(mergeUserState(base, base, mine))).toEqual(['B', 'C', 'A']);
  });

  it('keeps an offset of 0, and lets a new viewing beat an old removal', () => {
    const ref = { titleId: 'A' };
    const base = state((s) => (s.setSubtitleOffset(ref, 's', 200), s.recordProgress(watch('A', 60_000))));
    const mine = state((s) => (s.setSubtitleOffset(ref, 's', 0), s.removeFromHistory(ref)), base);
    const theirs = state((s) => (s.setSubtitleOffset(ref, 's', 500), s.recordProgress(watch('A', 90_000))), base);
    const merged = mergeUserState(base, mine, theirs);
    expect(merged.subtitleOffsets['A@s']).toBe(0);
    expect(merged.history).toEqual(['A']);
    expect(merged.progress.A!.positionMs).toBe(90_000);
  });

  it('merges follows, hidden titles and searches without doubles', () => {
    const base = state((s) => (s.setFollowing({ kind: 'person', name: '演员甲' }, true), s.rememberSearch('one')));
    const mine = state((s) => {
      s.setFollowing({ kind: 'person', name: '演员乙' }, true);
      s.setHidden('H1', true);
      s.rememberSearch('Two');
    }, base);
    const theirs = state((s) => {
      s.setFollowing({ kind: 'person', name: '演员甲' }, false);
      s.setHidden('H2', true);
      s.rememberSearch('two');
    }, base);
    const merged = mergeUserState(base, mine, theirs);
    expect(merged.follows.map((f) => f.name)).toEqual(['演员乙']);
    expect(merged.hidden).toEqual(['H1', 'H2']);
    expect(merged.searches).toEqual(['two', 'one']);
  });

  it('keeps every name somebody was followed under, though the lists show one', () => {
    const follow = (name: string) => state((s) => s.setFollowing({ kind: 'person', name }, true));
    setNames([{ kind: 'person', names: ['山田花子', 'Hanako Yamada'] }]);
    try {
      const merged = mergeUserState(EMPTY_USER_STATE, follow('山田花子'), follow('Hanako Yamada'));
      expect(merged.follows.map((f) => f.name)).toEqual(['山田花子', 'Hanako Yamada']);
      expect(selectFollows(merged)).toHaveLength(1);
    } finally {
      setNames([]);
    }
  });

  it('compares by content', () => {
    expect(sameContent({ a: 1, b: [1, { c: 2 }] }, { b: [1, { c: 2 }], a: 1 })).toBe(true);
    expect(sameContent({ a: undefined }, { b: undefined })).toBe(false);
    expect(sameContent([1], { 0: 1 })).toBe(false);
  });
});

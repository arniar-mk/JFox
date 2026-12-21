import { describe, expect, it } from 'vitest';
import { createUserStore, getProgress, getSubtitleOffset, rekeyState, type StorageLike } from './userStore';

function memoryStorage(): StorageLike & { writes: number } {
  const data = new Map<string, string>();
  const storage = {
    writes: 0,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      storage.writes++;
      data.set(key, value);
    },
    removeItem: (key: string) => void data.delete(key),
  };
  return storage;
}

/** A store whose clock is set by the test. */
function storeAt(start: number) {
  let now = start;
  const storage = memoryStorage();
  const store = createUserStore({ storage, now: () => now });
  return { store, storage, at: (ms: number) => (now = ms) };
}

const film = (id: string) => ({ id, kind: 'live-action' }) as const;
const watch = (titleId: string, positionMs: number, episodeId: string | null = null, streamId = 's1') => ({
  kind: 'live-action' as const,
  titleId,
  episodeId,
  positionMs,
  durationMs: 7_200_000,
  streamId,
});

describe('rekeyTitle', () => {
  it('moves everything kept under the id asked to the id answered', () => {
    const { store, at } = storeAt(1000);
    store.toggleFavourite(film('mock101'));
    store.setHidden('mock101', true);
    store.recordProgress(watch('mock101', 600_000));
    at(2000);
    store.recordProgress(watch('OTHER-1', 60_000));
    store.setSubtitleOffset({ titleId: 'mock101' }, 's1', 1500);

    store.rekeyTitle('mock101', 'MOCK-101');
    const state = store.getState();
    expect(state.favourites.map((f) => f.titleId)).toEqual(['MOCK-101']);
    expect(state.hidden).toEqual(['MOCK-101']);
    expect(getProgress(state, { titleId: 'MOCK-101' })).toMatchObject({ titleId: 'MOCK-101', positionMs: 600_000 });
    expect(getProgress(state, { titleId: 'mock101' })).toBeNull();
    expect(state.history).toEqual(['OTHER-1', 'MOCK-101']);
    expect(getSubtitleOffset(state, { titleId: 'MOCK-101' }, 's1')).toBe(1500);
    expect(Object.keys(state.subtitleOffsets)).toEqual(['MOCK-101@s1']);
  });

  it('moves episodes and their offsets with the title, and leaves other titles alone', () => {
    const { store } = storeAt(1000);
    store.recordProgress(watch('~src~d29yay0x', 60_000, 'ep-2', 'a'));
    store.setSubtitleOffset({ titleId: '~src~d29yay0x', episodeId: 'ep-2' }, 'a', -500);
    store.recordProgress(watch('~src~d29yay0x2', 120_000));

    store.rekeyTitle('~src~d29yay0x', 'MOCK-102');
    const state = store.getState();
    expect(Object.keys(state.progress).sort()).toEqual(['MOCK-102#ep-2', '~src~d29yay0x2']);
    expect(state.progress['MOCK-102#ep-2']).toMatchObject({ titleId: 'MOCK-102', episodeId: 'ep-2' });
    expect(state.subtitleOffsets).toEqual({ 'MOCK-102#ep-2@a': -500 });
    expect(state.history).toEqual(['~src~d29yay0x2', 'MOCK-102#ep-2']);
  });

  it('keeps the newer entry where the answered id has one already', () => {
    const { store, at } = storeAt(1000);
    // Older under the canonical id, newer under the superseded one.
    store.toggleFavourite(film('MOCK-103'));
    store.recordProgress(watch('MOCK-103', 100_000));
    store.setSubtitleOffset({ titleId: 'MOCK-103' }, 's1', 100);
    at(5000);
    store.toggleFavourite(film('~src~b2xk'));
    store.recordProgress(watch('~src~b2xk', 900_000));
    store.setSubtitleOffset({ titleId: '~src~b2xk' }, 's1', 900);

    store.rekeyTitle('~src~b2xk', 'MOCK-103');
    const state = store.getState();
    expect(state.favourites).toEqual([{ titleId: 'MOCK-103', kind: 'live-action', addedAt: 5000 }]);
    expect(getProgress(state, { titleId: 'MOCK-103' })?.positionMs).toBe(900_000);
    expect(state.history).toEqual(['MOCK-103']);
    expect(getSubtitleOffset(state, { titleId: 'MOCK-103' }, 's1')).toBe(900);

    // The other way round: the canonical entries are the newer ones and stay.
    const { store: other, at: later } = storeAt(1000);
    other.toggleFavourite(film('~src~b2xk'));
    other.recordProgress(watch('~src~b2xk', 900_000));
    other.setSubtitleOffset({ titleId: '~src~b2xk' }, 's1', 900);
    later(5000);
    other.toggleFavourite(film('MOCK-103'));
    other.recordProgress(watch('MOCK-103', 100_000));
    other.setSubtitleOffset({ titleId: 'MOCK-103' }, 's1', 100);
    other.rekeyTitle('~src~b2xk', 'MOCK-103');
    const kept = other.getState();
    expect(kept.favourites).toEqual([{ titleId: 'MOCK-103', kind: 'live-action', addedAt: 5000 }]);
    expect(getProgress(kept, { titleId: 'MOCK-103' })?.positionMs).toBe(100_000);
    expect(getSubtitleOffset(kept, { titleId: 'MOCK-103' }, 's1')).toBe(100);
  });

  it('keeps the answered id’s offset when neither side has played the unit', () => {
    const { store } = storeAt(1000);
    store.setSubtitleOffset({ titleId: 'mock104' }, 's1', 300);
    store.setSubtitleOffset({ titleId: 'MOCK-104' }, 's1', 700);
    store.setHidden('MOCK-104', true);
    store.setHidden('mock104', true);
    store.rekeyTitle('mock104', 'MOCK-104');
    expect(store.getState().subtitleOffsets).toEqual({ 'MOCK-104@s1': 700 });
    expect(store.getState().hidden).toEqual(['MOCK-104']);
  });

  it('happens once: nothing is written when nothing is kept under the id asked', () => {
    const { store, storage } = storeAt(1000);
    store.toggleFavourite(film('MOCK-105'));
    const writes = storage.writes;
    const before = store.getState();
    store.rekeyTitle('mock105', 'MOCK-105');
    store.rekeyTitle('MOCK-105', 'MOCK-105');
    expect(store.getState()).toBe(before);
    expect(storage.writes).toBe(writes);
    expect(rekeyState(before, 'mock105', 'MOCK-105')).toBe(before);
  });

  it('does not take a title whose id only starts the same', () => {
    const { store } = storeAt(1000);
    store.toggleFavourite(film('MOCK-1010'));
    store.recordProgress(watch('MOCK-1010', 60_000));
    store.rekeyTitle('MOCK-101', 'X-1');
    expect(store.getState().favourites.map((f) => f.titleId)).toEqual(['MOCK-1010']);
    expect(Object.keys(store.getState().progress)).toEqual(['MOCK-1010']);
  });
});

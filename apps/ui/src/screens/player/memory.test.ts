import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SimulatedClock } from '../../state/mediaClock';
import { createUserStore, DEFAULT_PREFERENCES, EMPTY_USER_STATE, parseUserState } from '../../state/userStore';
import { keepAudio } from './memory';

describe('keepAudio', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  const setUp = () => {
    const store = createUserStore();
    const clock = new SimulatedClock({ durationMs: 60_000 });
    const changes = vi.fn();
    store.subscribe(changes);
    return { store, clock, changes, stop: keepAudio(clock, store) };
  };
  const kept = (store: ReturnType<typeof createUserStore>) => {
    const { volume, muted } = store.getState().preferences;
    return { volume, muted };
  };

  it('keeps the volume a drag settles on, once', () => {
    const { store, clock, changes } = setUp();
    for (const volume of [0.9, 0.7, 0.5, 0.35]) clock.setVolume(volume);
    expect(changes).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1000);
    expect(kept(store)).toEqual({ volume: 0.35, muted: false });
    expect(changes).toHaveBeenCalledTimes(1);
  });

  it('writes what is still unwritten when the player closes, and nothing after', () => {
    const { store, clock, stop } = setUp();
    clock.setMuted(true);
    stop();
    expect(kept(store)).toEqual({ volume: 1, muted: true });
    clock.setVolume(0.2);
    vi.advanceTimersByTime(1000);
    expect(kept(store).volume).toBe(1);
  });

  it('is read back defensively', () => {
    const stored = (preferences: object) =>
      parseUserState(
        JSON.stringify({ ...EMPTY_USER_STATE, preferences: { ...DEFAULT_PREFERENCES, ...preferences } }),
        EMPTY_USER_STATE,
      ).preferences;
    expect(stored({ volume: 0.4, muted: true })).toMatchObject({ volume: 0.4, muted: true });
    expect(stored({ volume: 7, muted: 'yes' })).toMatchObject({ volume: 1, muted: false });
    expect(stored({ volume: 0 }).volume).toBe(0);
  });
});

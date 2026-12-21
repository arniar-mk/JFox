import { describe, expect, it, vi } from 'vitest';
import { SimulatedClock, type ClockTimers } from './mediaClock';

/** Hand-cranked timers: time moves only when the test says so. */
function fakeTimers() {
  let now = 0;
  let next = 1;
  const intervals = new Map<number, { handler: () => void; every: number; due: number }>();
  const timers: ClockTimers = {
    now: () => now,
    setInterval: (handler, ms) => {
      intervals.set(next, { handler, every: ms, due: now + ms });
      return next++;
    },
    clearInterval: (handle) => {
      intervals.delete(handle as number);
    },
  };
  const advance = (ms: number) => {
    const end = now + ms;
    for (;;) {
      const due = [...intervals.values()].filter((i) => i.due <= end).sort((a, b) => a.due - b.due)[0];
      if (!due) break;
      now = due.due;
      due.due += due.every;
      due.handler();
    }
    now = end;
  };
  return { timers, advance, active: () => intervals.size };
}

describe('SimulatedClock', () => {
  it('starts paused at the start position', () => {
    const { timers } = fakeTimers();
    const clock = new SimulatedClock({ durationMs: 60_000, startMs: 5000, timers });
    expect(clock.getSnapshot()).toEqual({
      currentTime: 5000,
      duration: 60_000,
      playing: false,
      paused: true,
      status: 'idle',
      rate: 1,
      volume: 1,
      muted: false,
      error: null,
    });
    expect(clock.playing).toBe(false);
  });

  it('advances in real time while playing and stops on pause', () => {
    const { timers, advance, active } = fakeTimers();
    const clock = new SimulatedClock({ durationMs: 60_000, timers });
    clock.play();
    advance(1500);
    expect(clock.currentTime).toBe(1500);
    expect(clock.playing).toBe(true);
    clock.pause();
    advance(5000);
    expect(clock.currentTime).toBe(1500);
    expect(active()).toBe(0);
  });

  it('runs at the configured demo speed and can change it without jumping', () => {
    const { timers, advance } = fakeTimers();
    const clock = new SimulatedClock({ durationMs: 7_080_000, speed: 20, timers });
    clock.play();
    advance(1000);
    expect(clock.currentTime).toBe(20_000);
    clock.setSpeed(1);
    expect(clock.currentTime).toBe(20_000);
    advance(1000);
    expect(clock.currentTime).toBe(21_000);
    expect(clock.speed).toBe(1);
  });

  it('notifies on play, on every tick, on pause and on seek', () => {
    const { timers, advance } = fakeTimers();
    const clock = new SimulatedClock({ durationMs: 60_000, tickMs: 100, timers });
    const listener = vi.fn();
    clock.subscribe(listener);
    clock.play();
    advance(350);
    expect(listener).toHaveBeenCalledTimes(1 + 3);
    clock.pause();
    clock.seek(10_000);
    expect(listener).toHaveBeenCalledTimes(6);
    expect(clock.getSnapshot()).toEqual({
      currentTime: 10_000,
      duration: 60_000,
      playing: false,
      paused: true,
      status: 'paused',
      rate: 1,
      volume: 1,
      muted: false,
      error: null,
    });
  });

  it('keeps one snapshot object between changes', () => {
    const { timers } = fakeTimers();
    const clock = new SimulatedClock({ durationMs: 60_000, timers });
    const first = clock.getSnapshot();
    expect(clock.getSnapshot()).toBe(first);
    clock.seek(100);
    expect(clock.getSnapshot()).not.toBe(first);
  });

  it('clamps seeks and keeps playing through them', () => {
    const { timers, advance } = fakeTimers();
    const clock = new SimulatedClock({ durationMs: 60_000, timers });
    clock.seek(-500);
    expect(clock.currentTime).toBe(0);
    clock.seek(1e9);
    expect(clock.currentTime).toBe(60_000);
    clock.seek(Number.NaN);
    expect(clock.currentTime).toBe(0);
    clock.play();
    clock.seek(30_000);
    advance(1000);
    expect(clock.currentTime).toBe(31_000);
    expect(clock.playing).toBe(true);
  });

  it('stops at the end and restarts from the beginning', () => {
    const { timers, advance, active } = fakeTimers();
    const clock = new SimulatedClock({ durationMs: 2000, startMs: 1500, timers });
    clock.play();
    advance(5000);
    expect(clock.currentTime).toBe(2000);
    expect(clock.playing).toBe(false);
    expect(active()).toBe(0);
    clock.play();
    advance(300);
    expect(clock.currentTime).toBe(300);
  });

  it('ignores repeated play and pause, and unsubscribes cleanly', () => {
    const { timers, advance, active } = fakeTimers();
    const clock = new SimulatedClock({ durationMs: 60_000, timers });
    const listener = vi.fn();
    const unsubscribe = clock.subscribe(listener);
    clock.pause();
    clock.play();
    clock.play();
    expect(active()).toBe(1);
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
    advance(1000);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('does not play media without a duration, and dispose stops everything', () => {
    const { timers, advance, active } = fakeTimers();
    const empty = new SimulatedClock({ durationMs: 0, timers });
    empty.play();
    expect(empty.playing).toBe(false);
    const clock = new SimulatedClock({ durationMs: 60_000, timers });
    const listener = vi.fn();
    clock.subscribe(listener);
    clock.play();
    clock.dispose();
    advance(1000);
    expect(active()).toBe(0);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('reports idle, playing, paused and ended', () => {
    const { timers, advance } = fakeTimers();
    const clock = new SimulatedClock({ durationMs: 2000, timers });
    expect(clock.status).toBe('idle');
    clock.play();
    expect(clock.getSnapshot()).toMatchObject({ status: 'playing', playing: true });
    clock.pause();
    expect(clock.getSnapshot().status).toBe('paused');
    clock.play();
    advance(5000);
    // The end is a state of its own: a player moves on to the next episode here.
    expect(clock.getSnapshot()).toMatchObject({ status: 'ended', playing: false, currentTime: 2000 });
    clock.seek(500);
    expect(clock.status).toBe('paused');
    clock.seek(2000);
    clock.play();
    expect(clock.getSnapshot()).toMatchObject({ status: 'playing', currentTime: 0 });
  });

  it('plays at the chosen rate, on top of the demo speed, without jumping', () => {
    const { timers, advance } = fakeTimers();
    const clock = new SimulatedClock({ durationMs: 7_080_000, speed: 20, timers });
    const listener = vi.fn();
    clock.subscribe(listener);
    clock.play();
    advance(1000);
    expect(clock.currentTime).toBe(20_000);
    clock.setRate(1.5);
    expect(clock.currentTime).toBe(20_000);
    expect(clock.getSnapshot().rate).toBe(1.5);
    advance(1000);
    expect(clock.currentTime).toBe(50_000);
    clock.setRate(0.5);
    advance(1000);
    expect(clock.currentTime).toBe(60_000);
  });

  it('clamps the rate and ignores a rate that changes nothing', () => {
    const { timers } = fakeTimers();
    const clock = new SimulatedClock({ durationMs: 60_000, rate: 9, timers });
    expect(clock.rate).toBe(4);
    const listener = vi.fn();
    clock.subscribe(listener);
    clock.setRate(4);
    clock.setRate(100);
    expect(listener).not.toHaveBeenCalled();
    clock.setRate(0);
    expect(clock.rate).toBe(0.25);
    clock.setRate(Number.NaN);
    expect(clock.rate).toBe(1);
  });

  it('keeps a volume and a mute for the controls, clamped, and says when they change', () => {
    const { timers } = fakeTimers();
    const clock = new SimulatedClock({ durationMs: 60_000, timers });
    const listener = vi.fn();
    clock.subscribe(listener);
    clock.setVolume(0.4);
    clock.setMuted(true);
    expect(clock.getSnapshot()).toMatchObject({ volume: 0.4, muted: true, error: null });
    expect(listener).toHaveBeenCalledTimes(2);
    clock.setVolume(0.4);
    clock.setMuted(true);
    expect(listener).toHaveBeenCalledTimes(2);
    clock.setVolume(3);
    expect(clock.volume).toBe(1);
    clock.setVolume(-1);
    expect(clock.volume).toBe(0);
  });

  it('is not paused exactly while it plays', () => {
    const { timers, advance } = fakeTimers();
    const clock = new SimulatedClock({ durationMs: 1000, timers });
    expect(clock.paused).toBe(true);
    clock.play();
    expect(clock.getSnapshot()).toMatchObject({ playing: true, paused: false });
    advance(2000);
    expect(clock.getSnapshot()).toMatchObject({ status: 'ended', playing: false, paused: true });
  });
});

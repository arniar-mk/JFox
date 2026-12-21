import { describe, expect, it } from 'vitest';
import type { ClockTimers } from './mediaClock';
import { VideoElementClock, type VideoLike } from './videoClock';

// A real element must fit the clock without a cast.
const fits: HTMLVideoElement extends VideoLike ? true : false = true;
void fits;

/** Timers driven by hand. */
function fakeTimers() {
  const handlers = new Map<number, () => void>();
  let next = 1;
  const timers: ClockTimers = {
    now: () => 0,
    setInterval: (handler) => {
      handlers.set(next, handler);
      return next++;
    },
    clearInterval: (handle) => void handlers.delete(handle as number),
  };
  return { timers, tick: () => [...handlers.values()].forEach((handler) => handler()), running: () => handlers.size };
}

/** The observable behaviour of a media element, moved by hand. */
class FakeVideo implements VideoLike {
  currentTime = 0;
  duration = Number.NaN;
  paused = true;
  ended = false;
  seeking = false;
  readyState = 0;
  networkState = 2;
  playbackRate = 1;
  defaultPlaybackRate = 1;
  volume = 1;
  muted = false;
  error: { code: number; message?: string } | null = null;
  playResult: 'ok' | 'refused' = 'ok';
  private readonly listeners = new Map<string, Set<() => void>>();

  addEventListener(type: string, listener: () => void): void {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)!.add(listener);
  }
  removeEventListener(type: string, listener: () => void): void {
    this.listeners.get(type)?.delete(listener);
  }
  get listenerCount(): number {
    return [...this.listeners.values()].reduce((n, set) => n + set.size, 0);
  }
  fire(type: string): void {
    this.listeners.get(type)?.forEach((listener) => listener());
  }

  play(): Promise<void> {
    if (this.playResult === 'refused') return Promise.reject(new Error('NotAllowedError'));
    if (this.ended) {
      this.ended = false;
      this.currentTime = 0;
    }
    this.paused = false;
    this.fire('play');
    if (this.readyState >= 3) this.fire('playing');
    return Promise.resolve();
  }
  pause(): void {
    if (this.paused) return;
    this.paused = true;
    this.fire('pause');
  }

  /** The metadata arrives: the length is known and the element can seek. */
  load(seconds: number): void {
    this.duration = seconds;
    this.readyState = 1;
    this.fire('loadedmetadata');
    this.fire('durationchange');
  }
  /** Enough data to play. */
  fill(): void {
    this.readyState = 4;
    this.fire('canplay');
    if (!this.paused) this.fire('playing');
  }
  advance(seconds: number): void {
    this.currentTime += seconds;
  }
  finish(): void {
    this.currentTime = this.duration;
    this.ended = true;
    this.paused = true;
    this.fire('pause');
    this.fire('ended');
  }
  fail(code: number): void {
    this.error = { code, message: 'DEMUXER_ERROR_COULD_NOT_OPEN' };
    this.fire('error');
  }
}

function setup(options: ConstructorParameters<typeof VideoElementClock>[1] = {}) {
  const video = new FakeVideo();
  const { timers, tick, running } = fakeTimers();
  const clock = new VideoElementClock(video, { timers, ...options });
  let changes = 0;
  clock.subscribe(() => changes++);
  return { video, clock, tick, running, changes: () => changes };
}

describe('VideoElementClock', () => {
  it('goes from loading to idle to playing to paused', () => {
    const { video, clock, running } = setup();
    expect(clock.status).toBe('loading');
    expect(clock.duration).toBe(0);
    expect(clock.paused).toBe(true);

    video.load(7080);
    expect(clock.status).toBe('idle');
    expect(clock.duration).toBe(7_080_000);

    video.fill();
    clock.play();
    expect(clock.status).toBe('playing');
    expect(clock.getSnapshot()).toMatchObject({ playing: true, paused: false, status: 'playing' });
    expect(running()).toBe(1);

    clock.pause();
    expect(clock.status).toBe('paused');
    expect(clock.getSnapshot()).toMatchObject({ playing: false, paused: true });
    expect(running()).toBe(0);
  });

  it('is idle, not loading, while the element has no source', () => {
    const video = new FakeVideo();
    video.networkState = 0;
    const clock = new VideoElementClock(video, { timers: fakeTimers().timers });
    expect(clock.status).toBe('idle');
  });

  it('reports the position in ms on every tick while playing', () => {
    const { video, clock, tick, changes } = setup();
    video.load(100);
    video.fill();
    clock.play();
    const before = changes();
    video.advance(0.05);
    tick();
    expect(clock.getSnapshot().currentTime).toBeCloseTo(50);
    expect(changes()).toBe(before + 1);
    // Nothing moved: nothing is announced, and the snapshot is the same object.
    const snapshot = clock.getSnapshot();
    tick();
    expect(changes()).toBe(before + 1);
    expect(clock.getSnapshot()).toBe(snapshot);
  });

  it('applies the start position once the media can seek, clamped to its length', () => {
    const { video, clock } = setup({ startMs: 2_568_400 });
    expect(clock.currentTime).toBe(2_568_400);
    expect(video.currentTime).toBe(0);
    video.load(7080);
    expect(video.currentTime).toBeCloseTo(2568.4);
    expect(clock.currentTime).toBeCloseTo(2_568_400);

    const short = setup({ startMs: 90_000 });
    short.video.load(60);
    expect(short.video.currentTime).toBe(60);
  });

  it('seeks in ms, clamps, and remembers a seek made before the metadata', () => {
    const { video, clock, changes } = setup();
    clock.seek(30_000);
    expect(clock.currentTime).toBe(30_000);
    video.load(120);
    expect(video.currentTime).toBe(30);

    clock.seek(500_000);
    expect(video.currentTime).toBe(120);
    clock.seek(-5);
    expect(video.currentTime).toBe(0);
    const count = changes();
    clock.seek(Number.NaN);
    expect(changes()).toBe(count);
  });

  it('is buffering while it wants to play and waits for data or a seek', () => {
    const { video, clock } = setup();
    video.load(100);
    clock.play();
    // Playback was asked for, but there is no data yet.
    expect(clock.status).toBe('buffering');
    expect(clock.paused).toBe(false);
    expect(clock.playing).toBe(false);
    video.fill();
    expect(clock.status).toBe('playing');

    video.fire('waiting');
    expect(clock.status).toBe('buffering');
    video.fire('playing');
    expect(clock.status).toBe('playing');

    video.seeking = true;
    video.fire('seeking');
    expect(clock.status).toBe('buffering');
    video.seeking = false;
    video.fire('seeked');
    expect(clock.status).toBe('playing');
  });

  it('ends, and plays again from the start', () => {
    const { video, clock, running } = setup();
    video.load(10);
    video.fill();
    clock.play();
    video.finish();
    expect(clock.status).toBe('ended');
    expect(clock.paused).toBe(true);
    expect(clock.currentTime).toBe(10_000);
    expect(running()).toBe(0);
    clock.play();
    expect(clock.status).toBe('playing');
    expect(clock.currentTime).toBe(0);
  });

  it('reports a file the engine cannot play', () => {
    const { video, clock, changes } = setup();
    const before = changes();
    video.fail(4);
    expect(clock.status).toBe('error');
    expect(clock.error).toEqual({ code: 'unsupported', message: 'DEMUXER_ERROR_COULD_NOT_OPEN' });
    expect(clock.getSnapshot().error?.code).toBe('unsupported');
    expect(changes()).toBe(before + 1);
    // Nothing to play: asking does nothing.
    clock.play();
    expect(clock.paused).toBe(true);

    const codes = [1, 2, 3, 99].map((code) => {
      const other = setup();
      other.video.fail(code);
      return other.clock.error?.code;
    });
    expect(codes).toEqual(['aborted', 'network', 'decode', 'decode']);
  });

  it('reports a failure it is told of, as it reports the element’s own', () => {
    const { video, clock, running, changes } = setup();
    video.load(100);
    video.fill();
    clock.play();
    expect(running()).toBe(1);
    const before = changes();

    clock.fail('network', 'manifestLoadError');
    expect(clock.status).toBe('error');
    expect(clock.error).toEqual({ code: 'network', message: 'manifestLoadError' });
    expect(clock.getSnapshot()).toMatchObject({ status: 'error', paused: true, playing: false });
    expect(video.paused).toBe(true);
    expect(running()).toBe(0);
    expect(changes()).toBeGreaterThan(before);

    // The first failure stays, and nothing plays any more.
    clock.fail('unsupported');
    expect(clock.error?.code).toBe('network');
    clock.play();
    expect(video.paused).toBe(true);

    // Told after it was let go of: nothing happens.
    const other = setup();
    other.clock.dispose();
    other.clock.fail('network');
    expect(other.clock.error).toBeNull();
  });

  it('stays paused when the engine refuses to start', async () => {
    const { video, clock } = setup();
    video.load(100);
    video.fill();
    video.playResult = 'refused';
    clock.play();
    await Promise.resolve();
    await Promise.resolve();
    expect(clock.paused).toBe(true);
    expect(clock.status).toBe('paused');
  });

  it('sets rate, volume and mute on the element, clamped', () => {
    const { video, clock } = setup({ rate: 1.5, volume: 0.4, muted: true });
    expect(video.playbackRate).toBe(1.5);
    // Loading a source resets the rate to the default one: both are set.
    expect(video.defaultPlaybackRate).toBe(1.5);
    expect(clock.getSnapshot()).toMatchObject({ rate: 1.5, volume: 0.4, muted: true });

    clock.setRate(10);
    expect(clock.rate).toBe(4);
    clock.setRate(Number.NaN);
    expect(clock.rate).toBe(1);
    clock.setVolume(1.7);
    expect(video.volume).toBe(1);
    clock.setVolume(-1);
    expect(clock.getSnapshot().volume).toBe(0);
    // Volume and mute are separate: turning the volume up does not unmute.
    expect(clock.muted).toBe(true);
    clock.setMuted(false);
    expect(clock.getSnapshot().muted).toBe(false);
  });

  it('follows the element when something else drives it', () => {
    const { video, clock, changes } = setup();
    video.load(100);
    video.fill();
    const before = changes();
    // Media keys, the system's controls.
    void video.play();
    expect(clock.status).toBe('playing');
    video.pause();
    expect(clock.status).toBe('paused');
    video.volume = 0.2;
    video.fire('volumechange');
    expect(clock.getSnapshot().volume).toBe(0.2);
    expect(changes()).toBeGreaterThan(before);
  });

  it('starts over as idle when a new source is loaded into the element', () => {
    const { video, clock } = setup();
    video.load(100);
    video.fill();
    clock.play();
    clock.pause();
    expect(clock.status).toBe('paused');
    video.readyState = 0;
    video.duration = Number.NaN;
    video.fire('emptied');
    expect(clock.status).toBe('loading');
    video.load(50);
    expect(clock.status).toBe('idle');
  });

  it('lets go of the element on dispose', () => {
    const { video, clock, running, changes } = setup();
    video.load(100);
    video.fill();
    clock.play();
    expect(video.listenerCount).toBeGreaterThan(0);
    clock.dispose();
    expect(video.listenerCount).toBe(0);
    expect(running()).toBe(0);
    const count = changes();
    video.fire('timeupdate');
    clock.seek(10_000);
    expect(changes()).toBe(count);
    // The element is left as it was.
    expect(video.paused).toBe(false);
  });
});

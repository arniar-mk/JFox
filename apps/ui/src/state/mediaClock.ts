import { useCallback, useSyncExternalStore } from 'react';

/**
 * `idle`: ready, nothing has played yet. `loading`: the media is not known
 * yet (no metadata). `buffering`: wants to play and waits for data.
 * `ended`: reached the end; `play()` starts over (a player moves on to the
 * next episode when it sees it). `error`: the media cannot be played; see
 * `error`. A simulation is never `loading`, `buffering` or `error`.
 */
export type MediaStatus = 'idle' | 'loading' | 'playing' | 'paused' | 'buffering' | 'ended' | 'error';

/** Why media cannot be played. `unsupported`: a container or codec this engine does not play. */
export type MediaErrorCode = 'aborted' | 'network' | 'decode' | 'unsupported';

export interface MediaClockError {
  readonly code: MediaErrorCode;
  /** The engine's own words, for logs. Never shown to the user. */
  readonly message: string;
}

export interface MediaClockSnapshot {
  /** Position, ms. */
  readonly currentTime: number;
  /** Length of the media, ms. 0 until known. */
  readonly duration: number;
  /** Time is advancing: shorthand for `status === 'playing'`. */
  readonly playing: boolean;
  /**
   * Playback is not wanted (never started, paused, ended, failed). False
   * while playing and also while it only waits for data: this, not
   * `playing`, decides whether a button reads play or pause.
   */
  readonly paused: boolean;
  readonly status: MediaStatus;
  /** Playback rate chosen by the viewer. 1 is normal speed. */
  readonly rate: number;
  /** 0..1. */
  readonly volume: number;
  readonly muted: boolean;
  /** Set while `status` is `error`, else `null`. */
  readonly error: MediaClockError | null;
}

/**
 * The one source of playback time. The player, the subtitle display and the
 * seek bar read the same clock, whatever drives it: a simulation
 * (`SimulatedClock`) or a video element (`VideoElementClock`, videoClock.ts).
 */
export interface MediaClock {
  readonly currentTime: number;
  readonly duration: number;
  readonly playing: boolean;
  readonly paused: boolean;
  readonly status: MediaStatus;
  readonly rate: number;
  readonly volume: number;
  readonly muted: boolean;
  readonly error: MediaClockError | null;
  play(): void;
  pause(): void;
  /** Clamped to `[0, duration]`. */
  seek(timeMs: number): void;
  /** Clamped to 0.25..4. */
  setRate(rate: number): void;
  /** Clamped to 0..1. Does not change `muted`. */
  setVolume(volume: number): void;
  setMuted(muted: boolean): void;
  /** Called on every change: play, pause, seek, rate, volume and each tick while playing. */
  subscribe(listener: () => void): () => void;
  /** Same object until the next change, for `useSyncExternalStore`. */
  getSnapshot(): MediaClockSnapshot;
  /** Stops timers and drops listeners. */
  dispose(): void;
}

/** Timer functions, injectable for tests. */
export interface ClockTimers {
  now(): number;
  setInterval(handler: () => void, ms: number): unknown;
  clearInterval(handle: unknown): void;
}

export interface SimulatedClockOptions {
  readonly durationMs: number;
  readonly startMs?: number;
  /** Demo speed: media seconds per real second at rate 1. Default 1. */
  readonly speed?: number;
  /** Playback rate to start with. Default 1. */
  readonly rate?: number;
  /** How often listeners hear about progress, real ms. Default 100. */
  readonly tickMs?: number;
  readonly timers?: ClockTimers;
}

export const systemTimers: ClockTimers = {
  now: () => performance.now(),
  setInterval: (handler, ms) => globalThis.setInterval(handler, ms),
  clearInterval: (handle) => globalThis.clearInterval(handle as ReturnType<typeof setInterval>),
};

/** A clock that advances by itself, at a configurable speed, with no media behind it. */
export class SimulatedClock implements MediaClock {
  readonly duration: number;
  private speedValue: number;
  private readonly tickMs: number;
  private readonly timers: ClockTimers;
  private readonly listeners = new Set<() => void>();
  /** Position at the moment `anchorAt` was taken. */
  private anchorTime: number;
  private anchorAt = 0;
  private handle: unknown = null;
  private rateValue: number;
  private volumeValue = 1;
  private mutedValue = false;
  private started = false;
  private finished = false;
  private snapshot: MediaClockSnapshot;
  /** A simulation has nothing that can fail. */
  readonly error = null;

  constructor(options: SimulatedClockOptions) {
    this.duration = Math.max(0, options.durationMs);
    this.speedValue = options.speed ?? 1;
    this.tickMs = options.tickMs ?? 100;
    this.timers = options.timers ?? systemTimers;
    this.rateValue = clampRate(options.rate ?? 1);
    this.anchorTime = this.clamp(options.startMs ?? 0);
    this.snapshot = {
      currentTime: this.anchorTime,
      duration: this.duration,
      playing: false,
      paused: true,
      status: 'idle',
      rate: this.rateValue,
      volume: this.volumeValue,
      muted: this.mutedValue,
      error: null,
    };
  }

  private clamp(timeMs: number): number {
    return Number.isFinite(timeMs) ? Math.min(this.duration, Math.max(0, timeMs)) : 0;
  }

  get playing(): boolean {
    return this.handle !== null;
  }

  get paused(): boolean {
    return this.handle === null;
  }

  get currentTime(): number {
    if (this.handle === null) return this.anchorTime;
    return this.clamp(this.anchorTime + (this.timers.now() - this.anchorAt) * this.speedValue * this.rateValue);
  }

  get status(): MediaStatus {
    if (this.handle !== null) return 'playing';
    if (this.finished) return 'ended';
    return this.started ? 'paused' : 'idle';
  }

  get rate(): number {
    return this.rateValue;
  }

  setRate(rate: number): void {
    const next = clampRate(rate);
    if (next === this.rateValue) return;
    this.reanchor();
    this.rateValue = next;
    this.emit();
  }

  get volume(): number {
    return this.volumeValue;
  }

  get muted(): boolean {
    return this.mutedValue;
  }

  /** Kept and reported, so the volume control works in the demo; a simulation makes no sound. */
  setVolume(volume: number): void {
    const next = clampVolume(volume);
    if (next === this.volumeValue) return;
    this.volumeValue = next;
    this.emit();
  }

  setMuted(muted: boolean): void {
    if (muted === this.mutedValue) return;
    this.mutedValue = muted;
    this.emit();
  }

  get speed(): number {
    return this.speedValue;
  }

  /** Changes the demo speed without moving the position. */
  setSpeed(speed: number): void {
    if (!(speed > 0) || speed === this.speedValue) return;
    this.reanchor();
    this.speedValue = speed;
    this.emit();
  }

  private reanchor(): void {
    this.anchorTime = this.currentTime;
    this.anchorAt = this.timers.now();
  }

  private emit(): void {
    this.snapshot = {
      currentTime: this.currentTime,
      duration: this.duration,
      playing: this.playing,
      paused: this.paused,
      status: this.status,
      rate: this.rateValue,
      volume: this.volumeValue,
      muted: this.mutedValue,
      error: null,
    };
    this.listeners.forEach((listener) => listener());
  }

  private stopTimer(): void {
    if (this.handle !== null) {
      this.timers.clearInterval(this.handle);
      this.handle = null;
    }
  }

  play(): void {
    if (this.handle !== null || this.duration === 0) return;
    if (this.anchorTime >= this.duration) this.anchorTime = 0;
    this.started = true;
    this.finished = false;
    this.anchorAt = this.timers.now();
    this.handle = this.timers.setInterval(() => {
      if (this.currentTime >= this.duration) {
        this.anchorTime = this.duration;
        this.finished = true;
        this.stopTimer();
      }
      this.emit();
    }, this.tickMs);
    this.emit();
  }

  pause(): void {
    if (this.handle === null) return;
    this.anchorTime = this.currentTime;
    this.stopTimer();
    this.emit();
  }

  seek(timeMs: number): void {
    this.anchorTime = this.clamp(timeMs);
    this.anchorAt = this.timers.now();
    if (this.anchorTime < this.duration) this.finished = false;
    this.emit();
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  getSnapshot(): MediaClockSnapshot {
    return this.snapshot;
  }

  dispose(): void {
    this.stopTimer();
    this.listeners.clear();
  }
}

/** A playback rate a clock accepts: 0.25..4, and 1 for anything that is not a number. */
export function clampRate(rate: number): number {
  return Number.isFinite(rate) ? Math.min(4, Math.max(0.25, rate)) : 1;
}

/** A volume a clock accepts: 0..1, and 1 for anything that is not a number. */
export function clampVolume(volume: number): number {
  return Number.isFinite(volume) ? Math.min(1, Math.max(0, volume)) : 1;
}

/** Subscribes a component to a clock. Re-renders on every tick while playing. */
export function useMediaClock(clock: MediaClock): MediaClockSnapshot {
  // Stable functions: otherwise React would resubscribe after every tick.
  const subscribe = useCallback((listener: () => void) => clock.subscribe(listener), [clock]);
  const getSnapshot = useCallback(() => clock.getSnapshot(), [clock]);
  return useSyncExternalStore(subscribe, getSnapshot);
}

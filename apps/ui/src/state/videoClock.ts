import {
  clampRate,
  clampVolume,
  systemTimers,
  type ClockTimers,
  type MediaClock,
  type MediaClockError,
  type MediaClockSnapshot,
  type MediaErrorCode,
  type MediaStatus,
} from './mediaClock';

/**
 * The part of `HTMLVideoElement` (or `HTMLAudioElement`) the clock uses.
 * Written out so that the clock can be tested without a DOM; a real element
 * fits as it is.
 */
export interface VideoLike {
  /** Seconds. */
  currentTime: number;
  /** Seconds; `NaN` until the metadata has loaded. */
  readonly duration: number;
  readonly paused: boolean;
  readonly ended: boolean;
  readonly seeking: boolean;
  /** 0 nothing, 1 metadata, 2 current frame, 3 a little ahead, 4 enough to play through. */
  readonly readyState: number;
  /** 0: the element has no source at all. */
  readonly networkState: number;
  playbackRate: number;
  defaultPlaybackRate: number;
  volume: number;
  muted: boolean;
  readonly error: { readonly code: number; readonly message?: string } | null;
  play(): Promise<void> | void;
  pause(): void;
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
}

export interface VideoElementClockOptions {
  /** Where to start, ms. Applied as soon as the media's length is known. */
  readonly startMs?: number;
  /** Playback rate to start with. Default: the element's own. */
  readonly rate?: number;
  /** Volume to start with, 0..1. Default: the element's own. */
  readonly volume?: number;
  readonly muted?: boolean;
  /**
   * How often listeners hear about progress while playing, real ms. Default
   * 50: the element's own `timeupdate` comes about four times a second,
   * which is too coarse for a subtitle line to appear on time.
   */
  readonly tickMs?: number;
  readonly timers?: ClockTimers;
}

const HAVE_METADATA = 1;
const HAVE_FUTURE_DATA = 3;
const NETWORK_EMPTY = 0;

const ERROR_CODES: Readonly<Record<number, MediaErrorCode>> = {
  1: 'aborted',
  2: 'network',
  3: 'decode',
  4: 'unsupported',
};

/** Every event after which something the clock reports may have changed. */
const EVENTS = [
  'loadstart',
  'loadedmetadata',
  'durationchange',
  'loadeddata',
  'canplay',
  'canplaythrough',
  'play',
  'playing',
  'pause',
  'waiting',
  'seeking',
  'seeked',
  'timeupdate',
  'ratechange',
  'volumechange',
  'ended',
  'error',
  'emptied',
] as const;

/**
 * A `MediaClock` over a video element: the element plays, the clock reports.
 *
 *   const clock = new VideoElementClock(videoElement, { startMs });
 *   videoElement.src = stream.playback.url;   // or URL.createObjectURL(file) for a local file
 *
 * Set the source on the element itself (`src`), not with `<source>`
 * children: only then does a file the engine cannot play arrive here as
 * `status: 'error'`. The clock follows the element whoever drives it (the
 * player's buttons, media keys, the system's own controls). `dispose()` stops
 * listening and leaves the element as it is; the element stops playing when
 * it leaves the document.
 *
 * Statuses: `loading` until the metadata has arrived (and `idle` while the
 * element has no source), `idle` once it could play, `playing`, `buffering`
 * while it wants to play and waits for data or for a seek, `paused`, `ended`,
 * `error` (with `error.code`): the element's own, or one it was told of
 * with `fail` by what feeds the element (hls.js).
 */
export class VideoElementClock implements MediaClock {
  private readonly video: VideoLike;
  private readonly timers: ClockTimers;
  private readonly tickMs: number;
  private readonly listeners = new Set<() => void>();
  private readonly onEvent: Record<string, () => void> = {};
  /** A position asked for before the element could seek. */
  private pendingSeek: number | null;
  private started = false;
  private waiting = false;
  private handle: unknown = null;
  private disposed = false;
  /** A failure the element does not know of (`fail`). */
  private failure: MediaClockError | null = null;
  private snapshot: MediaClockSnapshot;

  constructor(video: VideoLike, options: VideoElementClockOptions = {}) {
    this.video = video;
    this.timers = options.timers ?? systemTimers;
    this.tickMs = options.tickMs ?? 50;
    this.pendingSeek = options.startMs !== undefined && options.startMs > 0 ? options.startMs : null;
    if (options.rate !== undefined) this.applyRate(clampRate(options.rate));
    if (options.volume !== undefined) video.volume = clampVolume(options.volume);
    if (options.muted !== undefined) video.muted = options.muted;
    // An element handed over while it already plays.
    this.started = !video.paused;
    for (const type of EVENTS) {
      const listener = () => this.handleEvent(type);
      this.onEvent[type] = listener;
      video.addEventListener(type, listener);
    }
    this.applyPendingSeek();
    this.snapshot = this.read();
    this.syncTimer();
  }

  private get ready(): boolean {
    return this.video.readyState >= HAVE_METADATA;
  }

  get duration(): number {
    const seconds = this.video.duration;
    return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : 0;
  }

  get currentTime(): number {
    return this.pendingSeek ?? this.video.currentTime * 1000;
  }

  get error(): MediaClockError | null {
    if (this.failure) return this.failure;
    const error = this.video.error;
    if (!error) return null;
    return { code: ERROR_CODES[error.code] ?? 'decode', message: error.message ?? '' };
  }

  get status(): MediaStatus {
    const video = this.video;
    if (video.error || this.failure) return 'error';
    if (video.ended) return 'ended';
    if (!this.ready) return video.networkState === NETWORK_EMPTY && video.paused ? 'idle' : 'loading';
    if (!video.paused) {
      return this.waiting || video.seeking || video.readyState < HAVE_FUTURE_DATA ? 'buffering' : 'playing';
    }
    return this.started ? 'paused' : 'idle';
  }

  get playing(): boolean {
    return this.status === 'playing';
  }

  get paused(): boolean {
    return this.video.paused || this.video.ended || this.video.error !== null || this.failure !== null;
  }

  get rate(): number {
    return this.video.playbackRate;
  }

  get volume(): number {
    return this.video.volume;
  }

  get muted(): boolean {
    return this.video.muted;
  }

  play(): void {
    if (this.disposed || this.video.error || this.failure) return;
    this.started = true;
    let result: Promise<void> | void;
    try {
      result = this.video.play();
    } catch {
      result = undefined;
    }
    // Refused (no user gesture yet) or interrupted by a pause: the element says where it stands.
    if (result) result.catch(() => this.refresh());
    this.refresh();
  }

  pause(): void {
    if (this.disposed) return;
    this.video.pause();
    this.refresh();
  }

  seek(timeMs: number): void {
    if (this.disposed || !Number.isFinite(timeMs)) return;
    const target = Math.max(0, timeMs);
    if (this.ready) {
      this.pendingSeek = null;
      this.video.currentTime = this.clamp(target) / 1000;
    } else {
      this.pendingSeek = target;
    }
    this.refresh();
  }

  setRate(rate: number): void {
    if (this.disposed) return;
    this.applyRate(clampRate(rate));
    this.refresh();
  }

  setVolume(volume: number): void {
    if (this.disposed) return;
    this.video.volume = clampVolume(volume);
    this.refresh();
  }

  setMuted(muted: boolean): void {
    if (this.disposed) return;
    this.video.muted = muted;
    this.refresh();
  }

  /**
   * Playback failed where the element cannot see it: hls.js gave up on the
   * stream (`network`, `decode`), or nothing here plays its kind
   * (`unsupported`). The element is paused, and the clock reports `error`
   * with that code from now on, as it would the element's own; the first
   * failure stays.
   */
  fail(code: MediaErrorCode, message = ''): void {
    if (this.disposed || this.failure) return;
    this.failure = { code, message };
    this.video.pause();
    this.refresh();
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  getSnapshot(): MediaClockSnapshot {
    return this.snapshot;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const type of EVENTS) this.video.removeEventListener(type, this.onEvent[type]!);
    this.stopTimer();
    this.listeners.clear();
  }

  private clamp(timeMs: number): number {
    const duration = this.duration;
    return duration > 0 ? Math.min(duration, timeMs) : timeMs;
  }

  /** Loading a source resets the element's rate to its default: both carry the viewer's choice. */
  private applyRate(rate: number): void {
    this.video.defaultPlaybackRate = rate;
    this.video.playbackRate = rate;
  }

  private applyPendingSeek(): void {
    if (this.pendingSeek === null || !this.ready) return;
    const target = this.clamp(this.pendingSeek);
    this.pendingSeek = null;
    this.video.currentTime = target / 1000;
  }

  private handleEvent(type: (typeof EVENTS)[number]): void {
    switch (type) {
      case 'waiting':
        this.waiting = true;
        break;
      case 'playing':
      case 'canplay':
      case 'canplaythrough':
      case 'pause':
      case 'ended':
        this.waiting = false;
        break;
      case 'play':
        this.started = true;
        break;
      case 'emptied':
        // A new source is loading into the same element.
        this.waiting = false;
        this.started = false;
        break;
      case 'loadedmetadata':
        this.applyPendingSeek();
        break;
    }
    this.refresh();
  }

  private read(): MediaClockSnapshot {
    const status = this.status;
    return {
      currentTime: this.currentTime,
      duration: this.duration,
      playing: status === 'playing',
      paused: this.paused,
      status,
      rate: this.rate,
      volume: this.volume,
      muted: this.muted,
      error: this.error,
    };
  }

  /** Takes a new snapshot and tells the listeners, if anything it reports has changed. */
  private refresh(): void {
    if (this.disposed) return;
    const next = this.read();
    const previous = this.snapshot;
    const same =
      next.currentTime === previous.currentTime &&
      next.duration === previous.duration &&
      next.status === previous.status &&
      next.paused === previous.paused &&
      next.rate === previous.rate &&
      next.volume === previous.volume &&
      next.muted === previous.muted &&
      next.error?.code === previous.error?.code;
    this.syncTimer();
    if (same) return;
    this.snapshot = next;
    this.listeners.forEach((listener) => listener());
  }

  /** Ticks while the element is meant to be moving. */
  private syncTimer(): void {
    const moving = !this.disposed && !this.video.paused && !this.video.ended && !this.video.error && !this.failure;
    if (moving && this.handle === null) {
      this.handle = this.timers.setInterval(() => this.refresh(), this.tickMs);
    } else if (!moving) {
      this.stopTimer();
    }
  }

  private stopTimer(): void {
    if (this.handle !== null) {
      this.timers.clearInterval(this.handle);
      this.handle = null;
    }
  }
}

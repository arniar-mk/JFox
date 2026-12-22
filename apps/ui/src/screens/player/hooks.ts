import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useMediaQuery } from '../../lib/hooks';
import { SimulatedClock, type MediaClock, type MediaClockSnapshot } from '../../state/mediaClock';
import type { PictureInPicture } from './types';

/**
 * Stands in until the real clock exists (the video element has not mounted,
 * the stream is not known yet): no length, never plays, so the player can
 * always be drawn against a clock.
 */
export const IDLE_CLOCK: MediaClock = new SimulatedClock({ durationMs: 0 });

/**
 * One fact read from a clock: `useClockValue(clock, (s) => s.paused)`. The
 * component re-renders when that fact changes, not on every tick, so
 * `select` must return a primitive (or the same object for the same answer).
 */
export function useClockValue<T>(clock: MediaClock, select: (snapshot: MediaClockSnapshot) => T): T {
  const subscribe = useCallback((listener: () => void) => clock.subscribe(listener), [clock]);
  return useSyncExternalStore(subscribe, () => select(clock.getSnapshot()));
}

/**
 * How the player is laid out:
 *
 *   window     a computer's window or a tablet: one bar over the picture
 *   upright    a phone held upright (or a narrow tall window): the picture in
 *              the middle of the screen, the controls at its foot
 *   sideways   a phone held sideways: the picture fills the screen, play is in
 *              its middle
 */
export type PlayerLayout = 'window' | 'upright' | 'sideways';

export const UPRIGHT_QUERY = '(max-width: 859.98px) and (orientation: portrait)';
export const SIDEWAYS_QUERY = '(pointer: coarse) and (max-height: 520px) and (orientation: landscape)';

export function usePlayerLayout(): PlayerLayout {
  const upright = useMediaQuery(UPRIGHT_QUERY);
  const sideways = useMediaQuery(SIDEWAYS_QUERY);
  return upright ? 'upright' : sideways ? 'sideways' : 'window';
}

/** The shape of the picture, width by height: the video's own once it is known, 16:9 until then. */
export function useAspect(element: HTMLVideoElement | null): number {
  const [aspect, setAspect] = useState(16 / 9);
  useEffect(() => {
    if (!element) return setAspect(16 / 9);
    const measure = () => {
      if (element.videoWidth > 0 && element.videoHeight > 0) setAspect(element.videoWidth / element.videoHeight);
    };
    measure();
    // `resize`: a stream that changes its quality on the way may change its shape too.
    element.addEventListener('loadedmetadata', measure);
    element.addEventListener('resize', measure);
    return () => {
      element.removeEventListener('loadedmetadata', measure);
      element.removeEventListener('resize', measure);
    };
  }, [element]);
  return aspect;
}

export interface Fullscreen {
  readonly supported: boolean;
  readonly active: boolean;
  toggle(): void;
}

/** What Safari on an iPhone has instead of full screen for a page: the system's own player for one video. */
export interface SystemPlayerVideo extends HTMLVideoElement {
  webkitDisplayingFullscreen?: boolean;
  webkitEnterFullscreen?: () => void;
  webkitExitFullscreen?: () => void;
}

/** Whether full screen is the system's player here (an iPhone), which draws none of the page: not the controls, not the subtitles. */
export function usesSystemPlayer(element: HTMLVideoElement | null): element is SystemPlayerVideo {
  return (
    element !== null &&
    document.fullscreenEnabled !== true &&
    typeof (element as SystemPlayerVideo).webkitEnterFullscreen === 'function'
  );
}

/** A film is wider than a phone held upright: full screen turns the page with it, where the engine lets a page do that. */
function turnSideways(): void {
  if (!window.matchMedia('(pointer: coarse)').matches) return;
  const orientation = screen.orientation as (ScreenOrientation & { lock?: (to: string) => Promise<void> }) | undefined;
  void orientation?.lock?.('landscape').catch(() => undefined);
}

/**
 * Full screen for the whole document, not for the player's element: menus,
 * tooltips and toasts are drawn at the end of the body and would be left
 * outside an element's full screen. An iPhone has none for a page: there the
 * video goes to the system's player (its subtitles: systemSubtitles.ts).
 */
export function useFullscreen(element: HTMLVideoElement | null, aspect: number): Fullscreen {
  const page = typeof document !== 'undefined' && document.fullscreenEnabled === true;
  const system = usesSystemPlayer(element) ? element : null;
  const [active, setActive] = useState(() => page && document.fullscreenElement !== null);
  useEffect(() => {
    if (!page) return;
    const follow = () => setActive(document.fullscreenElement !== null);
    document.addEventListener('fullscreenchange', follow);
    follow();
    return () => document.removeEventListener('fullscreenchange', follow);
  }, [page]);
  useEffect(() => {
    if (!system) return;
    const enter = () => setActive(true);
    const leave = () => setActive(false);
    system.addEventListener('webkitbeginfullscreen', enter);
    system.addEventListener('webkitendfullscreen', leave);
    return () => {
      system.removeEventListener('webkitbeginfullscreen', enter);
      system.removeEventListener('webkitendfullscreen', leave);
      setActive(false);
    };
  }, [system]);
  const toggle = useCallback(() => {
    // Refused without a user gesture, or by the embedder: nothing to do about it.
    const ignore = () => undefined;
    if (page) {
      if (document.fullscreenElement) void document.exitFullscreen().catch(ignore);
      else {
        void document.documentElement
          .requestFullscreen({ navigationUI: 'hide' })
          .then(() => (aspect > 1 ? turnSideways() : undefined))
          .catch(ignore);
      }
    } else if (system) {
      try {
        if (system.webkitDisplayingFullscreen) system.webkitExitFullscreen?.();
        else system.webkitEnterFullscreen?.();
      } catch {
        // The video has not said its size yet: the next press works.
      }
    }
  }, [page, system, aspect]);
  return { supported: page || system !== null, active, toggle };
}

/** Leaves full screen when the player is left. */
export function useExitFullscreenOnLeave(): void {
  useEffect(
    () => () => {
      if (typeof document !== 'undefined' && document.fullscreenElement) {
        void document.exitFullscreen().catch(() => undefined);
      }
    },
    [],
  );
}

/** Whether the visitor has done something in this window: without it an engine refuses to start media with sound. */
export function userHasActed(): boolean {
  if (typeof navigator === 'undefined') return false;
  const activation = (navigator as Navigator & { userActivation?: { hasBeenActive: boolean } }).userActivation;
  return activation ? activation.hasBeenActive : true;
}

/** True once `value` has stayed true for `delayMs`: a spinner that does not flash for a short wait. */
export function useLingering(value: boolean, delayMs: number): boolean {
  const [lingering, setLingering] = useState(false);
  useEffect(() => {
    if (!value) {
      setLingering(false);
      return;
    }
    const timer = window.setTimeout(() => setLingering(true), delayMs);
    return () => window.clearTimeout(timer);
  }, [value, delayMs]);
  return value && lingering;
}

/**
 * A short message that goes away by itself: what a key press just did
 * (volume, subtitle offset), shown over the picture.
 */
export function useBriefNote(durationMs = 1400): [note: string | null, say: (text: string) => void] {
  const [note, setNote] = useState<string | null>(null);
  const timer = useRef<number | null>(null);
  const say = useCallback(
    (text: string) => {
      if (timer.current !== null) window.clearTimeout(timer.current);
      setNote(text);
      timer.current = window.setTimeout(() => setNote(null), durationMs);
    },
    [durationMs],
  );
  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    },
    [],
  );
  return [note, say];
}

/** Calls `callback` with the latest value some time after it stopped changing. */
export function useDebouncedEffect<T>(value: T, delayMs: number, callback: (value: T) => void): void {
  const latest = useRef(callback);
  latest.current = callback;
  const first = useRef(true);
  useEffect(() => {
    // Nothing has changed on the first render.
    if (first.current) {
      first.current = false;
      return;
    }
    const timer = window.setTimeout(() => latest.current(value), delayMs);
    return () => window.clearTimeout(timer);
  }, [value, delayMs]);
}

/**
 * Height of an element in CSS pixels, kept current; 0 until measured. The
 * first value is a callback ref.
 */
export function useElementHeight<T extends HTMLElement>(): [(element: T | null) => void, number] {
  const [height, setHeight] = useState(0);
  const observer = useRef<ResizeObserver | null>(null);
  const ref = useCallback((element: T | null) => {
    observer.current?.disconnect();
    observer.current = null;
    if (!element) return;
    setHeight(element.getBoundingClientRect().height);
    observer.current = new ResizeObserver(() => setHeight(element.getBoundingClientRect().height));
    observer.current.observe(element);
  }, []);
  return [ref, height];
}

/** Picture in picture for a video element, where the engine has it; `null` elsewhere. The subtitles stay in the window. */
export function usePictureInPicture(element: HTMLVideoElement | null): PictureInPicture | null {
  const [active, setActive] = useState(false);
  useEffect(() => {
    if (!element) return;
    const enter = () => setActive(true);
    const leave = () => setActive(false);
    element.addEventListener('enterpictureinpicture', enter);
    element.addEventListener('leavepictureinpicture', leave);
    return () => {
      element.removeEventListener('enterpictureinpicture', enter);
      element.removeEventListener('leavepictureinpicture', leave);
    };
  }, [element]);
  return useMemo(() => {
    if (!element || document.pictureInPictureEnabled !== true || typeof element.requestPictureInPicture !== 'function')
      return null;
    const ignore = () => undefined;
    return {
      active,
      toggle: () => {
        if (document.pictureInPictureElement) void document.exitPictureInPicture().catch(ignore);
        else void element.requestPictureInPicture().catch(ignore);
      },
    };
  }, [element, active]);
}

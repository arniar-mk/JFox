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
 * The picture on top with the controls and the list beneath it: a phone held
 * upright, or a narrow tall window. Everything else is the immersive layout
 * with floating chrome. The style sheet uses the same condition.
 */
export const STACKED_QUERY = '(max-width: 859.98px) and (orientation: portrait)';

export function useStacked(): boolean {
  return useMediaQuery(STACKED_QUERY);
}

export interface Fullscreen {
  /** False where the engine has no full screen for a page (an iPhone). */
  readonly supported: boolean;
  readonly active: boolean;
  toggle(): void;
}

/**
 * Full screen for the whole document, not for the player's element: menus,
 * tooltips and toasts are drawn at the end of the body and would be left
 * outside an element's full screen.
 */
export function useFullscreen(): Fullscreen {
  const supported = typeof document !== 'undefined' && document.fullscreenEnabled === true;
  const [active, setActive] = useState(() => supported && document.fullscreenElement !== null);
  useEffect(() => {
    if (!supported) return;
    const follow = () => setActive(document.fullscreenElement !== null);
    document.addEventListener('fullscreenchange', follow);
    follow();
    return () => document.removeEventListener('fullscreenchange', follow);
  }, [supported]);
  const toggle = useCallback(() => {
    if (!supported) return;
    // Refused without a user gesture, or by the embedder: nothing to do about it.
    const ignore = () => undefined;
    if (document.fullscreenElement) void document.exitFullscreen().catch(ignore);
    else void document.documentElement.requestFullscreen().catch(ignore);
  }, [supported]);
  return { supported, active, toggle };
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

import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react';
import { t } from '../i18n';
import { isUnavailable } from './apiErrors';
import { connection } from './connection';
import { useLayer } from './navigation';
import { isDesktopShell } from './platform';

/**
 * Where the layout is compact, with a tab bar instead of the sidebar: below
 * 860px, and on a large phone held sideways, which is wide enough for the
 * sidebar but too low for it. Mirrors tokens.css.
 */
export const COMPACT_QUERY = '(max-width: 859.98px), (max-width: 1023.98px) and (max-height: 480px)';

export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (listener: () => void) => {
      const list = window.matchMedia(query);
      list.addEventListener('change', listener);
      return () => list.removeEventListener('change', listener);
    },
    [query],
  );
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches);
}

export function useCompact(): boolean {
  return useMediaQuery(COMPACT_QUERY);
}

/**
 * Width of an element in CSS pixels, kept current with a ResizeObserver; 0
 * until measured. The first value is a callback ref: attach it with
 * `ref={ref}`. It follows the element, so one that mounts late (after data
 * has loaded) or is replaced is still measured.
 */
export function useElementWidth<T extends HTMLElement>(): [(element: T | null) => void, number] {
  const [width, setWidth] = useState(0);
  const observer = useRef<ResizeObserver | null>(null);
  const ref = useCallback((element: T | null) => {
    observer.current?.disconnect();
    observer.current = null;
    if (!element) return;
    setWidth(element.getBoundingClientRect().width);
    observer.current = new ResizeObserver((entries) => {
      const entry = entries[entries.length - 1];
      if (entry) setWidth(entry.contentRect.width);
    });
    observer.current.observe(element);
  }, []);
  return [ref, width];
}

/**
 * Calls `onDismiss` on Escape, on a press outside every element in `inside`
 * and on Back, while `active`. For menus, popovers and drawers that are not
 * native dialogs.
 */
export function useDismiss(
  active: boolean,
  onDismiss: () => void,
  inside: ReadonlyArray<RefObject<HTMLElement | null>>,
): void {
  const latest = useRef({ onDismiss, inside });
  latest.current = { onDismiss, inside };
  useLayer(active, onDismiss);
  useEffect(() => {
    if (!active) return;
    const onPointer = (event: PointerEvent) => {
      // A mouse's Back and Forward buttons are not a press outside: Back closes it.
      if (event.button > 2) return;
      const target = event.target as Node | null;
      if (target && latest.current.inside.some((ref) => ref.current?.contains(target))) return;
      latest.current.onDismiss();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        latest.current.onDismiss();
      }
    };
    document.addEventListener('pointerdown', onPointer, true);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer, true);
      document.removeEventListener('keydown', onKey);
    };
  }, [active]);
}

export interface AutoHide {
  /** Whether the controls should show right now. */
  readonly visible: boolean;
  /** Call on any activity (pointer move, key press, tap): shows the controls and restarts the countdown. */
  wake(): void;
  /** Keeps the controls up while something needs them (a menu is open, the pointer rests on the bar). */
  hold(on: boolean): void;
  /** Puts the controls away at once, paused or not, until the next activity (a tap on the picture while they show). */
  dismiss(): void;
}

/**
 * The player's "controls fade away while watching": visible whenever `idleHides`
 * is false (paused), otherwise hidden `delayMs` after the last activity.
 */
export function useAutoHide(idleHides: boolean, delayMs = 2800): AutoHide {
  const [visible, setVisible] = useState(true);
  const [dismissed, setDismissed] = useState(false);
  const timer = useRef<number | null>(null);
  const held = useRef(false);

  const arm = useCallback(() => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
    if (idleHides && !held.current) timer.current = window.setTimeout(() => setVisible(false), delayMs);
  }, [idleHides, delayMs]);

  const wake = useCallback(() => {
    setVisible(true);
    setDismissed(false);
    arm();
  }, [arm]);

  const dismiss = useCallback(() => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
    setVisible(false);
    setDismissed(true);
  }, []);

  const hold = useCallback(
    (on: boolean) => {
      held.current = on;
      wake();
    },
    [wake],
  );

  useEffect(() => {
    wake();
    return () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    };
  }, [wake]);

  return { visible: visible || (!idleHides && !dismissed), wake, hold, dismiss };
}

/**
 * Returns the same object for as long as the value stays equal by content
 * (compared as JSON). For a derived object that is rebuilt on every render
 * but should only count as changed, in a dependency list, when it differs.
 */
export function useStable<T>(value: T): T {
  const ref = useRef(value);
  const key = JSON.stringify(value);
  const lastKey = useRef(key);
  if (lastKey.current !== key) {
    lastKey.current = key;
    ref.current = value;
  }
  return ref.current;
}

/** What is said of something that failed. On a phone it may be the computer that cannot be reached. */
export function useFailedText(): string {
  const reachable = useSyncExternalStore(connection.subscribe, () => connection.reachable);
  return t(reachable || isDesktopShell() ? 'state.error' : 'state.unreachable');
}

export type AsyncState<T> =
  | { status: 'loading'; data: undefined; error: undefined; refreshing: false }
  | { status: 'ready'; data: T; error: undefined; refreshing: boolean }
  | { status: 'error'; data: undefined; error: unknown; refreshing: false };

const LOADING = { status: 'loading', data: undefined, error: undefined, refreshing: false } as const;

/**
 * Runs an async function and tracks its state. Re-runs when `deps` change and
 * keeps showing the previous result meanwhile (`refreshing` is true), so a
 * list does not flash empty on every change. A stale result never overwrites
 * a newer one. `reload` runs it again. What failed because the computer could
 * not be reached runs again by itself once it can (a phone that comes back).
 */
export function useAsync<T>(run: () => Promise<T>, deps: readonly unknown[]): AsyncState<T> & { reload: () => void } {
  const [state, setState] = useState<AsyncState<T>>(LOADING);
  const [tick, setTick] = useState(0);
  const latest = useRef(run);
  latest.current = run;
  useEffect(() => {
    let cancelled = false;
    const before = connection.count;
    setState((previous) => (previous.status === 'ready' ? { ...previous, refreshing: true } : LOADING));
    latest.current().then(
      (data) => {
        if (!cancelled) setState({ status: 'ready', data, error: undefined, refreshing: false });
      },
      (error: unknown) => {
        if (cancelled) return;
        // The line came up while this was failing on the old one.
        if (isUnavailable(error) && connection.count !== before) setTick((n) => n + 1);
        else setState({ status: 'error', data: undefined, error, refreshing: false });
      },
    );
    return () => {
      cancelled = true;
    };
    // The caller's deps are this hook's contract; they are checked at the call site (see eslint.config.mjs).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);
  const reload = useCallback(() => setTick((n) => n + 1), []);
  const cutOff = state.status === 'error' && isUnavailable(state.error);
  useEffect(() => (cutOff ? connection.onOpen(reload) : undefined), [cutOff, reload]);
  return { ...state, reload };
}

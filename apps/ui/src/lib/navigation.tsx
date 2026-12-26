import { useLayoutEffect, useRef, useSyncExternalStore, type AnchorHTMLAttributes, type Ref } from 'react';
import { Layers } from './layers';
import { parseHash, type RouteMatch } from './routes';
import { capturePlace, NEW_PLACE, parseScrollMemory, ScrollMemory, type Arrival } from './scrollMemory';

/*
 * Everybody who shows the route hears of a new one in one go. As listeners of
 * the window's, each would be called, and draw again, on its own: a screen
 * before the frame that is about to take it away, with a route that is not its.
 */
const listeners = new Set<() => void>();
function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * The current route. Re-renders on navigation. The address is ahead of it for
 * a moment (`hashchange` follows it): what is drawn again meanwhile, on a
 * screen about to be left, still finds the route that screen was opened for.
 */
export function useRoute(): RouteMatch {
  return useSyncExternalStore(subscribe, currentRoute);
}
const currentRoute = () => entryRoute;

/** Goes to an href built with `href.*` or `buildHref`. `replace` keeps history clean for query updates. */
export function navigate(to: string, options: { replace?: boolean } = {}): void {
  const target = to.startsWith('#') ? to : `#${to}`;
  if (options.replace) return showInEntry(target, window.history.state);
  layers.go((overLayer) => {
    if (target === window.location.hash) return;
    if (overLayer) showInEntry(target, null);
    else window.location.hash = target;
  });
}

/** Shows another address in the current history entry. */
function showInEntry(target: string, state: unknown): void {
  window.history.replaceState(state, '', `${window.location.pathname}${window.location.search}${target}`);
  window.dispatchEvent(new HashChangeEvent('hashchange'));
}

/*
 * Every history entry the app makes carries, in `history.state`, how many
 * steps into the app it is (`history.length` also counts what came before
 * the app opened, a link tapped on a phone) and a key of its own, under
 * which the page's scroll is remembered when it is left. The entry of a
 * layer (lib/layers.ts) has the depth and the key of the page it lies on,
 * and which one it is, counted from the page.
 */
const DEPTH_KEY = 'jfoxDepth';
const ENTRY_KEY = 'jfoxEntry';
const LAYER_KEY = 'jfoxLayer';
const SCROLL_STORAGE_KEY = 'jfox.scroll';
let depth = 0;
let entryKey = '';
let entryHash = '';
let entryRoute: RouteMatch = parseHash(entryHash);
let arrival: Arrival = NEW_PLACE;
let entryCount = 0;
let memory = new ScrollMemory();

function readState(): { depth?: number; key?: string; layer: number } {
  const state: unknown = window.history.state;
  if (typeof state !== 'object' || state === null) return { layer: 0 };
  const record = state as Record<string, unknown>;
  return {
    depth: typeof record[DEPTH_KEY] === 'number' ? record[DEPTH_KEY] : undefined,
    key: typeof record[ENTRY_KEY] === 'string' ? record[ENTRY_KEY] : undefined,
    layer: typeof record[LAYER_KEY] === 'number' ? record[LAYER_KEY] : 0,
  };
}

const layers = new Layers({
  above: () => readState().layer,
  earlier: () => (readState().depth ?? depth) > 0,
  push() {
    const layer = readState().layer + 1;
    try {
      window.history.pushState({ [DEPTH_KEY]: depth, [ENTRY_KEY]: entryKey, [LAYER_KEY]: layer }, '');
    } catch {
      // Safari allows only so many in a short time; Back then leaves the page with the layer.
    }
  },
  back: (steps) => window.history.go(-steps),
});

function newEntryKey(): string {
  entryCount += 1;
  return `${Date.now().toString(36)}.${entryCount}.${Math.floor(Math.random() * 1e6).toString(36)}`;
}

/** Keeps where the page being left was scrolled to, under its entry's key. */
function rememberPlace(): void {
  if (!entryKey) return;
  memory.remember(entryKey, capturePlace(entryRoute.path));
  try {
    window.sessionStorage.setItem(SCROLL_STORAGE_KEY, JSON.stringify(memory.entries()));
  } catch {
    // No session storage (a private window, an embedder): places last as long as the page.
  }
}

/** Takes in the entry the window now shows: a new one gets its depth and key, an old one is returned to. */
function arrive(): void {
  if (window.location.hash !== entryHash) {
    entryHash = window.location.hash;
    entryRoute = parseHash(entryHash);
  }
  const stored = readState();
  if (stored.depth !== undefined && stored.key !== undefined) {
    // Moved through history (or replaced in place): the entry remembers how deep it is, and its place.
    depth = stored.depth;
    entryKey = stored.key;
    arrival = memory.arrivalAt(entryKey, entryRoute.path);
  } else {
    // A new entry: one step deeper than where we were, at the top.
    depth = stored.depth ?? depth + 1;
    entryKey = newEntryKey();
    arrival = NEW_PLACE;
    try {
      window.history.replaceState(
        { ...(window.history.state as object | null), [DEPTH_KEY]: depth, [ENTRY_KEY]: entryKey },
        '',
      );
    } catch {
      // Some embedders forbid replaceState; Back then falls back more often and starts at the top, which is safe.
    }
  }
}

/** A plain click on a link goes the way of `navigate`; with a modifier or another button it is the browser's. */
function onLinkClick(event: MouseEvent): void {
  if (event.defaultPrevented || event.button !== 0) return;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href^="#"]') : null;
  if (!link || link.target) return;
  event.preventDefault();
  navigate(link.hash);
}

if (typeof window !== 'undefined') {
  depth = -1;
  try {
    memory = new ScrollMemory(parseScrollMemory(window.sessionStorage.getItem(SCROLL_STORAGE_KEY)));
  } catch {
    // As above.
  }
  // The app puts pages back itself, once their content is there; the browser would do it too early.
  if ('scrollRestoration' in window.history) window.history.scrollRestoration = 'manual';
  arrive();
  const move = () => {
    // The page being left is still on screen here.
    rememberPlace();
    arrive();
    for (const listener of [...listeners]) listener();
  };
  window.addEventListener('hashchange', move);
  window.addEventListener('popstate', () => {
    const { key } = readState();
    const sameAddress = window.location.hash === entryHash;
    // The page got another address while a layer lay on it: its own entry takes that over.
    if (key === entryKey && !sameAddress) showInEntry(entryHash, window.history.state);
    // Another visit to the same address (a search cleared again, before it an empty one): no `hashchange` follows.
    else if (key !== entryKey && sameAddress) move();
    layers.landed();
  });
  // A reload with a layer open comes back to the layer's entry, without the layer.
  layers.landed();
  document.addEventListener('click', onLinkClick);
  // A reload comes back to the same place.
  window.addEventListener('pagehide', rememberPlace);
}

/**
 * How the current entry was reached: `new` (a link, a replaced page),
 * which starts at the top, or `return` with the place the viewer left it
 * at (Back, Forward, a reload). App reads it when the route's path changes.
 */
export function currentArrival(): Arrival {
  return arrival;
}

/** The key of the current history entry: the same again after Back or Forward to it. */
export function useEntry(): string {
  return useSyncExternalStore(subscribe, currentEntry);
}
const currentEntry = () => entryKey;

/** Steps taken inside the app to reach the current entry. 0: the app opened here. */
export function historyDepth(): number {
  return Math.max(0, depth);
}

/** Whether there is a page to go back to: the one before, or Home when the app opened on another. */
export function useCanGoBack(): boolean {
  return useSyncExternalStore(subscribe, canGoBack);
}
const canGoBack = () => historyDepth() > 0 || entryRoute.name !== 'home';

/** Goes back one page when the previous history entry is inside the app, otherwise to `fallback`. Never leaves the app. */
export function goBack(fallback: string): void {
  if (historyDepth() > 0) layers.leave();
  else navigate(fallback, { replace: true });
}

/** While `open`, Back closes this layer (`close`) instead of leaving the page. For everything that lies on top of one. */
export function useLayer(open: boolean, close: () => void): void {
  const latest = useRef(close);
  latest.current = close;
  useLayoutEffect(() => (open ? layers.add(() => latest.current()) : undefined), [open]);
}

export interface LinkProps extends Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> {
  /** An href from `href.*`. */
  to: string;
  ref?: Ref<HTMLAnchorElement>;
}

/** A plain anchor: middle-click, long-press and the keyboard all behave natively. */
export function Link({ to, draggable = false, ...rest }: LinkProps) {
  return <a href={to} draggable={draggable} {...rest} />;
}

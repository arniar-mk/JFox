import { useSyncExternalStore, type AnchorHTMLAttributes, type Ref } from 'react';
import { parseHash, type RouteMatch } from './routes';
import { capturePlace, NEW_PLACE, parseScrollMemory, ScrollMemory, type Arrival } from './scrollMemory';

let cachedHash: string | null = null;
let cachedMatch: RouteMatch = parseHash('');

function currentMatch(): RouteMatch {
  const hash = window.location.hash;
  if (hash !== cachedHash) {
    cachedHash = hash;
    cachedMatch = parseHash(hash);
  }
  return cachedMatch;
}

function subscribe(listener: () => void): () => void {
  window.addEventListener('hashchange', listener);
  return () => window.removeEventListener('hashchange', listener);
}

/** The current route. Re-renders on navigation. */
export function useRoute(): RouteMatch {
  return useSyncExternalStore(subscribe, currentMatch);
}

/** Goes to an href built with `href.*` or `buildHref`. `replace` keeps history clean for query updates. */
export function navigate(to: string, options: { replace?: boolean } = {}): void {
  const target = to.startsWith('#') ? to : `#${to}`;
  if (options.replace) {
    const url = `${window.location.pathname}${window.location.search}${target}`;
    window.history.replaceState(window.history.state, '', url);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  } else {
    window.location.hash = target;
  }
}

/*
 * Every history entry the app makes carries, in `history.state`, how many
 * steps into the app it is (`history.length` also counts what came before
 * the app opened, a link tapped on a phone) and a key of its own, under
 * which the page's scroll is remembered when it is left.
 */
const DEPTH_KEY = 'jfoxDepth';
const ENTRY_KEY = 'jfoxEntry';
const SCROLL_STORAGE_KEY = 'jfox.scroll';
let depth = 0;
let entryKey = '';
let entryPath = '/';
let arrival: Arrival = NEW_PLACE;
let entryCount = 0;
let memory = new ScrollMemory();

function readState(): { depth?: number; key?: string } {
  const state: unknown = window.history.state;
  if (typeof state !== 'object' || state === null) return {};
  const record = state as Record<string, unknown>;
  return {
    depth: typeof record[DEPTH_KEY] === 'number' ? record[DEPTH_KEY] : undefined,
    key: typeof record[ENTRY_KEY] === 'string' ? record[ENTRY_KEY] : undefined,
  };
}

function newEntryKey(): string {
  entryCount += 1;
  return `${Date.now().toString(36)}.${entryCount}.${Math.floor(Math.random() * 1e6).toString(36)}`;
}

/** Keeps where the page being left was scrolled to, under its entry's key. */
function rememberPlace(): void {
  if (!entryKey) return;
  memory.remember(entryKey, capturePlace(entryPath));
  try {
    window.sessionStorage.setItem(SCROLL_STORAGE_KEY, JSON.stringify(memory.entries()));
  } catch {
    // No session storage (a private window, an embedder): places last as long as the page.
  }
}

/** Takes in the entry the window now shows: a new one gets its depth and key, an old one is returned to. */
function arrive(): void {
  const stored = readState();
  const path = parseHash(window.location.hash).path;
  if (stored.depth !== undefined && stored.key !== undefined) {
    // Moved through history (or replaced in place): the entry remembers how deep it is, and its place.
    depth = stored.depth;
    entryKey = stored.key;
    arrival = memory.arrivalAt(entryKey, path);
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
  entryPath = path;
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
  // Registered before React subscribes to the hash: the page being left is still on screen here.
  window.addEventListener('hashchange', () => {
    rememberPlace();
    arrive();
  });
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

/** Goes back when the previous history entry is inside the app, otherwise to `fallback`. Never leaves the app. */
export function goBack(fallback: string): void {
  if (historyDepth() > 0) window.history.back();
  else navigate(fallback, { replace: true });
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

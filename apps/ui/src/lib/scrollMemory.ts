/*
 * Where each page of the history was scrolled to, so that Back (the app's
 * 返回, the browser's, a swipe) lands where the viewer left, shelves
 * included, while a new place starts at the top. lib/navigation.tsx keeps
 * the record; App applies it once the screen renders (`restoreScroll`).
 */

/** A page as it was left: the window's scroll and each shelf's, in document order. */
export interface ScrollPlace {
  /** The route path the entry showed; a place is only given back to the same path. */
  readonly path: string;
  readonly y: number;
  /** `scrollLeft` of every `[data-scroll-memory]` element, in document order (the shelves). */
  readonly lefts: readonly number[];
}

/** How the current history entry was reached: a new place (top), or back to one already seen. */
export type Arrival = { readonly kind: 'new' } | { readonly kind: 'return'; readonly place: ScrollPlace };

export const NEW_PLACE: Arrival = { kind: 'new' };

/** What a horizontal scroller marks itself with to be remembered. */
export const SCROLL_MEMORY_ATTRIBUTE = 'data-scroll-memory';

/** The places of the last `limit` history entries, by entry key. Pure: no DOM. */
export class ScrollMemory {
  private readonly places = new Map<string, ScrollPlace>();

  constructor(
    entries: Iterable<readonly [string, ScrollPlace]> = [],
    private readonly limit = 60,
  ) {
    for (const [key, place] of entries) this.remember(key, place);
  }

  remember(key: string, place: ScrollPlace): void {
    this.places.delete(key);
    this.places.set(key, place);
    while (this.places.size > this.limit) this.places.delete(this.places.keys().next().value!);
  }

  /**
   * Arriving at an entry that was seen before: its place, if it still shows
   * the same path (a replaced entry that now shows another page starts at
   * the top).
   */
  arrivalAt(key: string, path: string): Arrival {
    const place = this.places.get(key);
    return place && place.path === path ? { kind: 'return', place } : NEW_PLACE;
  }

  entries(): [string, ScrollPlace][] {
    return [...this.places];
  }
}

/** Reads a stored memory back; anything malformed is dropped. */
export function parseScrollMemory(raw: string | null): [string, ScrollPlace][] {
  if (!raw) return [];
  try {
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value)) return [];
    return value.filter(
      (item): item is [string, ScrollPlace] =>
        Array.isArray(item) &&
        typeof item[0] === 'string' &&
        typeof item[1]?.path === 'string' &&
        Number.isFinite(item[1]?.y) &&
        Array.isArray(item[1]?.lefts) &&
        (item[1].lefts as unknown[]).every((left) => Number.isFinite(left)),
    );
  } catch {
    return [];
  }
}

/** The shelves of the page, in document order; a loading skeleton's are not among them. */
function scrollers(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>(`[${SCROLL_MEMORY_ATTRIBUTE}]`)].filter(
    (element) => !element.closest('[role="status"]'),
  );
}

/** The page as it is now. */
export function capturePlace(path: string): ScrollPlace {
  return { path, y: Math.round(window.scrollY), lefts: scrollers().map((element) => Math.round(element.scrollLeft)) };
}

/** How long a screen has to render its content before the restore gives up, ms. */
const RESTORE_WITHIN_MS = 3000;
/** The page must keep its height this long, with the place reached, before the restore lets go, ms. */
const STEADY_MS = 200;
/** How often the restore looks again between changes of size, ms. */
const POLL_MS = 100;

/**
 * Scrolls the window and the shelves back to `place` as the screen renders:
 * whenever the page changes size (before it is painted) and every 100 ms,
 * until the page is tall (and the shelves wide) enough and has stopped
 * growing, or the viewer scrolls, presses or types, or three seconds pass.
 * Returns a function that stops it (a new navigation).
 */
export function restoreScroll(place: ScrollPlace): () => void {
  let stopped = false;
  const started = performance.now();
  let height = -1;
  let steadySince = started;
  const inputs = ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const;
  const resized = new ResizeObserver(() => step());
  const timer = window.setInterval(() => step(), POLL_MS);

  const stop = () => {
    if (stopped) return;
    stopped = true;
    resized.disconnect();
    window.clearInterval(timer);
    for (const type of inputs) window.removeEventListener(type, stop, true);
  };

  function step() {
    if (stopped) return;
    const now = performance.now();
    const root = document.documentElement;
    if (root.scrollHeight !== height) {
      height = root.scrollHeight;
      steadySince = now;
    }
    const maxY = Math.max(0, height - window.innerHeight);
    const y = Math.min(place.y, maxY);
    if (Math.abs(window.scrollY - y) > 0.5) window.scrollTo({ top: y, behavior: 'instant' });
    let reached = maxY >= place.y - 1;
    const shelves = scrollers();
    place.lefts.forEach((left, i) => {
      const shelf = shelves[i];
      if (!shelf) {
        reached = false;
        return;
      }
      if (Math.abs(shelf.scrollLeft - left) > 0.5) shelf.scrollTo({ left, behavior: 'instant' });
      if (Math.abs(shelf.scrollLeft - left) > 1) reached = false;
    });
    if ((reached && now - steadySince >= STEADY_MS) || now - started > RESTORE_WITHIN_MS) stop();
  }

  for (const type of inputs) window.addEventListener(type, stop, { capture: true, passive: true });
  resized.observe(document.body);
  step();
  return stop;
}

import type { TitleSummary } from '../data/types';

/*
 * Opening a title from its cover. The link that is pressed (TitleLink) hands
 * over what it already shows. The title page then stands with that cover and
 * name while the rest loads, and the cover travels from where it was pressed
 * to its place at the head of the page.
 */

/** A place on screen, px from the window's top left. */
export interface Box {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/** How long the cover travels, ms: as long as `--dur-slow`. */
const FLIGHT_MS = 360;
/** A press older than this did not open the page: its cover stays where it is, ms. */
const FRESH_MS = 1000;
/** Marks the head of the title page; the cover in it is where the flight ends. */
export const TITLE_HEAD_ATTRIBUTE = 'data-title-head';

interface Flight {
  readonly at: number;
  readonly from: Box;
  /** A copy of the pressed cover, which outlives the page it was on. */
  readonly copy: HTMLElement;
}

let opened: { readonly title: TitleSummary; flight: Flight | null } | null = null;

/** Where the cover is, `progress` (0..1) of the way from one place to the other: quick off, slow to land. */
export function flightAt(from: Box, to: Box, progress: number): Box {
  const eased = 1 - (1 - Math.min(1, Math.max(0, progress))) ** 3;
  const between = (a: number, b: number) => a + (b - a) * eased;
  return {
    left: between(from.left, to.left),
    top: between(from.top, to.top),
    width: between(from.width, to.width),
    height: between(from.height, to.height),
  };
}

/** Called as a link to a title is pressed: keeps the title, and a copy of the cover inside the link. */
export function handOverTitle(title: TitleSummary, link: HTMLElement): void {
  opened = { title, flight: liftCover(link) };
}

/** What the pressed link said about the title, for its page to show until the rest is there. */
export function handedOverTitle(id: string): TitleSummary | null {
  return opened?.title.id === id ? opened.title : null;
}

function liftCover(link: HTMLElement): Flight | null {
  const cover = link.querySelector<HTMLElement>('[data-cover]');
  if (!cover || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return null;
  const copy = cover.cloneNode(true) as HTMLElement;
  copy.querySelector('[data-watch-progress]')?.remove();
  copy.setAttribute('aria-hidden', 'true');
  for (const image of copy.querySelectorAll('img')) {
    image.loading = 'eager';
    image.decoding = 'sync';
  }
  return { at: performance.now(), from: cover.getBoundingClientRect(), copy };
}

function place(copy: HTMLElement, box: Box): void {
  Object.assign(copy.style, {
    position: 'fixed',
    // Over the page, under the top bar.
    zIndex: '10',
    margin: '0',
    pointerEvents: 'none',
    transition: 'none',
    aspectRatio: 'auto',
    left: `${box.left}px`,
    top: `${box.top}px`,
    width: `${box.width}px`,
    height: `${box.height}px`,
  });
}

/**
 * Flies the cover that opened `id` to its place, once the title page is
 * drawn. The place is measured on every frame, since the page may still move
 * as its content arrives. Meanwhile the page's own cover is hidden (by
 * `html[data-cover-flight]`). Returns a function that ends the flight.
 */
export function landCover(id: string): (() => void) | undefined {
  const flight = opened?.title.id === id ? opened.flight : null;
  if (!flight || document.hidden || performance.now() - flight.at > FRESH_MS) return undefined;
  const target = () => document.querySelector<HTMLElement>(`[${TITLE_HEAD_ATTRIBUTE}] [data-cover]`);
  if (!target()) return undefined;

  const { copy, from } = flight;
  const root = document.documentElement;
  let frame = 0;
  let started: number | null = null;

  const end = () => {
    window.cancelAnimationFrame(frame);
    window.clearTimeout(timer);
    copy.remove();
    delete root.dataset.coverFlight;
  };
  const land = () => {
    if (opened?.flight === flight) opened.flight = null;
    end();
  };
  const step = (now: number) => {
    started ??= now;
    const progress = (now - started) / FLIGHT_MS;
    const to = target();
    if (!to || progress >= 1) return land();
    place(copy, flightAt(from, to.getBoundingClientRect(), progress));
    frame = window.requestAnimationFrame(step);
  };

  place(copy, from);
  document.body.append(copy);
  root.dataset.coverFlight = '';
  frame = window.requestAnimationFrame(step);
  // A window that is covered up draws no frames: the page's own cover comes back all the same.
  const timer = window.setTimeout(land, FLIGHT_MS * 2);
  return end;
}

import type { EventStreamFactory } from '../data/http';
import { probeBackend } from './apiMode';
import { connection as pageConnection, type Connection } from './connection';

/*
 * The browser's side of HttpApi's platform services (HttpApi takes them as
 * parameters and touches neither `window` nor `document` itself): the event
 * stream over `EventSource`, and the CSRF cookie. main.tsx passes them in.
 */

/** The part of `EventSource` the adapter uses. */
export interface EventSourceLike {
  /** 2 (`CLOSED`) once the browser has given up on the connection. */
  readonly readyState: number;
  addEventListener(type: string, listener: (event: { readonly data?: unknown }) => void): void;
  close(): void;
}

const OPEN = 1;
const CLOSED = 2;
/** How long to wait before opening the stream again after the browser gave up on it. */
export const REOPEN_AFTER_MS = 5000;
/** The same just after a phone was taken out again: it is on the Wi-Fi in a moment, and somebody waits. */
export const REOPEN_SOON_MS = 1000;
const SOON_FOR_MS = 20_000;
/** Away for less than this the stream is still the one it was. */
export const AWAY_MS = 3000;

export interface EventSourceOptions {
  readonly timers?: Pick<typeof globalThis, 'setTimeout' | 'clearTimeout'>;
  /** The browser gave up on the stream: an answer that is not one. */
  readonly onRefused?: () => void;
  /** Told whether the computer can be reached. */
  readonly connection?: Pick<Connection, 'returned' | 'lost' | 'open' | 'onUnanswered'>;
  /** Says when the page is used again after it was put away (`watchReturn`). A phone cuts the stream meanwhile. */
  readonly watchReturn?: (listener: (awayMs: number) => void) => () => void;
  /** Says when the page has been put away for `afterMs` (`watchAway`). */
  readonly watchAway?: (listener: () => void, afterMs: number) => () => void;
}

/**
 * HttpApi's event stream over `EventSource` (pass `window.EventSource`).
 * The backend names its events `change`, so they never reach `onmessage`:
 * the adapter listens for that name. `EventSource` reconnects by itself
 * after a dropped connection; when it gives up for good (an answer that is
 * not the stream: the backend restarting, refusing for a moment), the
 * adapter opens a new one a little later, so the stream keeps reconnecting
 * by itself, as HttpApi expects, until it is closed.
 *
 * With `watchReturn` a page that comes back opens a new stream at once: the
 * one it had is cut, whatever it says of itself, and the browser may take its
 * time to notice. The same when the computer gives no answer: the stream to
 * one that fell asleep looks open for minutes. Opening tells every screen to
 * read again.
 *
 * With `watchAway` a page that was put away lets go of its stream until then:
 * a browser has six connections for one computer, and the tabs left open on a
 * phone would hold them all.
 */
export function eventSourceStream(
  EventSourceImpl: new (url: string) => EventSourceLike,
  { timers = globalThis, onRefused = () => undefined, connection, watchReturn, watchAway }: EventSourceOptions = {},
): EventStreamFactory {
  return (url, handlers) => {
    let source: EventSourceLike | null = null;
    let reopen: ReturnType<typeof setTimeout> | null = null;
    let backAt = -Infinity;
    const open = () => {
      reopen = null;
      const current = new EventSourceImpl(url);
      source = current;
      current.addEventListener('change', (event) => {
        if (typeof event.data === 'string') handlers.onMessage(event.data);
      });
      current.addEventListener('open', () => {
        if (source !== current) return;
        connection?.open();
        handlers.onOpen();
      });
      current.addEventListener('error', () => {
        if (source !== current) return;
        connection?.lost();
        handlers.onError();
        const refused = current.readyState === CLOSED;
        const soon = Date.now() - backAt < SOON_FOR_MS;
        if (!refused && !soon) return;
        current.close();
        source = null;
        reopen = timers.setTimeout(open, soon ? REOPEN_SOON_MS : REOPEN_AFTER_MS);
        if (refused) onRefused();
      });
    };
    const drop = () => {
      if (reopen !== null) timers.clearTimeout(reopen);
      reopen = null;
      source?.close();
      source = null;
    };
    const renew = () => {
      connection?.lost();
      drop();
      open();
    };
    open();
    const stopWatching = watchReturn?.((awayMs) => {
      if (awayMs < AWAY_MS && source?.readyState === OPEN) return;
      backAt = Date.now();
      connection?.returned();
      renew();
    });
    const stopLeaving = watchAway?.(drop, AWAY_MS);
    const stopAsking =
      watchReturn &&
      connection?.onUnanswered(() => {
        if (source?.readyState === OPEN) renew();
      });
    return {
      close() {
        stopWatching?.();
        stopLeaving?.();
        stopAsking?.();
        drop();
      },
    };
  };
}

/** The header of an answer to a device that is not paired (any more): phone/listener.ts of the backend. */
export const UNPAIRED_HEADER = 'x-jfox-unpaired';

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

/**
 * `fetch` that says when the computer does not know this phone (any more), and
 * when it does not answer: a request that failed may only have taken too long,
 * so a small one asks whether the computer is there.
 */
export function pairedFetch(
  fetch: Fetch,
  onUnpaired: () => void,
  connection: Pick<Connection, 'unanswered'> = pageConnection,
): Fetch {
  return async (input, init) => {
    const response = await fetch(input, init).catch(async (error: unknown) => {
      if (!(await probeBackend(fetch))) connection.unanswered();
      throw error;
    });
    if (response.status === 401 && response.headers.has(UNPAIRED_HEADER)) onUnpaired();
    return response;
  };
}

/**
 * A cookie's value from `document.cookie`, decoded; `null` when it is not
 * set. Upstream's server mode (phones, M10) sets `hp_csrf` for the page to
 * send back as `x-csrf-token`; the app's own window has none.
 */
export function readCookie(cookies: string, name: string): string | null {
  for (const part of cookies.split(';')) {
    const at = part.indexOf('=');
    if (at < 0 || part.slice(0, at).trim() !== name) continue;
    const value = part.slice(at + 1).trim();
    try {
      return decodeURIComponent(value);
    } catch {
      return value;
    }
  }
  return null;
}

/** The name of upstream's CSRF cookie. */
export const CSRF_COOKIE = 'hp_csrf';

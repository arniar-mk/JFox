import type { EventStreamFactory } from '../data/http';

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

const CLOSED = 2;
/** How long to wait before opening the stream again after the browser gave up on it. */
export const REOPEN_AFTER_MS = 5000;

/**
 * HttpApi's event stream over `EventSource` (pass `window.EventSource`).
 * The backend names its events `change`, so they never reach `onmessage`:
 * the adapter listens for that name. `EventSource` reconnects by itself
 * after a dropped connection; when it gives up for good (an answer that is
 * not the stream: the backend restarting, refusing for a moment), the
 * adapter opens a new one a little later, so the stream keeps reconnecting
 * by itself, as HttpApi expects, until it is closed.
 */
export function eventSourceStream(
  EventSourceImpl: new (url: string) => EventSourceLike,
  timers: Pick<typeof globalThis, 'setTimeout' | 'clearTimeout'> = globalThis,
  /** The browser gave up on the stream: an answer that is not one. */
  onRefused: () => void = () => undefined,
): EventStreamFactory {
  return (url, handlers) => {
    let source: EventSourceLike | null = null;
    let reopen: ReturnType<typeof setTimeout> | null = null;
    const open = () => {
      reopen = null;
      const current = new EventSourceImpl(url);
      source = current;
      current.addEventListener('change', (event) => {
        if (typeof event.data === 'string') handlers.onMessage(event.data);
      });
      current.addEventListener('open', () => handlers.onOpen());
      current.addEventListener('error', () => {
        if (source !== current) return;
        handlers.onError();
        if (current.readyState === CLOSED) {
          source = null;
          reopen = timers.setTimeout(open, REOPEN_AFTER_MS);
          onRefused();
        }
      });
    };
    open();
    return {
      close() {
        if (reopen !== null) timers.clearTimeout(reopen);
        reopen = null;
        source?.close();
        source = null;
      },
    };
  };
}

/** The header of an answer to a device that is not paired (any more): phone/listener.ts of the backend. */
export const UNPAIRED_HEADER = 'x-jfox-unpaired';

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

/** `fetch` that says when the computer does not know this phone (any more). */
export function pairedFetch(fetch: Fetch, onUnpaired: () => void): Fetch {
  return async (input, init) => {
    const response = await fetch(input, init);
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

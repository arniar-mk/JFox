import { getLocale } from '../../i18n';
import { ApiError } from '../api';
import { errorFromAnswer, transportError } from './errors';

/** What HttpApi asks of `fetch`: `window.fetch` in the window, a fetch with a cookie jar in Node. */
export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

/** Where every JFox route lives. */
export const JFOX_PREFIX = '/api/v1/jfox';

/** How long a request may take, ms, unless its route says otherwise: above each route's own deadline. */
const DEFAULT_TIMEOUT_MS = 30_000;

export interface Call {
  readonly method: 'GET' | 'POST' | 'DELETE';
  /** Below `/api/v1/jfox`, with ids already encoded. */
  readonly path: string;
  readonly query?: Readonly<Record<string, string | number | undefined>>;
  /** Sent as JSON. Absent: no body and no `content-type` (every GET, and R16's DELETE). */
  readonly body?: unknown;
  /** Default `DEFAULT_TIMEOUT_MS`. */
  readonly timeoutMs?: number;
}

export interface TransportOptions {
  readonly fetch: FetchLike;
  /** Origin of the backend; `''` for the page's own. */
  readonly base: string;
  /** The CSRF token for requests that are not GET; `null` or `''`: none is sent. */
  readonly csrfToken: () => string | null;
}

/**
 * Sends one request to a JFox route and resolves with its parsed JSON body
 * (`undefined` for 204). Rejects only with `ApiError`: an error answer as
 * `errors.ts` maps it, `unavailable` for a request that failed or ran out of
 * time (the time covers the body too) and for a body that is not JSON.
 */
export type Transport = (call: Call) => Promise<unknown>;

export function createTransport(options: TransportOptions): Transport {
  return async (call) => {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(call.query ?? {})) {
      if (value !== undefined) query.set(key, String(value));
    }
    const encoded = query.toString();
    const search = encoded === '' ? '' : `?${encoded}`;
    const headers: Record<string, string> = {
      accept: 'application/json',
      'x-jfox-locale': getLocale(),
    };
    if (call.body !== undefined) headers['content-type'] = 'application/json';
    if (call.method !== 'GET') {
      const token = options.csrfToken();
      if (token) headers['x-csrf-token'] = token;
    }

    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, call.timeoutMs ?? DEFAULT_TIMEOUT_MS);
    const failed = () => transportError(timedOut ? 'TIMEOUT' : 'NETWORK');
    try {
      let response: Response;
      let text: string;
      try {
        response = await options.fetch(`${options.base}${JFOX_PREFIX}${call.path}${search}`, {
          method: call.method,
          headers,
          ...(call.body !== undefined ? { body: JSON.stringify(call.body) } : {}),
          signal: controller.signal,
        });
        text = await response.text();
      } catch {
        throw failed();
      }
      if (response.status === 204) return undefined;
      let body: unknown;
      try {
        body = JSON.parse(text);
      } catch {
        if (response.ok) throw transportError('BAD_RESPONSE');
        body = null;
      }
      if (!response.ok) throw errorFromAnswer(response.status, body);
      return body;
    } catch (error) {
      throw error instanceof ApiError ? error : failed();
    } finally {
      clearTimeout(timer);
    }
  };
}

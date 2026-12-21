// JFox file (no upstream counterpart). SPDX-License-Identifier: AGPL-3.0-only
//
// The only functions that may run inside a source page: read-only probes.
//
// Page.evaluate (page-shim.ts) accepts nothing but a ReadOnlyProbe, and a ReadOnlyProbe
// can only be made in this file: its brand is a symbol that no other module can name.
// A function written anywhere else - one that clicks, types, submits a form or dispatches
// an event - therefore does not compile as an argument of evaluate. The cast that would
// forge one is rejected by the policy lint (rule 'probe-forgery'), and at run time the
// browser transport (milestone M6) obtains the code it sends to a page only through
// probeSource(), which refuses any function that is not one of the probes below.
//
// The first six bodies are upstream's, moved here verbatim from the two vendored files
// that ran them inline (patches P4 and P5 replace each inline function with its name
// here); only parameter types were added. Each one reads: the in-page fetch of the
// executor (which is also how a site's own scripts fetch), the document, its content
// type, the state the completion check compares, and declared localStorage keys. None
// writes to the page, focuses an element, or creates or dispatches an event.
// Upstream: clients/web/apps/browser-worker/src/network-executor.ts and
// clients/web/apps/api/src/source-login.ts at the pinned commit (UPSTREAM.lock.json).

declare const readOnlyProbe: unique symbol;

/** A function that may run in a page. Only this module can make one. */
export type ReadOnlyProbe<Argument, Result> = ((argument: Argument) => Result | Promise<Result>) & { readonly [readOnlyProbe]: true };

const registered = new WeakSet<object>();
const sources = new WeakMap<object, string>();

function probe<Argument, Result>(run: (argument: Argument) => Result | Promise<Result>): ReadOnlyProbe<Argument, Result> {
  registered.add(run);
  sources.set(run, run.toString());
  return Object.freeze(run) as ReadOnlyProbe<Argument, Result>;
}

/** What the executor's in-page fetches answer: upstream's NetworkResponse fields. */
export interface InPageResponse {
  status: number;
  headers: Record<string, string>;
  body: string;
  url: string;
}

export const READ_ONLY_PROBES = Object.freeze({
  /** network-executor.ts, resource request: fetch through the page, body as base64 (at most 32 MiB). */
  inPageResourceFetch: probe(async (data: { url: string; method: string; headers?: Record<string, string>; imageSession: boolean }): Promise<InPageResponse> => {
    const result = await fetch(data.url, {
      method: data.method,
      headers: data.headers,
      credentials: data.imageSession ? 'same-origin' : 'omit',
      redirect: 'follow',
    });
    const bytes = new Uint8Array(await result.arrayBuffer());
    if (bytes.length > 32 * 1024 * 1024) throw Error('response exceeds limit');
    let body = '';
    for (let i = 0; i < bytes.length; i += 16384) {
      body += String.fromCharCode(...bytes.subarray(i, i + 16384));
    }
    return {
      status: result.status,
      headers: Object.fromEntries(result.headers.entries()),
      body: btoa(body),
      url: result.url,
    };
  }),

  /** network-executor.ts, declared confirmation: is the current document HTML? */
  documentIsHtml: probe((): boolean => document.contentType === 'text/html'),

  /** network-executor.ts, document request: the address, content type and markup of the current document. */
  documentSnapshot: probe(() => ({
    url: location.href,
    type: document.contentType,
    body: document.documentElement.outerHTML,
  })),

  /**
   * network-executor.ts, document-context request: fetch through the page with its cookies,
   * and report whether the answer is the declared gate page (read with DOMParser, never shown).
   */
  inPageFetch: probe(
    async (data: { url: string; method: string; headers?: Record<string, string>; body?: string; confirmationSelector?: string }): Promise<InPageResponse & { gate: boolean }> => {
      const result = await fetch(data.url, {
        method: data.method,
        headers: data.headers,
        body: data.body,
        credentials: 'include',
        redirect: 'follow',
      });
      const bytes = new Uint8Array(await result.arrayBuffer());
      if (bytes.length > 32 * 1024 * 1024) throw Error('response exceeds limit');
      let body = '';
      for (let i = 0; i < bytes.length; i += 16384) {
        body += String.fromCharCode(...bytes.subarray(i, i + 16384));
      }
      const gate = Boolean(
        data.confirmationSelector &&
          result.headers.get('content-type')?.includes('text/html') &&
          new DOMParser().parseFromString(new TextDecoder().decode(bytes), 'text/html').querySelector(data.confirmationSelector),
      );
      return {
        status: result.status,
        headers: Object.fromEntries(result.headers.entries()),
        body: btoa(body),
        url: result.url,
        gate,
      };
    },
  ),

  /** source-login.ts, completion check: what the user's window shows now. */
  completionSnapshot: probe(() => ({
    url: location.href,
    html: document.documentElement.outerHTML,
    ready: document.readyState,
  })),

  /** source-login.ts, completion check: the localStorage keys a source declared, on its own origin only. */
  localStorageRead: probe(({ keys, origin }: { keys: string[]; origin: string }) => {
    const result: Record<string, string> = {};
    if (location.origin !== origin) return result;
    for (const key of keys) {
      const value = localStorage.getItem(key);
      if (value !== null) result[key] = value;
    }
    return result;
  }),

  /** page-impl.ts, read-only locator count (used by completion check for declared gates). */
  locatorCount: probe(({ selector, visible }: { selector: string; visible: boolean }): number => {
    const matches = document.querySelectorAll(selector);
    if (!visible) return matches.length;
    let count = 0;
    for (const element of matches) {
      const box = element.getBoundingClientRect();
      if (box.width <= 0 || box.height <= 0) continue;
      const style = getComputedStyle(element);
      if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') continue;
      count++;
    }
    return count;
  }),

  /** confirmation.ts, read-only gate and ready state check (never reads confirmation.auto, never acts). */
  confirmState: probe(({ selector, readySelector }: { selector: string; readySelector?: string }): { gate: boolean; ready: boolean } => {
    let gate = false;
    for (const element of document.querySelectorAll(selector)) {
      const box = element.getBoundingClientRect();
      if (box.width <= 0 || box.height <= 0) continue;
      const style = getComputedStyle(element);
      if (style.display !== 'none' && style.visibility !== 'hidden' && style.opacity !== '0') {
        gate = true;
        break;
      }
    }
    const ready = readySelector ? Boolean(document.querySelector(readySelector)) : !gate;
    return { gate, ready };
  }),
});

/** The probe names, for logs and reviews. */
export const READ_ONLY_PROBE_NAMES = Object.freeze(Object.keys(READ_ONLY_PROBES)) as readonly (keyof typeof READ_ONLY_PROBES)[];

/** True for the probes above and nothing else. */
export function isReadOnlyProbe(value: unknown): value is ReadOnlyProbe<unknown, unknown> {
  return typeof value === 'function' && registered.has(value);
}

/**
 * The source text a page implementation sends to the page for `value`. This is the only
 * way the browser transport gets code to run in a page; it throws for anything that is
 * not one of the probes above, whatever its type claims.
 */
export function probeSource(value: unknown): string {
  if (!isReadOnlyProbe(value)) throw Object.assign(new Error('only a read-only probe from probes.ts may run in a page'), { code: 'UNSUPPORTED' });
  return sources.get(value)!;
}

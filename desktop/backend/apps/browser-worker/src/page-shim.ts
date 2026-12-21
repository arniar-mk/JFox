// JFox file (no upstream counterpart). SPDX-License-Identifier: AGPL-3.0-only
//
// The page surface that vendored upstream code is allowed to call. It lists what
// network-executor.ts and apps/api/src/source-login.ts use and nothing more
// (plan: browser_transport, section 4).
//
// There is deliberately no member that sends input to a page, types into it, presses
// keys, moves a pointer or captures its pixels. Vendored or new code that tries to do
// any of that does not compile. That includes running its own script in the page:
// evaluate() takes only a ReadOnlyProbe, and only probes.ts can make one (the vendored
// call sites name them; patches P4 and P5). The Electron implementation of these
// interfaces arrives with milestone M6; this file is the contract it must satisfy, and
// it gets the code to send to a page from probeSource() in probes.ts, which refuses
// anything else at run time.
import type { SourceBrowserCookie } from '@hentai-park/source-host';
import type { ReadOnlyProbe } from './probes.js';

/** A frame is only ever compared by identity and asked for its address. */
export interface Frame {
  url(): string;
}

export interface Request {
  isNavigationRequest(): boolean;
}

/** A main-frame document response, as reported by the network layer. */
export interface Response {
  status(): number;
  url(): string;
  allHeaders(): Promise<Record<string, string>>;
  body(): Promise<Buffer>;
  frame(): Frame;
  request(): Request;
}

/** Read-only element counts (used by the completion check for a declared gate). */
export interface Locator {
  filter(options: { visible: true }): Locator;
  count(): Promise<number>;
}

export interface Page {
  /** Loads an address chosen by the host. Rejects with a message that keeps Chromium's "net::ERR_..." form. */
  goto(url: string, options: { waitUntil: 'domcontentloaded'; timeout: number }): Promise<void>;
  url(): string;
  isClosed(): boolean;
  mainFrame(): Frame;
  frames(): Frame[];
  /**
   * Runs one of the read-only probes of probes.ts in the page and returns its JSON result:
   * the in-page fetch, the document read, the content-type check, the completion snapshot
   * and the read of declared localStorage keys. Nothing else can be passed.
   */
  evaluate<Result>(probe: ReadOnlyProbe<void, Result>): Promise<Result>;
  evaluate<Result, Argument>(probe: ReadOnlyProbe<Argument, Result>, argument: Argument): Promise<Result>;
  on(event: 'response', listener: (response: Response) => void): void;
  off(event: 'response', listener: (response: Response) => void): void;
  locator(selector: string): Locator;
}

export interface BrowserContext {
  cookies(urls?: string | string[]): Promise<SourceBrowserCookie[]>;
  /** The main page followed by any open popups of a login context. */
  pages(): Page[];
}

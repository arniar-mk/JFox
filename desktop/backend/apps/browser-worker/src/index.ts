// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// Entry of the JFox replacement for upstream's @hentai-park/browser-worker. It keeps the
// package name and the export names that vendored files import, so those files stay
// unmodified:
//
//   apps/api/src/source-login.ts       createGuardedContext, GuardedPageContext, GuardedContextOptions
//   apps/api/src/catalog.ts            BrowserWorker, BrowserCookie, ReverseSearchDescriptor   (types)
//   apps/api/src/source-operations.ts  BrowserWorker                                           (type)
//   apps/api/src/web-player.ts         BrowserWorker, WebVideoCommand, WebVideoState           (types)
//   ./interception.ts                  BrowserRoute                                            (type)
//
// Upstream's index.ts (BrowserWorker and BrowserSession with navigate, upload, verify,
// confirmation, reverse search, the server-side web player and playwrightFactory) is not
// carried over. BrowserWorker below is a type only: there is no implementation, nothing
// constructs one, and the code paths that would use one are never reached (SourceCatalog
// is built without a browser; the "verify" operation is removed by patch P6).
//
// This module has no static import of 'electron'. The application wires Electron in at
// startup (milestone M6).
import type { SourceBrowserCookie } from '@hentai-park/source-host';

export { createGuardedContext, type GuardedPageContext, type GuardedContextOptions } from './guarded-context.js';
export { BrowserNetworkExecutor } from './network-executor.js';
export { createBrowserTunnel } from './browser-tunnel.js';
export { chromiumUserAgent, configureChromiumUserAgent, getSourceUserAgent } from './user-agent.js';
export {
  configureElectron,
  isElectronConfigured,
  type BrowserWindowRole,
  type ElectronRuntime,
  type ToolbarState,
  type VisibleWindowHandle,
} from './electron-bridge.js';
export { PolicyBrowserExecutor, type HiddenPagePolicy, type PolicyExecutorOptions } from './policy-executor.js';
export type { BrowserContext, Frame, Locator, Page, Request, Response } from './page-shim.js';
export { READ_ONLY_PROBES, READ_ONLY_PROBE_NAMES, isReadOnlyProbe, probeSource, type ReadOnlyProbe, type InPageResponse } from './probes.js';

/** Same shape as the host's cookie record (upstream declared an identical interface here). */
export type BrowserCookie = SourceBrowserCookie;

/**
 * One intercepted request, as interception.ts hands it to the request-policy handler.
 * Declaration copied from upstream (a type; it describes the object interception.ts builds).
 */
export interface BrowserRoute {
  request(): {
    url(): string;
    resourceType(): string;
    isNavigationRequest(): boolean;
    frame(): {
      parentFrame(): unknown;
      url(): string;
    };
    headers(): Record<string, string>;
    allHeaders(): Promise<Record<string, string>>;
    method(): string;
    postData(): string | null;
    postDataBuffer(): Buffer | null;
    redirectCount?(): number;
    redirectedFrom?(): {
      url(): string;
      method(): string;
      postDataBuffer(): Buffer | null;
      response(): Promise<{ status(): number } | null>;
    } | null;
  };
  continueRequest?(headers: Record<string, string>): Promise<void>;
  abort(reason?: string): Promise<void>;
  fulfill(response: { status: number; headers: Record<string, string>; body: Buffer }): Promise<void>;
}

// ---------------------------------------------------------------------------
// Type-only declarations for out-of-scope upstream features. They exist so that
// catalog.ts, source-operations.ts and web-player.ts type-check unmodified.
// ---------------------------------------------------------------------------

export interface ReverseSearchDescriptor {
  url: string;
  uploadUrl: string;
  fileField: string;
  resultPath: string;
  resultQuery: string;
  resultParams?: Record<string, string>;
  resultSelector?: string;
  emptySelector?: string;
  emptyText?: string;
}

export interface ReverseSearchImage {
  base64: string;
  mimeType: string;
}

export interface ReverseSearchPage {
  url: string;
  html: string;
}

export type WebVideoCommand = {
  action: 'state' | 'play' | 'pause' | 'seek' | 'rate' | 'click' | 'move' | 'key';
  position?: number;
  rate?: number;
  x?: number;
  y?: number;
  key?: string;
};

export interface WebVideoState {
  state: 'ready' | 'loading' | 'verification_required' | 'failed' | 'closed';
  paused: boolean;
  position: number;
  duration: number | null;
  rate: number;
  muted: boolean;
  hasAudio: boolean;
  viewport: { width: number; height: number };
}

export interface BrowserManifest {
  domains: string[];
  navigationDomains?: string[];
  frameDomains?: string[];
  mediaDomains?: string[];
  imageNetworkDomains?: string[];
  sessionMedia?: boolean;
}

/** Not implemented in JFox. The members are the ones catalog.ts and web-player.ts name. */
export interface BrowserSession {
  cookies(): Promise<BrowserCookie[]>;
  setCookies(cookies: BrowserCookie[]): Promise<void>;
  reverseSearch(descriptor: ReverseSearchDescriptor, image: ReverseSearchImage, signal?: AbortSignal): Promise<ReverseSearchPage>;
  webVideo(rawUrl: string, signal?: AbortSignal): Promise<unknown>;
  webPlayback(command?: WebVideoCommand, signal?: AbortSignal): Promise<WebVideoState>;
  webFrame(signal?: AbortSignal): Promise<Buffer>;
  webAudio(action: 'start' | 'read' | 'stop', signal?: AbortSignal): Promise<{ chunks: string[]; active: boolean }>;
}

/** Not implemented in JFox: a type only, so `new BrowserWorker()` does not compile. */
export interface BrowserWorker {
  create(manifest: BrowserManifest): string;
  get(id: string): BrowserSession;
  cancel(id: string): Promise<void>;
}

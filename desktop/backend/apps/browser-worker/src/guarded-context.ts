// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// Stands in for upstream's clients/web/apps/browser-worker/src/guarded-context.ts under
// the same file and export names, so that vendored files import it unchanged.
//
// Uses Electron's own Chromium via a leased in-memory partition (partition-pool.ts),
// CDP Fetch interception (interception.ts + protocol-session.ts), and the pinning egress
// tunnel (browser-tunnel.ts). Never sends synthetic input, never spoofs automation
// signals, and enforces hidden-page rules H1-H6 when `visible` is not true.
import dns from 'node:dns/promises';
import {
  hostAllowed,
  NetworkBroker,
  redirectRequest,
  validateNetworkUrl,
  type NetworkRequest,
  type NetworkResponse,
  type SourceBrowserCookie,
} from '@hentai-park/source-host';
import { toAbortError, toPluginError, type PluginError, type PluginManifest } from '@hentai-park/source-contract';
import { createBrowserTunnel } from './browser-tunnel.js';
import { challengeFailure } from './challenge.js';
import { getElectron, isElectronConfigured, type ElectronBrowserWindow, type ElectronWebContents } from './electron-bridge.js';
import { interceptRequests } from './interception.js';
import { createPageImpl, type ManagedPage } from './page-impl.js';
import type { BrowserContext, Page } from './page-shim.js';
import { leasePartition, prepareSession, readCookies, releaseSession, seedCookies } from './partition-pool.js';
import { attachProtocolSession, type AttachedProtocolSession } from './protocol-session.js';
import { getSourceUserAgent } from './user-agent.js';
import { createVisibleWindow } from './visible-window.js';

export interface GuardedContextOptions {
  domains: string[];
  browserNetwork?: boolean;
  prepareRequest?: (request: NetworkRequest) => Promise<Record<string, string>>;
  response?: (request: { url: string; method: string }, response: NetworkResponse) => Promise<void>;
  navigationDomains?: string[];
  frameDomains?: string[];
  resourceDomains?: string[];
  maxResourceBytes?: number;
  resourceUrls?: Set<string>;
  captureResponseUrls?: ReadonlySet<string>;
  cookies?: SourceBrowserCookie[];
  /** Accepted because vendored callers pass it; JFox has one Chromium and ignores the value. */
  executablePath?: string;
  signal?: AbortSignal;
  allowPopups?: boolean;
  allowDeclaredWebSockets?: boolean;
  relaxStaticSubresources?: boolean;
  lookup?: typeof dns.lookup;
  transport?: (request: NetworkRequest, domains: string[]) => Promise<NetworkResponse>;
  /**
   * JFox (patch P5): true for verification and login, which happen in a window the user
   * sees and drives. Hidden contexts (the default) serve plugin requests under rules H1-H6.
   */
  visible?: boolean;
  /** JFox (patch P5): what a visible window is for; shown in its toolbar. */
  purpose?: 'verification' | 'login';
}

export interface GuardedPageContext {
  context: BrowserContext;
  page: Page;
  /** The most recently opened popup that is still open, else the main page. */
  readonly activePage: Page;
  readonly lastError?: PluginError;
  resetError(): void;
  close(): Promise<void>;
}

const CAPTCHA_WIDGET_DOMAINS = [
  'challenges.cloudflare.com',
  'google.com',
  'recaptcha.net',
  'hcaptcha.com',
  'newassets.hcaptcha.com',
];

const failure = (code: string) =>
  Object.assign(new Error('Browser network request failed'), { code, retryable: ['NETWORK', 'TIMEOUT'].includes(code) });

export async function createGuardedContext(options: GuardedContextOptions): Promise<GuardedPageContext> {
  if (!isElectronConfigured()) {
    throw Object.assign(new Error('The JFox browser transport is not part of this build'), { code: 'UNSUPPORTED', retryable: false });
  }
  const runtime = getElectron();
  const visible = options.visible === true;
  const hiddenWidgetDomains = [...CAPTCHA_WIDGET_DOMAINS, ...(runtime.extraWidgetHosts ?? [])];
  const filteredFrameDomains = visible
    ? options.frameDomains
    : options.frameDomains?.filter((domain) => !hiddenWidgetDomains.some((blocked) => domain === blocked || domain.endsWith('.' + blocked)));

  let partition: string | undefined;
  let tunnel: Awaited<ReturnType<typeof createBrowserTunnel>> | undefined;
  let hiddenWindow: ElectronBrowserWindow | undefined;
  let visibleResult: ReturnType<typeof createVisibleWindow> | undefined;
  let closed = false;
  let scriptNavigated = false;
  let lastError: PluginError | undefined;
  let closingPromise: Promise<void> | undefined;

  const controllers = new Set<AbortController>();
  const attachedProtocols: AttachedProtocolSession[] = [];

  const cleanup = async () => {
    if (closingPromise) return closingPromise;
    closingPromise = (async () => {
      closed = true;
      for (const controller of controllers) controller.abort();
      controllers.clear();
      for (const attached of attachedProtocols) attached.detach();
      attachedProtocols.length = 0;
      if (visibleResult) {
        visibleResult.close();
        visibleResult = undefined;
      }
      if (hiddenWindow && !hiddenWindow.isDestroyed()) {
        hiddenWindow.destroy();
      }
      hiddenWindow = undefined;
      if (tunnel) {
        await tunnel.close().catch(() => {});
        tunnel = undefined;
      }
      if (partition) {
        const leased = partition;
        partition = undefined;
        await releaseSession(leased);
      }
    })();
    return closingPromise;
  };

  try {
    partition = await leasePartition(options.signal);
    if (options.browserNetwork !== false) {
      tunnel = await createBrowserTunnel();
    }
    const ses = await prepareSession(partition, {
      tunnelUrl: tunnel?.server,
      userAgent: getSourceUserAgent(),
      allowDeclaredWebSockets: visible && options.allowDeclaredWebSockets === true,
      wsDomains: [...options.domains, ...(options.navigationDomains ?? [])],
      lookup: options.lookup ?? dns.lookup,
      approveTunnel: tunnel ? (target, addresses) => tunnel!.approve(target, addresses) : undefined,
      signal: options.signal,
    });
    if (options.cookies?.length) {
      await seedCookies(ses, options.cookies);
    }

    const attachInterception = async (contents: ElectronWebContents, managed: ManagedPage) => {
      const attached = attachProtocolSession(contents, {
        onMainDocumentResponse: (doc) => managed.dispatchDocumentResponse(doc),
      });
      attachedProtocols.push(attached);

      await interceptRequests(
        attached.session,
        async (route) => {
          const controller = new AbortController();
          controllers.add(controller);
          const request = route.request();
          try {
            if (closed || scriptNavigated) throw options.signal?.aborted ? toAbortError(options.signal) : failure('CANCELLED');
            if ((request.redirectCount?.() ?? 0) > 5) throw failure('BLOCKED');

            // Rule H5: hidden pages never contact verification widget hosts regardless of manifest declarations.
            if (!visible) {
              let host = '';
              try {
                host = new URL(request.url()).hostname;
              } catch {}
              if (host && hostAllowed(host, hiddenWidgetDomains)) {
                throw challengeFailure('BLOCKED', 'hidden-widget');
              }
            }

            const nested = Boolean(request.frame().parentFrame());
            const isStaticAsset =
              Boolean(tunnel) &&
              options.relaxStaticSubresources === true &&
              !request.isNavigationRequest() &&
              ['stylesheet', 'font', 'image'].includes(request.resourceType());

            const domains =
              (!request.isNavigationRequest() && options.resourceUrls?.has(request.url())) || isStaticAsset
                ? undefined
                : request.isNavigationRequest()
                  ? nested
                    ? [...options.domains, ...(options.navigationDomains ?? []), ...(filteredFrameDomains ?? [])]
                    : (options.navigationDomains ?? options.domains)
                  : [
                      ...options.domains,
                      ...(options.navigationDomains ?? []),
                      ...(filteredFrameDomains ?? []),
                      ...(options.resourceDomains ?? []),
                    ];

            const pinned = await validateNetworkUrl(request.url(), domains, options.lookup ?? dns.lookup);
            let headers = await request.allHeaders();
            let body = request.postDataBuffer();
            if (body && body.length > 2 * 1024 * 1024) throw failure('BLOCKED');

            const previous = request.redirectedFrom?.();
            if (previous) {
              const response = await previous.response();
              if (response) {
                const next = redirectRequest(
                  {
                    url: previous.url(),
                    method: previous.method(),
                    headers,
                    bodyBase64: previous.postDataBuffer()?.toString('base64'),
                    followRedirects: true,
                  },
                  new URL(previous.url()),
                  new URL(request.url()),
                  response.status(),
                );
                if (next.method !== request.method()) throw failure('BLOCKED');
                headers = next.headers ?? {};
                body = next.bodyBase64 === undefined ? null : Buffer.from(next.bodyBase64, 'base64');
              }
            }

            const input: NetworkRequest = {
              url: request.url(),
              method: request.method(),
              headers,
              bodyBase64: body?.toString('base64'),
              responseType: 'base64',
              followRedirects: false,
              signal: AbortSignal.any([
                controller.signal,
                AbortSignal.timeout(30000),
                ...(options.signal ? [options.signal] : []),
              ]),
            };

            if (tunnel) {
              tunnel.approve(pinned.target, pinned.addresses);
              await route.continueRequest!(options.prepareRequest ? await options.prepareRequest(input) : headers);
              return;
            }

            const effectiveDomains = domains ?? [pinned.target.hostname];
            const result = options.transport
              ? await options.transport(input, effectiveDomains)
              : await new NetworkBroker(
                  { domains: effectiveDomains } as PluginManifest,
                  undefined,
                  undefined,
                  undefined,
                  undefined,
                  options.maxResourceBytes ?? 32 * 1024 * 1024,
                ).request(input);
            const bytes = Buffer.from(result.body, 'base64');
            if (bytes.length > (options.maxResourceBytes ?? 32 * 1024 * 1024)) throw failure('PARSE');
            await route.fulfill({ status: result.status, headers: result.headers, body: bytes });
          } catch (error) {
            lastError = toPluginError(error);
            await route.abort().catch(() => {});
          } finally {
            controllers.delete(controller);
          }
        },
        (url) => readCookies(ses, url),
        undefined,
        undefined,
        tunnel
          ? {
              maxBytes: options.maxResourceBytes ?? 32 * 1024 * 1024,
              captureUrls: options.captureResponseUrls ?? options.resourceUrls,
              response: options.response,
              error: (error) => {
                lastError = toPluginError(error);
              },
            }
          : undefined,
      );
    };

    let mainPage: ManagedPage;
    let getActivePage: () => Page;
    let getPages: () => Page[];

    if (visible) {
      visibleResult = createVisibleWindow({
        session: ses,
        purpose: options.purpose ?? 'verification',
        allowPopups: options.allowPopups === true,
        navigationDomains: options.navigationDomains ?? options.domains,
        attachInterception,
        onWindowClosed: () => {
          setImmediate(() => {
            void cleanup();
          });
        },
      });
      mainPage = visibleResult.mainPage;
      getActivePage = visibleResult.activePage;
      getPages = visibleResult.pages;
      await visibleResult.siteContents.loadURL('about:blank');
      await attachInterception(visibleResult.siteContents, mainPage);
    } else {
      hiddenWindow = new runtime.BrowserWindow({
        show: false,
        width: 960,
        height: 540,
        focusable: false,
        skipTaskbar: true,
        webPreferences: {
          session: ses,
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false,
          webSecurity: true,
          spellcheck: false,
          disableDialogs: true,
          backgroundThrottling: false,
        },
      });
      hiddenWindow.webContents.setAudioMuted(true);
      hiddenWindow.webContents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
      hiddenWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      runtime.registerRole(hiddenWindow.webContents, 'source-hidden');
      await hiddenWindow.webContents.loadURL('about:blank');

      mainPage = createPageImpl({
        contents: hiddenWindow.webContents,
        visible: false,
        onScriptNavigation: () => {
          // Rule H4: script-driven navigation or reload fails immediately and destroys the hidden page.
          scriptNavigated = true;
          lastError = toPluginError(challengeFailure('VERIFICATION_REQUIRED', 'script-navigation'));
          setImmediate(() => {
            if (!hiddenWindow?.isDestroyed()) hiddenWindow?.webContents.stop();
            void cleanup();
          });
        },
      });
      getActivePage = () => mainPage.page;
      getPages = () => [mainPage.page];
      await attachInterception(hiddenWindow.webContents, mainPage);
    }

    const context: BrowserContext = {
      cookies: (urls) => readCookies(ses, urls),
      pages: () => getPages(),
    };

    return {
      context,
      page: mainPage.page,
      get activePage() {
        return getActivePage();
      },
      get lastError() {
        return lastError;
      },
      resetError() {
        lastError = undefined;
      },
      close: cleanup,
    };
  } catch (error) {
    await cleanup().catch(() => {});
    throw error;
  }
}

/** Upstream closed idle shared browsers here. Partitions are pooled and wiped per lease. */
export async function closeIdleSharedBrowsers(): Promise<void> {}

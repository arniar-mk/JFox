// JFox file (no upstream counterpart). SPDX-License-Identifier: AGPL-3.0-only
//
// Pool of 16 in-memory Electron partitions (`jfox-src-0` .. `jfox-src-15`).
// Electron sessions cannot be destroyed, so each leased partition is configured on lease
// and wiped (cookies, storage, cache, auth cache, connections, proxy, handlers) on release.
import { X509Certificate } from 'node:crypto';
import type dns from 'node:dns/promises';
import { toAbortError } from '@hentai-park/source-contract';
import { hostAllowed, validateNetworkUrl, type SourceBrowserCookie } from '@hentai-park/source-host';
import { getElectron, type ElectronRuntime, type ElectronSession } from './electron-bridge.js';

const POOL_SIZE = 16;
const MAX_WAITERS = 64;
const PARTITIONS = Array.from({ length: POOL_SIZE }, (_, index) => `jfox-src-${index}`);

const idle: string[] = [...PARTITIONS];
const waiters: Array<{ resolve: (partition: string) => void; reject: (error: Error) => void }> = [];

export async function leasePartition(signal?: AbortSignal): Promise<string> {
  if (signal?.aborted) throw toAbortError(signal);
  const available = idle.shift();
  if (available) return available;
  if (waiters.length >= MAX_WAITERS) {
    throw Object.assign(new Error('Browser context pool wait queue is full'), { code: 'RATE_LIMITED', retryable: true });
  }
  return new Promise<string>((resolve, reject) => {
    const entry = {
      resolve: (partition: string) => {
        signal?.removeEventListener('abort', onAbort);
        resolve(partition);
      },
      reject: (error: Error) => {
        signal?.removeEventListener('abort', onAbort);
        reject(error);
      },
    };
    const onAbort = () => {
      const idx = waiters.indexOf(entry);
      if (idx >= 0) waiters.splice(idx, 1);
      reject(toAbortError(signal!));
    };
    waiters.push(entry);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export function returnPartition(partition: string): void {
  const next = waiters.shift();
  if (next) {
    next.resolve(partition);
    return;
  }
  if (!idle.includes(partition)) idle.push(partition);
}

const downloadHandlers = new Map<string, (event: unknown, item: { cancel(): void }) => void>();

export interface PrepareSessionOptions {
  tunnelUrl?: string;
  userAgent: string;
  allowDeclaredWebSockets?: boolean;
  wsDomains?: string[];
  lookup?: typeof dns.lookup;
  approveTunnel?: (target: URL, addresses: Array<{ address: string; family: number }>) => void;
  signal?: AbortSignal;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function clearAllCookies(ses: ElectronSession): Promise<void> {
  const existing = await ses.cookies.get({});
  for (const cookie of existing) {
    const host = (cookie.domain ?? '').replace(/^\./, '');
    if (!host) continue;
    const url = (cookie.secure === false ? 'http://' : 'https://') + host + (cookie.path || '/');
    await ses.cookies.remove(url, cookie.name).catch(() => {});
  }
}

export async function prepareSession(partition: string, options: PrepareSessionOptions): Promise<ElectronSession> {
  const runtime: ElectronRuntime = getElectron();
  const ses = runtime.session.fromPartition(partition);

  await clearAllCookies(ses);
  await ses.clearStorageData().catch(() => {});
  ses.setUserAgent(options.userAgent);
  ses.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  ses.setPermissionCheckHandler(() => false);
  ses.setDevicePermissionHandler(() => false);

  const prevDownload = downloadHandlers.get(partition);
  if (prevDownload) ses.off('will-download', prevDownload);
  const onDownload = (_event: unknown, item: { cancel(): void }) => {
    item.cancel();
  };
  downloadHandlers.set(partition, onDownload);
  ses.on('will-download', onDownload);

  if (runtime.mockCaCertPem) {
    const ca = new X509Certificate(runtime.mockCaCertPem);
    ses.setCertificateVerifyProc((request, callback) => {
      try {
        const leaf = new X509Certificate(request.certificate.data);
        const ok =
          /^[a-z0-9-]+\.jfox-mock\.test$/.test(request.hostname) &&
          leaf.checkIssued(ca) &&
          leaf.verify(ca.publicKey) &&
          leaf.checkHost(request.hostname) !== undefined;
        callback(ok ? 0 : -2);
      } catch {
        callback(-2);
      }
    });
  } else {
    ses.setCertificateVerifyProc(null);
  }

  ses.webRequest.onBeforeRequest((details, callback) => {
    let parsed: URL;
    try {
      parsed = new URL(details.url);
    } catch {
      callback({ cancel: true });
      return;
    }
    if (parsed.protocol === 'https:' || parsed.protocol === 'about:' || parsed.protocol === 'data:' || parsed.protocol === 'blob:') {
      callback({ cancel: false });
      return;
    }
    if (parsed.protocol === 'wss:' && options.allowDeclaredWebSockets && options.wsDomains?.length) {
      if (
        !parsed.username &&
        !parsed.password &&
        !parsed.port &&
        hostAllowed(parsed.hostname, options.wsDomains)
      ) {
        void validateNetworkUrl('https://' + parsed.hostname + '/', options.wsDomains, options.lookup)
          .then((pinned) => {
            options.approveTunnel?.(pinned.target, pinned.addresses);
            callback({ cancel: false });
          })
          .catch(() => callback({ cancel: true }));
        return;
      }
    }
    callback({ cancel: true });
  });

  ses.webRequest.onBeforeSendHeaders((details, callback) => {
    const sw = Object.entries(details.requestHeaders).some(
      ([name, value]) => name.toLowerCase() === 'service-worker' && String(value).toLowerCase() === 'script',
    );
    callback({ cancel: sw });
  });

  if (options.tunnelUrl) {
    const expectedProxy = 'PROXY ' + new URL(options.tunnelUrl).host;
    await ses.setProxy({ proxyRules: options.tunnelUrl, proxyBypassRules: '<-loopback>' });
    await ses.forceReloadProxyConfig();
    const deadline = Date.now() + 10_000;
    for (;;) {
      if (options.signal?.aborted) throw toAbortError(options.signal);
      const reported = await ses.resolveProxy('https://jfox-proxy-check.invalid/');
      if (reported === expectedProxy) break;
      if (Date.now() > deadline) {
        throw Object.assign(new Error(`Browser tunnel proxy did not take effect: ${reported}`), { code: 'NETWORK', retryable: true });
      }
      await sleep(25);
    }
  } else {
    await ses.setProxy({ mode: 'direct' });
  }

  return ses;
}

export async function releaseSession(partition: string): Promise<void> {
  try {
    const runtime = getElectron();
    const ses = runtime.session.fromPartition(partition);
    const prevDownload = downloadHandlers.get(partition);
    if (prevDownload) {
      ses.off('will-download', prevDownload);
      downloadHandlers.delete(partition);
    }
    ses.webRequest.onBeforeRequest(null);
    ses.webRequest.onBeforeSendHeaders(null);
    ses.setCertificateVerifyProc(null);
    ses.setPermissionRequestHandler(null);
    ses.setPermissionCheckHandler(null);
    ses.setDevicePermissionHandler(null);
    await clearAllCookies(ses).catch(() => {});
    await ses.clearStorageData().catch(() => {});
    await ses.clearCache().catch(() => {});
    await ses.clearAuthCache().catch(() => {});
    await ses.closeAllConnections().catch(() => {});
    await ses.setProxy({ mode: 'direct' }).catch(() => {});
  } finally {
    returnPartition(partition);
  }
}

function mapSameSiteToElectron(value: SourceBrowserCookie['sameSite']): 'lax' | 'strict' | 'no_restriction' {
  if (value === 'Strict') return 'strict';
  if (value === 'None') return 'no_restriction';
  return 'lax';
}

function mapSameSiteFromElectron(value: string | undefined): SourceBrowserCookie['sameSite'] {
  if (value === 'strict') return 'Strict';
  if (value === 'no_restriction') return 'None';
  return 'Lax';
}

export async function seedCookies(ses: ElectronSession, cookies: SourceBrowserCookie[]): Promise<void> {
  for (const cookie of cookies) {
    const host = cookie.domain.replace(/^\./, '');
    if (!host) continue;
    const path = cookie.path || '/';
    const url = 'https://' + host + (path.startsWith('/') ? path : '/' + path);
    await ses.cookies
      .set({
        url,
        name: cookie.name,
        value: cookie.value,
        ...(cookie.domain.startsWith('.') ? { domain: cookie.domain } : {}),
        path,
        secure: cookie.secure,
        httpOnly: cookie.httpOnly,
        ...(cookie.expires > 0 ? { expirationDate: cookie.expires } : {}),
        sameSite: mapSameSiteToElectron(cookie.sameSite),
      })
      .catch(() => {});
  }
}

export async function readCookies(ses: ElectronSession, urls?: string | string[]): Promise<SourceBrowserCookie[]> {
  const raw: Array<{ name: string; value: string; domain?: string; path?: string; expirationDate?: number; httpOnly?: boolean; secure?: boolean; sameSite?: string }> = [];
  if (urls === undefined) {
    raw.push(...(await ses.cookies.get({})));
  } else {
    const list = Array.isArray(urls) ? urls : [urls];
    const seen = new Set<string>();
    for (const url of list) {
      for (const cookie of await ses.cookies.get({ url })) {
        const key = `${cookie.domain ?? ''}\0${cookie.path ?? '/'}\0${cookie.name}`;
        if (seen.has(key)) continue;
        seen.add(key);
        raw.push(cookie);
      }
    }
  }
  return raw.map((cookie) => ({
    name: cookie.name,
    value: cookie.value,
    domain: cookie.domain ?? '',
    path: cookie.path || '/',
    expires: typeof cookie.expirationDate === 'number' && cookie.expirationDate > 0 ? cookie.expirationDate : -1,
    httpOnly: Boolean(cookie.httpOnly),
    secure: Boolean(cookie.secure),
    sameSite: mapSameSiteFromElectron(cookie.sameSite),
  }));
}

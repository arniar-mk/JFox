// JFox file (no upstream counterpart). SPDX-License-Identifier: AGPL-3.0-only
//
// Runtime bridge for Electron primitives. Keeps `@hentai-park/browser-worker` free of
// any static `'electron'` import so Node-only callers (`packages/core` tests, `test:jfox`,
// `test:conformance`) load cleanly. The Electron main process calls `configureElectron()`
// at startup.
import type { EventEmitter } from 'node:events';

export type BrowserWindowRole = 'source-hidden' | 'source-visible' | 'source-popup' | 'verify-toolbar';

export interface ElectronCookieDetails {
  name: string;
  value: string;
  domain?: string;
  path?: string;
  expirationDate?: number;
  httpOnly?: boolean;
  secure?: boolean;
  sameSite?: string;
}

export interface ElectronWebFrameMain {
  readonly url: string;
  readonly framesInSubtree: ElectronWebFrameMain[];
  executeJavaScript(code: string, userGesture?: boolean): Promise<unknown>;
}

export interface ElectronWebContents extends EventEmitter {
  readonly mainFrame: ElectronWebFrameMain;
  readonly session: ElectronSession;
  getURL(): string;
  isDestroyed(): boolean;
  loadURL(url: string): Promise<void>;
  loadFile(filePath: string): Promise<void>;
  stop(): void;
  setAudioMuted(muted: boolean): void;
  setWebRTCIPHandlingPolicy(policy: 'default' | 'default_public_interface_only' | 'default_public_and_private_interfaces' | 'disable_non_proxied_udp'): void;
  setWindowOpenHandler(
    handler: (details: { url: string; frameName: string; disposition: string }) =>
      | { action: 'deny' }
      | { action: 'allow'; overrideBrowserWindowOptions?: Record<string, unknown> },
  ): void;
  send(channel: string, ...args: unknown[]): void;
}

export interface ElectronBrowserWindow extends EventEmitter {
  readonly webContents: ElectronWebContents;
  isDestroyed(): boolean;
  setTitle(title: string): void;
  destroy(): void;
  close(): void;
}

export interface ElectronWebContentsView {
  readonly webContents: ElectronWebContents;
  setBounds(bounds: { x: number; y: number; width: number; height: number }): void;
}

export interface ElectronBaseWindow extends EventEmitter {
  readonly contentView: {
    addChildView(view: ElectronWebContentsView): void;
  };
  getContentSize(): [number, number];
  isDestroyed(): boolean;
  setTitle(title: string): void;
  destroy(): void;
  close(): void;
}

export interface ElectronSession {
  cookies: {
    get(filter: { url?: string; name?: string }): Promise<ElectronCookieDetails[]>;
    set(details: {
      url: string;
      name: string;
      value: string;
      domain?: string;
      path?: string;
      secure?: boolean;
      httpOnly?: boolean;
      expirationDate?: number;
      sameSite?: 'unspecified' | 'no_restriction' | 'lax' | 'strict';
    }): Promise<void>;
    remove(url: string, name: string): Promise<void>;
  };
  webRequest: {
    onBeforeRequest(listener: ((details: { url: string; method: string }, callback: (response: { cancel?: boolean }) => void) => void) | null): void;
    onBeforeSendHeaders(
      listener: ((details: { url: string; requestHeaders: Record<string, string> }, callback: (response: { cancel?: boolean }) => void) => void) | null,
    ): void;
  };
  setUserAgent(userAgent: string): void;
  setProxy(config: { mode?: 'direct'; proxyRules?: string; proxyBypassRules?: string }): Promise<void>;
  forceReloadProxyConfig(): Promise<void>;
  resolveProxy(url: string): Promise<string>;
  setPermissionRequestHandler(handler: ((webContents: unknown, permission: string, callback: (granted: boolean) => void) => void) | null): void;
  setPermissionCheckHandler(handler: (() => boolean) | null): void;
  setDevicePermissionHandler(handler: (() => boolean) | null): void;
  setCertificateVerifyProc(
    proc: ((request: { hostname: string; certificate: { data: string } }, callback: (verificationResult: number) => void) => void) | null,
  ): void;
  clearStorageData(): Promise<void>;
  clearCache(): Promise<void>;
  clearAuthCache(): Promise<void>;
  closeAllConnections(): Promise<void>;
  on(event: 'will-download', listener: (event: unknown, item: { cancel(): void }) => void): void;
  off(event: 'will-download', listener: (event: unknown, item: { cancel(): void }) => void): void;
}

export interface ElectronIpcMain {
  on(channel: string, listener: (event: { sender: unknown }, ...args: unknown[]) => void): void;
  off(channel: string, listener: (event: { sender: unknown }, ...args: unknown[]) => void): void;
}

export interface ToolbarState {
  readonly purpose: 'verification' | 'login';
  readonly origin: string;
  readonly busy: boolean;
  /** Which sentence the toolbar shows; its words are the toolbar's own (app/static/verify-toolbar.js). */
  readonly message?: 'checking' | 'unfinished' | 'failed';
  /** The interface language, as the UI names it (`en`, `zh-CN`, `es`). English when it is not known. */
  readonly language?: string;
}

export interface VisibleWindowHandle {
  readonly purpose: 'verification' | 'login';
  setState(patch: Partial<ToolbarState>): void;
  setHandlers(handlers: { onDone: () => void; onCancel: () => void }): void;
  triggerDone(): void;
  triggerCancel(): void;
  close(): void;
  isClosed(): boolean;
}

export interface ElectronRuntime {
  readonly BrowserWindow: new (options: Record<string, unknown>) => ElectronBrowserWindow;
  readonly BaseWindow: new (options: Record<string, unknown>) => ElectronBaseWindow;
  readonly WebContentsView: new (options: Record<string, unknown>) => ElectronWebContentsView;
  readonly session: {
    fromPartition(partition: string): ElectronSession;
  };
  readonly ipcMain: ElectronIpcMain;
  registerRole(contents: ElectronWebContents, role: BrowserWindowRole): void;
  readonly background: boolean;
  readonly toolbarHtmlPath: string;
  readonly toolbarPreloadPath: string;
  readonly mockCaCertPem?: string;
  readonly extraWidgetHosts?: readonly string[];
  readonly onVisibleWindow?: (handle: VisibleWindowHandle) => void;
}

let activeRuntime: ElectronRuntime | undefined;

export function configureElectron(runtime: ElectronRuntime | undefined): void {
  activeRuntime = runtime;
}

export function isElectronConfigured(): boolean {
  return activeRuntime !== undefined;
}

export function getElectron(): ElectronRuntime {
  if (!activeRuntime) {
    throw Object.assign(new Error('The JFox browser transport is not configured'), { code: 'UNSUPPORTED', retryable: false });
  }
  return activeRuntime;
}

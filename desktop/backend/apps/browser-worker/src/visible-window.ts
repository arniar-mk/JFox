// JFox file (no upstream counterpart). SPDX-License-Identifier: AGPL-3.0-only
//
// Visible verification and login window (milestone M7): a BaseWindow holding a small
// JFox toolbar WebContentsView above the site WebContentsView, plus up to 2 login popups
// on declared navigation domains. The user drives the site view directly; JFox sends no
// input and evaluates nothing before Done.
import { hostAllowed } from '@hentai-park/source-host';
import {
  getElectron,
  type ElectronBaseWindow,
  type ElectronBrowserWindow,
  type ElectronSession,
  type ElectronWebContents,
  type ToolbarState,
  type VisibleWindowHandle,
} from './electron-bridge.js';
import { createPageImpl, type ManagedPage } from './page-impl.js';
import type { Page } from './page-shim.js';

const TOOLBAR_HEIGHT = 48;
const MAX_POPUPS = 2;

export interface VisibleWindowOptions {
  readonly session: ElectronSession;
  readonly purpose: 'verification' | 'login';
  readonly allowPopups: boolean;
  readonly navigationDomains: readonly string[];
  readonly attachInterception: (contents: ElectronWebContents, managed: ManagedPage) => Promise<void>;
  readonly onWindowClosed: () => void;
}

export interface VisibleWindowResult {
  readonly mainPage: ManagedPage;
  readonly siteContents: ElectronWebContents;
  readonly activePage: () => Page;
  readonly pages: () => Page[];
  readonly handle: VisibleWindowHandle;
  close(): void;
}

function originOf(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return '';
  }
}

export function createVisibleWindow(options: VisibleWindowOptions): VisibleWindowResult {
  const runtime = getElectron();
  const { session: ses, purpose, allowPopups, navigationDomains, attachInterception, onWindowClosed } = options;

  let closed = false;
  let toolbarReady = false;
  let state: ToolbarState = {
    purpose,
    origin: '',
    busy: false,
  };
  let handlers: { onDone: () => void; onCancel: () => void } = {
    onDone: () => {},
    onCancel: () => close(),
  };

  const win: ElectronBaseWindow = new runtime.BaseWindow({
    width: 1040,
    height: 760,
    minWidth: 640,
    minHeight: 480,
    show: !runtime.background,
    focusable: !runtime.background,
    skipTaskbar: runtime.background,
    backgroundColor: '#111111',
    title: purpose === 'login' ? 'JFox — 站点登录' : 'JFox — 站点验证',
  });

  const toolbarView = new runtime.WebContentsView({
    webPreferences: {
      partition: 'jfox-verify-toolbar',
      preload: runtime.toolbarPreloadPath,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      spellcheck: false,
      devTools: false,
    },
  });
  runtime.registerRole(toolbarView.webContents, 'verify-toolbar');

  const siteView = new runtime.WebContentsView({
    webPreferences: {
      session: ses,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      spellcheck: false,
      disableDialogs: false,
      backgroundThrottling: false,
    },
  });
  siteView.webContents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
  if (runtime.background) siteView.webContents.setAudioMuted(true);
  runtime.registerRole(siteView.webContents, 'source-visible');

  win.contentView.addChildView(toolbarView);
  win.contentView.addChildView(siteView);

  const layout = () => {
    if (win.isDestroyed()) return;
    const [width, height] = win.getContentSize();
    toolbarView.setBounds({ x: 0, y: 0, width, height: Math.min(TOOLBAR_HEIGHT, height) });
    siteView.setBounds({
      x: 0,
      y: Math.min(TOOLBAR_HEIGHT, height),
      width,
      height: Math.max(0, height - TOOLBAR_HEIGHT),
    });
  };
  layout();
  win.on('resize', layout);

  const pushState = () => {
    if (!toolbarReady || closed || toolbarView.webContents.isDestroyed()) return;
    toolbarView.webContents.send('jfox-toolbar:state', state);
  };

  toolbarView.webContents.once('did-finish-load', () => {
    toolbarReady = true;
    pushState();
  });
  void toolbarView.webContents.loadFile(runtime.toolbarHtmlPath).catch(() => {});

  const mainPage = createPageImpl({
    contents: siteView.webContents,
    visible: true,
  });

  const popups: Array<{ window: ElectronBrowserWindow; managed: ManagedPage }> = [];

  const updateOrigin = (url: string) => {
    const origin = originOf(url);
    if (!origin || origin === 'null') return;
    state = { ...state, origin };
    pushState();
  };

  siteView.webContents.on('did-navigate', (_event: unknown, url: string) => updateOrigin(url));
  siteView.webContents.on('did-navigate-in-page', (_event: unknown, url: string) => updateOrigin(url));

  if (allowPopups) {
    siteView.webContents.setWindowOpenHandler(({ url }) => {
      const openCount = popups.filter((entry) => !entry.window.isDestroyed()).length;
      if (openCount >= MAX_POPUPS) return { action: 'deny' };
      try {
        const parsed = new URL(url);
        if (
          parsed.protocol !== 'https:' ||
          parsed.username ||
          parsed.password ||
          parsed.port ||
          !hostAllowed(parsed.hostname, [...navigationDomains])
        ) {
          return { action: 'deny' };
        }
      } catch {
        return { action: 'deny' };
      }
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 520,
          height: 680,
          show: !runtime.background,
          focusable: !runtime.background,
          skipTaskbar: runtime.background,
          backgroundColor: '#111111',
          webPreferences: {
            session: ses,
            sandbox: true,
            contextIsolation: true,
            nodeIntegration: false,
            webSecurity: true,
            spellcheck: false,
          },
        },
      };
    });

    siteView.webContents.on('did-create-window', (childWindow: ElectronBrowserWindow, details: { url: string }) => {
      runtime.registerRole(childWindow.webContents, 'source-popup');
      childWindow.webContents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
      if (runtime.background) childWindow.webContents.setAudioMuted(true);
      const origin = originOf(details.url);
      if (origin) childWindow.setTitle(origin);
      childWindow.webContents.on('did-navigate', (_event: unknown, url: string) => {
        const nextOrigin = originOf(url);
        if (nextOrigin && !childWindow.isDestroyed()) childWindow.setTitle(nextOrigin);
      });

      const managed = createPageImpl({ contents: childWindow.webContents, visible: true });
      const entry = { window: childWindow, managed };
      popups.push(entry);
      childWindow.on('closed', () => {
        managed.markClosed();
        const idx = popups.indexOf(entry);
        if (idx >= 0) popups.splice(idx, 1);
      });
      void attachInterception(childWindow.webContents, managed).catch(() => {
        if (!childWindow.isDestroyed()) childWindow.destroy();
      });
    });
  } else {
    siteView.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  }

  const onDoneIpc = (event: { sender: unknown }) => {
    if (event.sender !== toolbarView.webContents) return;
    handlers.onDone();
  };
  const onCancelIpc = (event: { sender: unknown }) => {
    if (event.sender !== toolbarView.webContents) return;
    handlers.onCancel();
  };
  runtime.ipcMain.on('jfox-toolbar:done', onDoneIpc);
  runtime.ipcMain.on('jfox-toolbar:cancel', onCancelIpc);

  const close = () => {
    if (closed) return;
    closed = true;
    runtime.ipcMain.off('jfox-toolbar:done', onDoneIpc);
    runtime.ipcMain.off('jfox-toolbar:cancel', onCancelIpc);
    for (const popup of [...popups]) {
      popup.managed.markClosed();
      if (!popup.window.isDestroyed()) popup.window.destroy();
    }
    popups.length = 0;
    mainPage.markClosed();
    if (!win.isDestroyed()) win.destroy();
  };

  win.on('closed', () => {
    const wasClosed = closed;
    closed = true;
    runtime.ipcMain.off('jfox-toolbar:done', onDoneIpc);
    runtime.ipcMain.off('jfox-toolbar:cancel', onCancelIpc);
    for (const popup of [...popups]) {
      popup.managed.markClosed();
      if (!popup.window.isDestroyed()) popup.window.destroy();
    }
    popups.length = 0;
    mainPage.markClosed();
    if (!wasClosed) {
      handlers.onCancel();
      onWindowClosed();
    }
  });

  const handle: VisibleWindowHandle = {
    purpose,
    setState(patch) {
      state = { ...state, ...patch };
      pushState();
    },
    setHandlers(next) {
      handlers = next;
    },
    triggerDone() {
      handlers.onDone();
    },
    triggerCancel() {
      handlers.onCancel();
    },
    close,
    isClosed: () => closed || win.isDestroyed(),
  };

  runtime.onVisibleWindow?.(handle);

  return {
    mainPage,
    siteContents: siteView.webContents,
    activePage() {
      for (let idx = popups.length - 1; idx >= 0; idx--) {
        const entry = popups[idx]!;
        if (!entry.window.isDestroyed() && !entry.managed.page.isClosed()) return entry.managed.page;
      }
      return mainPage.page;
    },
    pages() {
      return [
        mainPage.page,
        ...popups.filter((entry) => !entry.window.isDestroyed() && !entry.managed.page.isClosed()).map((entry) => entry.managed.page),
      ];
    },
    handle,
    close,
  };
}

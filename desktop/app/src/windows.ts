// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// The windows of the shell and the rules every web page in this process lives under.
//
//   UI window     one BrowserWindow on the partition 'persist:jfox-ui' (sandbox and
//                 context isolation on, no Node, spellcheck off, no proxy). It loads
//                 http://127.0.0.1:<port>/ from the loopback application, so UI, API
//                 and media share one origin. Before each load the main process writes
//                 the per-launch gate cookie into this partition; no other partition
//                 and no other program has it.
//                 Black background, so nothing white flashes before the first paint.
//                 On macOS the title bar is hidden ('hiddenInset') and the window
//                 buttons float over the page's top left corner. The UI reserves a
//                 corner of WINDOW_CONTROLS (96 x 60 px) for them and marks where the
//                 window is dragged with -webkit-app-region (apps/ui, base.css);
//                 BUTTON_INSET (23, 23) centres the close button (r = 7 px) in the
//                 floating sidebar's 20 px rounded corner (inset 10 px), giving a
//                 uniform 13 px margin inside the sidebar's top, left, and arc.
//                 titleBarOverlay switches on the Window Controls Overlay API, which
//                 reports where the buttons really are (the in-app tests read it).
//                 On Windows the title bar is hidden too and the system draws its three
//                 buttons over the top right corner, CAPTION (138 x 40 px), which the UI
//                 keeps free the same way (--window-controls-end-w/-h). No menu bar there:
//                 its shortcuts work without it.
//                 Size and position are remembered in <userData>/window-state.json.
//   debug window  the developer debug page, on the same partition (development only).
//
// Rules for every webContents: navigation stays on the application's own origin, no new
// windows (a link of the UI window to a page of JFox's own repository opens in the system
// browser instead: external-links.ts), no <webview>, permissions denied except fullscreen for the UI origin, and a
// webContents that is not one of the windows created here is closed at once.
//
// Source pages, verification and login windows are not here; they arrive with the
// browser transport (milestones M6 and M7) on partitions of their own.
import { app, BrowserWindow, screen, session, shell, webContents, type Session, type WebContents } from 'electron';
import { projectAddress } from './external-links.js';
import { GATE_COOKIE } from './shell-hooks.js';
import { readWindowState, restoreWindowState, writeWindowState, type SizeLimits, type WindowState } from './window-state.js';

export const UI_PARTITION = 'persist:jfox-ui';

/** The corner the UI keeps free for the window buttons (apps/ui: --window-controls-w/-h). */
export const WINDOW_CONTROLS = Object.freeze({ width: 96, height: 60 });
/** The same for Windows, at the top right (apps/ui: --window-controls-end-w/-h). */
export const CAPTION = Object.freeze({ width: 138, height: 40 });
/** Concentric inside the floating sidebar (inset 10 px, radius 20 px) for 14 px buttons (r = 7 px). */
export const BUTTON_INSET = Object.freeze({ x: 23, y: 23 });

/**
 * Default and minimum size of the UI window. 1440 x 900 is the size the UI is designed
 * at. The minimum keeps the desktop layout: the UI switches to its phone layout (a tab
 * bar instead of the sidebar) below 860 px, which is meant for phones, not for a window.
 */
export const UI_WINDOW_SIZE: SizeLimits = Object.freeze({ defaultWidth: 1440, defaultHeight: 900, minWidth: 960, minHeight: 600 });

export type WindowRole = 'ui' | 'debug' | 'source-hidden' | 'source-visible' | 'source-popup' | 'verify-toolbar';

const roles = new WeakMap<WebContents, WindowRole>();
let expected: WindowRole | undefined;
let guardsInstalled = false;
let allowedOrigin = '';
const preparedSessions = new WeakSet<Session>();
const stateSavers = new WeakMap<BrowserWindow, () => void>();

const originOf = (address: string) => {
  try {
    return new URL(address).origin;
  } catch {
    return '';
  }
};

/** Which of the shell's windows a webContents is, if any. */
export const roleOf = (contents: WebContents) => roles.get(contents);

/** Registers a source or toolbar webContents synchronously so installGuards() keeps it. */
export function registerWebContentsRole(contents: WebContents, role: WindowRole): void {
  roles.set(contents, role);
}

let openInBrowser: (address: string) => void = (address) => {
  void shell.openExternal(address).catch((error: unknown) => console.error('link not opened:', (error as Error).message));
};
/** Tests only: receives the addresses instead of the system browser. */
export function setLinkOpener(opener: (address: string) => void): void {
  openInBrowser = opener;
}

/** Installs the process-wide rules. Call once, before the first window. */
export function installGuards(): void {
  if (guardsInstalled) return;
  guardsInstalled = true;
  app.on('web-contents-created', (_event, contents) => {
    contents.on('will-attach-webview', (event) => event.preventDefault());
    contents.setWindowOpenHandler(({ url }) => {
      const address = roles.get(contents) === 'ui' ? projectAddress(url) : null;
      if (address) openInBrowser(address);
      return { action: 'deny' };
    });
    const lock = (event: Electron.Event, address: string) => {
      const role = roles.get(contents);
      // Only the shell's own UI and debug windows are locked to the loopback origin.
      if ((role === 'ui' || role === 'debug') && originOf(address) !== allowedOrigin) event.preventDefault();
    };
    contents.on('will-navigate', lock);
    contents.on('will-redirect', lock);

    if (expected) {
      roles.set(contents, expected);
      expected = undefined;
      return;
    }
    // Not one of ours. Developer tools (development builds) are the one known exception;
    // their owner is only known a moment later.
    setImmediate(() => {
      if (contents.isDestroyed() || roles.has(contents)) return;
      const devTools = webContents.getAllWebContents().some((owner) => !owner.isDestroyed() && owner.devToolsWebContents === contents);
      if (devTools && !app.isPackaged) return;
      contents.close({ waitForBeforeUnload: false });
    });
  });
}

/**
 * Prepares the UI partition for this launch: permissions, no proxy, and the gate cookie
 * for the application's origin. Called before every load, also after a backend restart.
 */
export async function prepareUiSession(origin: string, gateSecret: string): Promise<Session> {
  allowedOrigin = origin;
  const ui = session.fromPartition(UI_PARTITION);
  if (!preparedSessions.has(ui)) {
    preparedSessions.add(ui);
    ui.setPermissionRequestHandler((_contents, permission, callback, details) => {
      callback(permission === 'fullscreen' && originOf(details.requestingUrl) === allowedOrigin);
    });
    ui.setPermissionCheckHandler((_contents, permission, requestingOrigin) => permission === 'fullscreen' && originOf(requestingOrigin) === allowedOrigin);
    ui.setDevicePermissionHandler(() => false);
    // The UI talks to 127.0.0.1 only. A system proxy must never see those requests.
    await ui.setProxy({ mode: 'direct' });
  }
  // A session cookie: Chromium keeps it in memory only, and every launch writes a new value.
  await ui.cookies.remove(origin, GATE_COOKIE);
  await ui.cookies.set({ url: origin, name: GATE_COOKIE, value: gateSecret, path: '/', httpOnly: true, sameSite: 'strict' });
  return ui;
}

export interface WindowOptions {
  origin: string;
  /** Tests: the window is created and loads, but is never shown and cannot take focus. */
  background: boolean;
  development: boolean;
}

function create(role: WindowRole, options: WindowOptions, extra: Electron.BrowserWindowConstructorOptions, preferences: Electron.WebPreferences): BrowserWindow {
  expected = role;
  const window = new BrowserWindow({
    show: false,
    backgroundColor: '#000000',
    ...(options.background ? { focusable: false, skipTaskbar: true } : {}),
    ...extra,
    webPreferences: {
      partition: UI_PARTITION,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      spellcheck: false,
      devTools: options.development,
      // A window that is never shown must still run its timers and its player (tests).
      backgroundThrottling: !options.background,
      ...preferences,
    },
  });
  expected = undefined;
  if (!roles.has(window.webContents)) roles.set(window.webContents, role);
  if (options.background) window.webContents.setAudioMuted(true);
  return window;
}

/** Keeps <userData>/window-state.json up to date while the window lives. */
function rememberState(window: BrowserWindow, file: string): void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const save = () => {
    timer = undefined;
    if (window.isDestroyed()) return;
    // The size and place of the window in its normal state, also while it is maximised,
    // minimised or in full screen; those two states are kept beside it.
    const normal = window.getNormalBounds();
    const state: WindowState = { x: normal.x, y: normal.y, width: normal.width, height: normal.height, maximized: window.isMaximized(), fullscreen: window.isFullScreen() };
    try {
      writeWindowState(file, state);
    } catch (error) {
      console.error('window state not saved:', (error as Error).message);
    }
  };
  const later = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(save, 400);
  };
  for (const event of ['resize', 'move', 'maximize', 'unmaximize', 'enter-full-screen', 'leave-full-screen'] as const) {
    window.on(event as 'resize', later);
  }
  const now = () => {
    if (timer) clearTimeout(timer);
    save();
  };
  stateSavers.set(window, now);
  window.on('close', now);
}

/**
 * Writes the window's state at once. destroy() (used at quit) emits no 'close', so the
 * shell calls this first; a pending save would otherwise be lost.
 */
export function flushWindowState(window: BrowserWindow): void {
  if (!window.isDestroyed()) stateSavers.get(window)?.();
}

export interface UiWindowOptions extends WindowOptions {
  /** The sandboxed preload that exposes window.jfoxDesktop. */
  preload: string;
  version: string;
  /** <userData>/window-state.json */
  stateFile: string;
}

/** The UI window, at its remembered size and place. Shown once it has painted (not in tests). */
export function createUiWindow(options: UiWindowOptions): BrowserWindow {
  const workAreas = screen.getAllDisplays().map((display) => display.workArea);
  const state = restoreWindowState(readWindowState(options.stateFile), UI_WINDOW_SIZE, workAreas);
  const mac = process.platform === 'darwin';
  const window = create(
    'ui',
    options,
    {
      width: state.width,
      height: state.height,
      ...(state.x !== undefined && state.y !== undefined ? { x: state.x, y: state.y } : { center: true }),
      minWidth: UI_WINDOW_SIZE.minWidth,
      minHeight: UI_WINDOW_SIZE.minHeight,
      title: 'JFox',
      fullscreenable: true,
      // The page draws its own title bar and keeps the top left corner free for the window buttons.
      ...(mac ? { titleBarStyle: 'hiddenInset' as const, trafficLightPosition: { ...BUTTON_INSET }, titleBarOverlay: true } : {}),
      ...(process.platform === 'win32' ? { titleBarStyle: 'hidden' as const, titleBarOverlay: { color: '#00000000', symbolColor: '#ffffff', height: CAPTION.height } } : {}),
    },
    { preload: options.preload, additionalArguments: ['--jfox-version=' + options.version] },
  );
  if (process.platform === 'win32') window.setMenuBarVisibility(false);
  rememberState(window, options.stateFile);
  if (!options.background) {
    window.once('ready-to-show', () => {
      if (state.fullscreen) window.setFullScreen(true);
      else if (state.maximized) window.maximize();
      window.show();
    });
  }
  return window;
}

/** The developer debug page: a plain window, no preload. */
export function createDebugWindow(options: WindowOptions): BrowserWindow {
  const window = create('debug', options, { width: 1180, height: 900, minWidth: 720, minHeight: 480, title: 'JFox debug' }, {});
  if (!options.background) window.once('ready-to-show', () => window.show());
  return window;
}

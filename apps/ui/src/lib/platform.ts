/**
 * What the desktop shell (Electron) exposes to the page from its preload as
 * `window.jfoxDesktop`. Its presence is how the interface knows it runs
 * inside the app's own window and not in a browser.
 */
export interface DesktopBridge {
  /** Name of the shell: `electron`. */
  readonly shell: string;
  /** Node's `process.platform` there: `darwin`, `win32`, `linux`. */
  readonly platform: string;
  /** Version of the desktop app. */
  readonly version: string;
  /**
   * The backend's plan also names one event: the user has finished (or
   * closed) the window in which a source's own verification page was shown.
   * Not part of the agreed three fields, so it may be missing: check first.
   */
  readonly onVerificationDone?: (callback: () => void) => unknown;
}

declare global {
  interface Window {
    jfoxDesktop?: DesktopBridge;
  }
}

/** Reads an untrusted `window.jfoxDesktop`; `null` when it is not the bridge. */
export function readDesktopBridge(value: unknown): DesktopBridge | null {
  if (typeof value !== 'object' || value === null) return null;
  const { shell, platform, version } = value as Record<string, unknown>;
  if (typeof shell !== 'string' || shell === '') return null;
  const { onVerificationDone } = value as { onVerificationDone?: unknown };
  return {
    shell,
    platform: typeof platform === 'string' ? platform : '',
    version: typeof version === 'string' ? version : '',
    ...(typeof onVerificationDone === 'function'
      ? { onVerificationDone: onVerificationDone as DesktopBridge['onVerificationDone'] }
      : {}),
  };
}

/** The desktop shell this page runs in, or `null` in a browser (a phone, a development tab). */
export function desktopShell(): DesktopBridge | null {
  return typeof window === 'undefined' ? null : readDesktopBridge(window.jfoxDesktop);
}

/** True inside the desktop shell, where the page draws the window's title bar itself. */
export function isDesktopShell(): boolean {
  return desktopShell() !== null;
}

/**
 * Whether a window fills its screen. In macOS full screen the window buttons
 * are gone, so nothing has to stay clear of them. A window that leaves any
 * part of the screen to the system (a menu bar, a camera housing) counts as
 * not full screen, which only keeps the room reserved.
 */
export function isWindowFullscreen(
  view: { readonly innerWidth: number; readonly innerHeight: number },
  screen: { readonly width: number; readonly height: number },
): boolean {
  return view.innerWidth >= screen.width && view.innerHeight >= screen.height;
}

/**
 * Tells the style sheets about the shell: `data-shell="desktop"` and
 * `data-platform` on the root element, and `data-window="fullscreen"` while
 * the window fills the screen. tokens.css turns these into the room the
 * window buttons need (`--window-controls-w/-h`); base.css into where the
 * window can be dragged (`.window-drag`). Returns the function that stops
 * following the window.
 */
export function installDesktopShell(bridge: DesktopBridge, target: Window = window): () => void {
  const root = target.document.documentElement;
  root.dataset.shell = 'desktop';
  if (bridge.platform) root.dataset.platform = bridge.platform;
  const follow = () => {
    if (isWindowFullscreen(target, target.screen)) root.dataset.window = 'fullscreen';
    else delete root.dataset.window;
  };
  follow();
  target.addEventListener('resize', follow);
  return () => target.removeEventListener('resize', follow);
}

export function isApplePlatform(): boolean {
  const desktop = desktopShell();
  if (desktop?.platform) return desktop.platform === 'darwin';
  if (typeof navigator === 'undefined') return false;
  return /Mac|iPhone|iPad|iPod/.test(navigator.platform || navigator.userAgent);
}

/** Runtime configuration for the foundation. */
export const config = {
  /** How fast the simulated playback clock runs. 1 is real time. */
  demoClockSpeed: 20,
  /** Passcode of the `?lock=1` preview. A test value for the mock; it protects nothing. */
  previewPasscode: '2580',
} as const;

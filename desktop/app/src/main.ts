// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// Entry of the Electron main process.
//
// The main process hosts the whole backend in-process, as upstream's single API process
// does (plan, "processes"). Its own code reaches the internet only through Node's pinned
// https path inside the vendored source-host; Electron's net module is not used here.
//
// Note on ES modules in Electron: 'ready' is not emitted before this module has finished
// evaluating, so nothing here may await app.whenReady() at the top level. Everything that
// must precede 'ready' (switches, the userData path) is plain synchronous code below.
import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { app, dialog, nativeImage } from 'electron';
import { extractDeepLinkFromArgv } from './deep-link.js';
import { readLaunchOptions, type LaunchOptions } from './options.js';
import { Shell } from './shell.js';
import { StartupError } from './startup-error.js';

app.setName('JFox');
// Windows: the taskbar puts the window and the installed shortcut (the installer's appId) under one button.
if (process.platform === 'win32') app.setAppUserModelId('local.jfox.desktop');

function start(options: LaunchOptions): void {
  // A development build never shares a profile with an installed JFox.
  let throwAway: string | undefined;
  if (options.userData) {
    app.setPath('userData', resolve(options.userData));
  } else if (options.mock) {
    // The mock plugin must never end up in a real data directory.
    throwAway = realpathSync(mkdtempSync(join(tmpdir(), 'jfox-app-mock-')));
    app.setPath('userData', throwAway);
  } else if (options.development) {
    app.setPath('userData', join(app.getPath('appData'), 'JFox-dev'));
  }

  // App-wide Chromium switches (plan, browser_transport 3). No QUIC, and Chromium never
  // resolves a host name by itself: the UI partition, which has no proxy, can reach
  // 127.0.0.1 and nothing else. Source pages (milestone M6) will reach their hosts through
  // the pinning tunnel, which resolves and checks names in Node.
  app.commandLine.appendSwitch('disable-quic');
  app.commandLine.appendSwitch('host-resolver-rules', 'MAP * ~NOTFOUND, EXCLUDE 127.0.0.1');

  if (options.background) {
    // Tests: no Dock icon, never activated, windows stay hidden.
    try {
      app.setActivationPolicy?.('prohibited');
      app.dock?.hide();
    } catch {}
  }

  if (!app.requestSingleInstanceLock()) {
    console.error('JFox is already running with this profile.');
    app.exit(0);
    return;
  }

  let shell: Shell | undefined;
  let leaving = false;
  let initialDeepLink = !options.background && !options.test ? extractDeepLinkFromArgv(process.argv) : null;
  const leave = (code: number) => {
    if (leaving) return;
    leaving = true;
    const finish = () => {
      if (throwAway) rmSync(throwAway, { recursive: true, force: true, maxRetries: 3 });
      if (!options.packaged && options.devProxyFile) rmSync(options.devProxyFile, { force: true });
      app.exit(code);
    };
    // Stops the server, every plugin runner, the database and, in mock mode, the mock.
    (shell ? shell.shutdown() : Promise.resolve()).catch((error) => console.error('shutdown:', error)).finally(finish);
  };

  app.on('before-quit', (event) => {
    if (leaving) return;
    event.preventDefault();
    leave(0);
  });
  app.on('window-all-closed', () => {
    if (options.background) return;
    // macOS keeps an app without windows in the Dock; 'activate' brings the window back.
    if (process.platform !== 'darwin') app.quit();
  });
  app.on('activate', () => {
    if (shell?.backend && !shell.ui && !leaving) void shell.showUi().catch((error) => console.error('window:', error));
  });
  app.on('second-instance', (_event, argv) => {
    const window = shell?.ui;
    if (window && !window.isDestroyed()) {
      if (window.isMinimized()) window.restore();
      window.show();
      window.focus();
    }
    if (!options.background && !options.test) {
      const link = extractDeepLinkFromArgv(argv);
      if (link && shell) void shell.openDeepLink(link).catch((error) => console.error('deep-link:', error));
    }
  });
  if (!options.background && !options.test) {
    app.on('open-url', (event, url) => {
      event.preventDefault();
      if (shell?.backend) void shell.openDeepLink(url).catch((error) => console.error('deep-link:', error));
      else initialDeepLink = url;
    });
  }
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => leave(0));

  void app.whenReady().then(async () => {
    if (!options.packaged && !options.background && process.platform === 'darwin') {
      try {
        const iconPath = fileURLToPath(new URL('../resources/icon.png', import.meta.url));
        if (existsSync(iconPath)) {
          const dockIcon = nativeImage.createFromPath(iconPath);
          if (!dockIcon.isEmpty()) app.dock?.setIcon(dockIcon);
        }
      } catch {}
    }
    if (options.packaged && !options.background && !options.test) {
      try {
        app.setAsDefaultProtocolClient('jfox');
      } catch {}
    }
    shell = new Shell(options);
    try {
      await shell.boot();
    } catch (error) {
      const code = error instanceof StartupError ? error.code : 'STARTUP_FAILED';
      const message = error instanceof Error ? error.message : String(error);
      // One line with a stable code for scripts and logs; the details follow for developers.
      console.error('JFOX_STARTUP_FAILED ' + code + ': ' + message);
      if (!(error instanceof StartupError)) console.error(error);
      if (!options.background) dialog.showErrorBox('JFox cannot start', message + '\n\n(' + code + ')');
      leave(1);
      return;
    }
    console.log('JFOX_APP_READY ' + JSON.stringify({ origin: shell.backend?.origin, pid: process.pid, userData: shell.paths.userData }));
    if (initialDeepLink) {
      const pending = initialDeepLink;
      initialDeepLink = null;
      void shell.openDeepLink(pending).catch((error) => console.error('deep-link:', error));
    }
    if (!options.packaged && options.devProxyFile && shell.backend) {
      writeFileSync(options.devProxyFile, JSON.stringify({ origin: shell.backend.origin, gateSecret: shell.gateSecret }), { mode: 0o600 });
    }
    if (shell.mock) console.log('mock source: add the repository ' + shell.mock.repositoryUrl + ' on the debug page');

    if (options.test) {
      // Development only; see harness.ts.
      let code = 1;
      try {
        const { runHarness } = await import('./harness.js');
        code = await runHarness(shell, options.test);
      } catch (error) {
        console.error('JFOX_HARNESS_FAILED', error);
      }
      leave(code);
    }
  });
}

process.on('unhandledRejection', (reason) => {
  console.error('unhandled rejection:', reason);
});

try {
  start(readLaunchOptions(process.argv, process.env, app.isPackaged));
} catch (error) {
  console.error('JFOX_STARTUP_FAILED ' + ((error as { code?: string }).code ?? 'STARTUP_FAILED') + ': ' + (error instanceof Error ? error.message : String(error)));
  app.exit(2);
}

// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// The desktop shell: what happens between "Electron is ready" and "the UI window shows
// the app", and the reverse at quit.
//
// Boot order (each step must pass before the next starts):
//   1. runner-lock   the runner closure on disk equals RUNNER.lock.json
//   2. self-tests    node:sqlite; this binary as sandboxed plugin runner
//   3. settings      <userData>/config.json: the persisted loopback port
//   4. backend       the headless core behind the shell's hooks, on that port
//   5. self-test     the volume key
//   6. UI window     gate cookie into 'persist:jfox-ui', then load http://127.0.0.1:<port>/
//                    at the remembered size and place (<userData>/window-state.json)
//
// Nothing here contacts any site. The first network request of a launch is the first
// source request the user causes, or, in a packaged app and at most once a day, the look
// for a newer version of JFox (jfox/update.ts), which the user can turn off.
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { app, BaseWindow, BrowserWindow, ipcMain, Menu, session, WebContentsView, type MenuItemConstructorOptions, type WebContents } from 'electron';
import {
  BrowserNetworkExecutor,
  configureElectron,
  PolicyBrowserExecutor,
  type ElectronRuntime,
  type HiddenPagePolicy,
} from '@hentai-park/browser-worker';
import { CoreConfigError, CoreVolumeError, PLUGIN_COMPATIBILITY_VERSION, type NetworkSettings } from '../../packages/core/dist/index.js';
import { BackendError, startBackend, type Backend } from './backend.js';
import { StoreError } from './jfox/store.js';
import { EventLoopMonitor } from './debug-routes.js';
import type { DevMock } from './dev-mock.js';
import type { LaunchOptions } from './options.js';
import { keySelfTest, runnerLockSelfTest, runnerSelfTest, sqliteSelfTest, type SelfTestResult } from './self-test.js';
import { parseDeepLink } from './deep-link.js';
import { loadSettings, saveSettings, SettingsError, type ShellSettings } from './settings.js';
import { VerificationCoordinator } from './verification.js';
import { createDebugWindow, createUiWindow, flushWindowState, installGuards, prepareUiSession, registerWebContentsRole } from './windows.js';

/** Startup cannot continue. `code` is stable and safe to show; `message` says what to do. */
export class StartupError extends Error {
  constructor(
    readonly code: string,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'StartupError';
  }
}

/**
 * desktop/app, whether this file runs from src/ or dist/. In the packaged app it is
 * <Resources>/app.asar/jfox/app: scripts/build-release.mjs stages desktop/'s relative
 * layout (app/, packages/core/, backend/<host packages>/, node_modules/) at app.asar/jfox.
 */
const appRoot = fileURLToPath(new URL('../', import.meta.url)).replace(/[\\/]$/, '');
/** desktop/ in development; app.asar/jfox in the packaged app. */
const desktopRoot = dirname(appRoot);

export interface ShellPaths {
  appRoot: string;
  userData: string;
  config: string;
  /** Size and place of the UI window. */
  windowState: string;
  /** Upstream's data directory. */
  data: string;
  /** JFox's own database (title index, source health, app lock). */
  jfoxDatabase: string;
  /** The volume key, outside the data directory. */
  keys: string;
  /** The runner closure and the lock that describes it. */
  backendRoot: string;
  runnerLock: string;
  /** The UI build of the other team. May be missing. */
  uiDir: string;
  shellDir: string;
  hlsDir: string | undefined;
  preload: string;
  selfTestPlugin: string;
}

export interface BackendOverrides {
  dataDir?: string;
  keyDir?: string;
  network?: NetworkSettings;
}

export class Shell {
  readonly eventLoop = new EventLoopMonitor();
  readonly verifier = new VerificationCoordinator();
  readonly selfTests: SelfTestResult[] = [];
  /** Per-launch secrets. They exist in this process's memory and, the first one, in the UI partition's cookie. */
  readonly gateSecret = randomBytes(32).toString('base64url');
  readonly internalSecret = randomBytes(32).toString('base64url');
  readonly paths: ShellPaths;
  settings: ShellSettings | undefined;
  settingsCreated = false;
  backend: Backend | undefined;
  ui: BrowserWindow | undefined;
  debugWindow: BrowserWindow | undefined;
  mock: DevMock | undefined;
  private hiddenPagePolicy: HiddenPagePolicy = 'after-human';
  private network: NetworkSettings | undefined;
  private networkLabel: 'direct' | 'proxy from the command line' | 'proxy from config.json' | 'mock source' = 'direct';
  private pendingDeepLink: string | undefined;
  private closing: Promise<void> | undefined;

  constructor(readonly options: LaunchOptions) {
    const userData = app.getPath('userData');
    // The UI plays HLS with hls.js in every build. Packaged: the two files and their
    // licence at app.asar/jfox/vendor/hls (scripts/build-release.mjs); the package itself
    // stays out of the archive. Development: the hls.js package of app/.
    let hlsDir: string | undefined;
    if (options.packaged) hlsDir = join(desktopRoot, 'vendor', 'hls');
    else {
      try {
        hlsDir = join(dirname(createRequire(import.meta.url).resolve('hls.js/package.json')), 'dist');
      } catch {
        hlsDir = undefined;
      }
    }
    this.paths = {
      appRoot,
      userData,
      config: join(userData, 'config.json'),
      windowState: join(userData, 'window-state.json'),
      data: join(userData, 'data'),
      jfoxDatabase: join(userData, 'jfox.sqlite'),
      keys: join(userData, 'keys'),
      // Packaged: the runner closure is real files in <Resources>/runner (the child's
      // --allow-fs-read list needs real paths); the lock that describes it is inside
      // app.asar, covered by ASAR integrity.
      backendRoot: options.test?.backendRoot ?? (options.packaged ? join(process.resourcesPath, 'runner') : join(desktopRoot, 'backend')),
      runnerLock: options.test?.runnerLock ?? join(appRoot, 'RUNNER.lock.json'),
      // Packaged: the release build of the UI, inside app.asar at jfox/ui.
      uiDir: options.packaged ? join(desktopRoot, 'ui') : join(desktopRoot, '..', 'apps', 'ui', 'dist'),
      shellDir: join(appRoot, 'static'),
      hlsDir,
      preload: join(appRoot, 'preload', 'ui-preload.cjs'),
      selfTestPlugin: join(appRoot, 'resources', 'selftest-plugin.js'),
    };
  }

  get background(): boolean {
    return this.options.background;
  }

  /** Tests only: switches the hidden-page policy at run time. */
  setHiddenPagePolicy(policy: HiddenPagePolicy): void {
    this.hiddenPagePolicy = policy;
  }

  private configureBrowserTransport(): void {
    const runtime: ElectronRuntime = {
      BrowserWindow: BrowserWindow as unknown as ElectronRuntime['BrowserWindow'],
      BaseWindow: BaseWindow as unknown as ElectronRuntime['BaseWindow'],
      WebContentsView: WebContentsView as unknown as ElectronRuntime['WebContentsView'],
      session: session as unknown as ElectronRuntime['session'],
      ipcMain: ipcMain as unknown as ElectronRuntime['ipcMain'],
      registerRole: (contents, role) => registerWebContentsRole(contents as unknown as WebContents, role),
      background: this.background,
      toolbarHtmlPath: join(this.paths.shellDir, 'verify-toolbar.html'),
      toolbarPreloadPath: join(this.paths.appRoot, 'preload', 'verify-toolbar-preload.cjs'),
      mockCaCertPem: this.mock?.caCertPem,
      extraWidgetHosts: this.mock ? ['widget.jfox-mock.test'] : undefined,
      onVisibleWindow: (handle) => this.verifier.attachWindow(handle),
    };
    configureElectron(runtime);
  }

  private record(result: SelfTestResult): void {
    const at = this.selfTests.findIndex((item) => item.name === result.name);
    if (at >= 0) this.selfTests[at] = result;
    else this.selfTests.push(result);
    console.log('self-test ' + result.name.padEnd(11) + (result.ok ? ' PASS  ' : ' FAIL  ') + result.detail + ' (' + result.ms + ' ms)');
    if (!result.ok) throw new StartupError(result.code ?? 'SELF_TEST_FAILED', 'Self-test "' + result.name + '" failed: ' + result.detail);
  }

  async boot(): Promise<void> {
    installGuards();

    // 1 and 2. Before any plugin runner can start and before user data is opened.
    if (!existsSync(join(this.paths.backendRoot, 'apps/source-runner/dist/index.js'))) {
      throw new StartupError('BACKEND_NOT_BUILT', 'The backend is not built. Run `pnpm build:backend` in desktop/.');
    }
    const lock = await runnerLockSelfTest(this.paths.backendRoot, this.paths.runnerLock);
    if (!lock.ok && lock.code === 'RUNNER_LOCK_MISSING' && !this.options.packaged) lock.detail += ' (run `pnpm build:backend`, or `pnpm runner:lock` after checking the build)';
    this.record(lock);
    this.record(await sqliteSelfTest(join(this.paths.userData, 'self-test')));
    this.record(await runnerSelfTest(this.paths.backendRoot, this.paths.selfTestPlugin, join(this.paths.userData, 'self-test')));

    // 3. The port.
    try {
      const loaded = await loadSettings(this.paths.config);
      this.settings = loaded.settings;
      this.settingsCreated = loaded.created;
    } catch (error) {
      if (error instanceof SettingsError) throw new StartupError(error.code, error.message + '. Fix or remove ' + this.paths.config + '.', { cause: error });
      throw error;
    }

    // Where source requests go. Nothing is read from the environment.
    if (this.options.mock) {
      // Development only; see dev-mock.ts.
      const { startDevMock } = await import('./dev-mock.js');
      this.mock = await startDevMock(desktopRoot);
      this.network = { proxyUrl: this.mock.proxyUrl };
      this.networkLabel = 'mock source';
    } else if (this.options.proxyUrl) {
      this.network = { proxyUrl: this.options.proxyUrl };
      this.networkLabel = 'proxy from the command line';
    } else if (this.settings.network?.proxyUrl) {
      this.network = { proxyUrl: this.settings.network.proxyUrl };
      this.networkLabel = 'proxy from config.json';
    }

    // 4 and 5.
    this.configureBrowserTransport();
    await this.startBackend();
    this.record(await keySelfTest(this.paths.data, this.paths.keys));

    // 6.
    if (!this.background && !this.options.noUi) this.installMenu();
    if (!this.options.noUi) await this.showUi();
    if (this.options.openDebugPage || this.options.mock) await this.showDebug();
  }

  /** Starts the backend on the persisted port. Tests pass other directories and another network. */
  async startBackend(overrides: BackendOverrides = {}): Promise<Backend> {
    if (!this.settings) throw new Error('settings are not loaded');
    if (this.backend) throw new Error('the backend is already running');
    try {
      this.backend = await startBackend({
        dataDir: overrides.dataDir ?? this.paths.data,
        keyDir: overrides.keyDir ?? this.paths.keys,
        // A test's own data directory gets a JFox database of its own beside it.
        jfoxDatabase: overrides.dataDir ? join(dirname(overrides.dataDir), 'jfox.sqlite') : this.paths.jfoxDatabase,
        network: overrides.network ?? this.network,
        backendRoot: this.paths.backendRoot,
        port: this.settings.port,
        gateSecret: this.gateSecret,
        internalSecret: this.internalSecret,
        files: { uiDir: this.paths.uiDir, shellDir: this.paths.shellDir, hlsDir: this.paths.hlsDir, debug: this.options.development },
        debug: this.options.development,
        debugInfo: () => this.facts(),
        eventLoop: this.eventLoop,
        capabilities: { browserSources: true, verificationWindow: true, subtitles: true },
        verifier: this.verifier,
        networkControl: {
          activeProxyUrl: this.options.mock ? (this.settings?.network?.proxyUrl ?? null) : (this.network?.proxyUrl ?? null),
          readSavedProxy: async () => (await loadSettings(this.paths.config)).settings.network?.proxyUrl ?? null,
          saveProxy: async (proxyUrl) => {
            const loaded = await loadSettings(this.paths.config);
            const next: ShellSettings = proxyUrl ? { port: loaded.settings.port, network: { proxyUrl } } : { port: loaded.settings.port };
            await saveSettings(this.paths.config, next);
            this.settings = next;
            return proxyUrl;
          },
          canRestart: !this.background && !this.options.test && !this.options.mock,
          restart: () => {
            setTimeout(() => {
              app.relaunch();
              app.quit();
            }, 150);
          },
        },
        // Only the app as it is given to people looks for a newer version by itself.
        update: { current: app.getVersion(), scheduled: this.options.packaged && !this.background && !this.options.test },
        attachBrowserExecutor: (core, jfox) => {
          const inner = new BrowserNetworkExecutor({
            adultConfirmed: () => {
              const row = core.db.db.prepare("SELECT value_json FROM app_settings WHERE key='ageConfirmed'").get() as { value_json?: string } | undefined;
              return row?.value_json ? JSON.parse(String(row.value_json)) === true : false;
            },
          });
          core.host.setBrowserExecutor(
            new PolicyBrowserExecutor({
              inner,
              policy: () => this.hiddenPagePolicy,
              isHumanVerified: (source, sha256) => jfox.isHumanVerified(source, sha256),
              sha256Of: (source) => core.host.registry.get(source)?.sha256,
            }),
          );
        },
      });
    } catch (error) {
      if (error instanceof BackendError) throw new StartupError(error.code, error.message + '. Close the other program and start JFox again.', { cause: error });
      if (error instanceof CoreVolumeError) throw new StartupError(error.code, 'The data in ' + this.paths.data + ' cannot be opened (' + error.code + ').', { cause: error });
      if (error instanceof CoreConfigError) throw new StartupError(error.code, error.message, { cause: error });
      if (error instanceof StoreError) throw new StartupError(error.code, error.message + '. Use the JFox version that wrote it.', { cause: error });
      throw error;
    }
    return this.backend;
  }

  async stopBackend(): Promise<void> {
    const backend = this.backend;
    this.backend = undefined;
    await backend?.stop();
  }

  /** Writes the gate cookie and (re)loads the UI window. */
  async showUi(): Promise<BrowserWindow> {
    const backend = this.backend;
    if (!backend) throw new Error('the backend is not running');
    await prepareUiSession(backend.origin, this.gateSecret);
    if (!this.ui || this.ui.isDestroyed()) {
      this.ui = createUiWindow({
        origin: backend.origin,
        background: this.background,
        development: this.options.development,
        preload: this.paths.preload,
        version: app.getVersion(),
        stateFile: this.paths.windowState,
      });
      this.ui.on('closed', () => (this.ui = undefined));
    }
    const hash = this.pendingDeepLink ?? '';
    this.pendingDeepLink = undefined;
    await this.ui.loadURL(backend.origin + '/' + hash);
    return this.ui;
  }

  /** Opens a jfox:// deep link safely by routing to Sources with the inspection preview. */
  async openDeepLink(rawUrl: string): Promise<void> {
    const parsed = parseDeepLink(rawUrl);
    if (!parsed) return;
    const hash = '#/sources?add=' + encodeURIComponent(parsed.url);
    if (!this.backend || !this.ui || this.ui.isDestroyed()) {
      this.pendingDeepLink = hash;
      if (this.backend && !this.background && !this.options.noUi) {
        await this.showUi();
      }
      return;
    }
    if (this.ui.isMinimized()) this.ui.restore();
    this.ui.show();
    this.ui.focus();
    await this.ui.loadURL(this.backend.origin + '/' + hash);
  }

  /** Opens the developer debug page (development builds only). `search` is its query string. */
  async showDebug(search = ''): Promise<BrowserWindow> {
    const backend = this.backend;
    if (!backend) throw new Error('the backend is not running');
    if (!this.options.development) throw new Error('the debug page is not part of this build');
    await prepareUiSession(backend.origin, this.gateSecret);
    if (!this.debugWindow || this.debugWindow.isDestroyed()) {
      this.debugWindow = createDebugWindow({ origin: backend.origin, background: this.background, development: true });
      this.debugWindow.on('closed', () => (this.debugWindow = undefined));
    }
    await this.debugWindow.loadURL(backend.origin + '/__jfox/debug/' + search);
    if (!this.background) this.debugWindow.focus();
    return this.debugWindow;
  }

  /** Facts for the log, the debug page and the boot check. No secret is in here. */
  async facts(): Promise<Record<string, unknown>> {
    const backend = this.backend;
    return {
      app: { name: app.getName(), version: app.getVersion(), packaged: this.options.packaged },
      versions: { electron: process.versions.electron, chrome: process.versions.chrome, node: process.versions.node },
      origin: backend?.origin,
      port: this.settings?.port,
      portChosenNow: this.settingsCreated,
      compatibilityVersion: PLUGIN_COMPATIBILITY_VERSION,
      userAgent: backend?.core.userAgent,
      network: this.networkLabel,
      ui: backend ? await backend.files.uiState() : undefined,
      userData: this.paths.userData,
      selfTests: this.selfTests,
      mock: this.mock ? { repositoryUrl: this.mock.repositoryUrl } : undefined,
    };
  }

  private installMenu(): void {
    const template: MenuItemConstructorOptions[] = [
      ...(process.platform === 'darwin' ? [{ role: 'appMenu' as const }] : []),
      { role: 'editMenu' },
      { role: 'viewMenu' },
      { role: 'windowMenu' },
    ];
    if (this.options.development) {
      template.push({
        label: 'Develop',
        submenu: [
          { label: 'Debug Page', accelerator: 'CmdOrCtrl+Shift+D', click: () => void this.showDebug().catch((error) => console.error('debug page:', error)) },
          { label: 'Reload Interface', click: () => void this.showUi().catch((error) => console.error('reload:', error)) },
        ],
      });
    }
    Menu.setApplicationMenu(Menu.buildFromTemplate(template));
  }

  /** Stops everything this process started. Safe to call more than once. */
  shutdown(): Promise<void> {
    this.closing ??= (async () => {
      if (this.ui && !this.ui.isDestroyed()) flushWindowState(this.ui);
      for (const window of [this.debugWindow, this.ui]) {
        if (window && !window.isDestroyed()) window.destroy();
      }
      try {
        this.verifier.closeAll();
        await this.stopBackend();
      } finally {
        configureElectron(undefined);
        try {
          await this.mock?.close();
        } finally {
          this.eventLoop.stop();
        }
      }
    })();
    return this.closing;
  }
}

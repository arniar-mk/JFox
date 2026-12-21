'use strict';

// The owner probe (plan milestone M0-O): a plain Electron window with an address bar.
//
// What this file must never do, by the project's hard rules:
//   - send input of any kind to a site, or run or insert script or style in a site page;
//   - attach a protocol client to a site page;
//   - cancel, redirect or rewrite a request or a response;
//   - load a site address the owner did not type or click.
// The site view therefore has no preload, and the request observer below uses only the
// listener-only events of webRequest (the ones that take no callback and cannot change anything).
// scripts/check-rules.mjs fails the test run if these lines are crossed.

const fs = require('node:fs');
const path = require('node:path');
const { app, BaseWindow, Menu, WebContentsView, dialog, ipcMain, session } = require('electron');

const { Recorder, OUTCOMES } = require('./recorder');
const {
  makeWidgetMatcher,
  normaliseAddress,
  parseProxy,
  chromeFormatUserAgent,
  isUserAction,
} = require('./rules');
const { buildExport, viewRows } = require('./export');
const { loadStore, saveStore } = require('./store');
const pkg = require('../package.json');

// No "persist:" prefix: Chromium keeps these sessions in memory and drops them when the tool quits.
const SITE_PARTITION = 'owner-probe-site';
const UI_PARTITION = 'owner-probe-ui';
const WINDOW_TITLE = 'JFox 站点探测';

function isHttp(url) {
  return /^https?:\/\//i.test(String(url));
}

function lowerCaseHeaders(headers = {}) {
  const result = {};
  for (const [name, value] of Object.entries(headers)) {
    result[name.toLowerCase()] = Array.isArray(value) ? value.join(', ') : String(value);
  }
  return result;
}

function fileStamp(date = new Date()) {
  const pad = (number) => String(number).padStart(2, '0');
  return (
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-` +
    `${pad(date.getHours())}${pad(date.getMinutes())}`
  );
}

/**
 * Builds the window. Call after app 'ready'.
 *
 * @param {object} [options]
 * @param {'active'|'inactive'|'hidden'} [options.show] how the window appears (tests use 'hidden')
 * @param {string[]} [options.extraWidgetHosts] test harness only: a fictional widget host name
 * @param {boolean} [options.hidePageOpenedWindows] test harness only: windows opened by a page stay hidden
 * @param {() => Promise<string|null>} [options.chooseExportPath] test harness only: replaces the save panel
 * @param {(question: {message: string, detail?: string}) => Promise<boolean>} [options.confirm] test harness only
 */
async function createProbe(options = {}) {
  const show = options.show ?? 'active';
  const storeFile = path.join(app.getPath('userData'), 'records.json');
  const stored = loadStore(storeFile);
  const run = stored.runs + 1;

  // ---- records: kept in memory, mirrored to one local file ----
  let saveTimer = null;
  let unsaved = false;
  let stateTimer = null;
  let closed = false;

  const recorder = new Recorder({
    isWidgetUrl: makeWidgetMatcher(options.extraWidgetHosts ?? []),
    run,
    records: stored.records,
    onChange: () => {
      unsaved = true;
      if (!saveTimer) saveTimer = setTimeout(flushSave, 250);
      pushState();
    },
  });

  /** Writes the records file if something changed. A start without a visit writes nothing. */
  function flushSave() {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = null;
    if (!unsaved) return;
    unsaved = false;
    const records = recorder.snapshot();
    const usedThisRun = records.some((record) => record.run === run);
    try {
      saveStore(storeFile, { runs: usedThisRun ? run : stored.runs, records });
    } catch (error) {
      console.error('[owner-probe] could not save records:', error.message);
    }
  }

  // ---- the site session: in memory, nothing granted ----
  const siteSession = session.fromPartition(SITE_PARTITION);
  // Electron grants every permission request unless told otherwise. A site must not get the
  // camera, the location or notifications because the owner opened it; JFox will deny them too.
  siteSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  siteSession.setPermissionCheckHandler(() => false);

  const userAgents = Object.freeze({
    electron: siteSession.getUserAgent(),
    chrome: chromeFormatUserAgent(process.platform, process.versions.chrome),
  });
  let uaMode = 'electron';
  let network = { mode: 'system', proxy: '' };
  let recordHosts = false;

  // ---- window: our own toolbar page below, the site view on top of its empty slot ----
  const win = new BaseWindow({
    width: 1320,
    height: 900,
    minWidth: 1000,
    minHeight: 640,
    show: false,
    title: WINDOW_TITLE,
  });

  const uiView = new WebContentsView({
    webPreferences: {
      preload: path.join(__dirname, 'ui', 'preload.js'),
      partition: UI_PARTITION,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });
  // The site view: Electron's own defaults spelled out, and nothing added to the page.
  const siteView = new WebContentsView({
    webPreferences: {
      partition: SITE_PARTITION,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  win.contentView.addChildView(uiView);
  win.contentView.addChildView(siteView);
  siteView.setVisible(false); // nothing is loaded until the owner enters an address

  const ui = uiView.webContents;
  const site = siteView.webContents;
  ui.on('will-navigate', (event) => event.preventDefault());
  ui.setWindowOpenHandler(() => ({ action: 'deny' }));

  let slot = null;
  function layout() {
    if (win.isDestroyed()) return;
    const { width, height } = win.getContentBounds();
    uiView.setBounds({ x: 0, y: 0, width, height });
    if (!slot) return;
    const x = Math.max(0, Math.min(Math.round(slot.x), width));
    const y = Math.max(0, Math.min(Math.round(slot.y), height));
    siteView.setBounds({
      x,
      y,
      width: Math.max(0, Math.min(Math.round(slot.width), width - x)),
      height: Math.max(0, Math.min(Math.round(slot.height), height - y)),
    });
  }
  win.on('resize', layout);
  layout();

  // ---- recording: listen to what Electron reports, touch nothing ----
  const mainTab = recorder.tab(site.id, 'main');
  const tabs = new Map([[site.id, mainTab]]);
  const popups = new Set();

  function track(contents, tab) {
    contents.on('did-start-navigation', (details) => {
      if (!details.isMainFrame) return;
      tab.navigationStarted({
        url: details.url,
        sameDocument: details.isSameDocument,
        pageInitiated: Boolean(details.initiator),
      });
    });
    contents.on('did-redirect-navigation', (details) => {
      if (details.isMainFrame) tab.redirected({ url: details.url });
    });
    contents.on('did-navigate', (_event, url, status) => {
      tab.committed({ url, status });
      pushState();
    });
    contents.on('did-navigate-in-page', (_event, _url, isMainFrame) => {
      if (isMainFrame) pushState();
    });
    contents.on('did-finish-load', () => tab.finished());
    contents.on('did-fail-load', (_event, code, description, url, isMainFrame) => {
      if (isMainFrame) tab.failed({ code, description, url });
    });
    contents.on('page-title-updated', (_event, title) => tab.title(title));
    // "The owner acted on this page": three reports of the same thing, so that one that stays
    // silent on some platform does not turn every clicked link into "the page left by itself".
    // They are only listened to. Nothing is held back and nothing is sent to the page.
    const noteInput = (_event, input) => {
      if (isUserAction(input?.type)) tab.userInput();
    };
    contents.on('input-event', noteInput);
    contents.on('before-input-event', noteInput);
    contents.on('before-mouse-event', noteInput);
    contents.on('did-start-loading', pushState);
    contents.on('did-stop-loading', pushState);
  }
  track(site, mainTab);

  // Windows that a page opens are Electron's ordinary windows on the same session. They are
  // recorded like the main view, marked as a new window.
  function onContentsCreated(_event, contents) {
    if (contents === site || contents === ui || contents.session !== siteSession) return;
    const id = contents.id;
    const tab = recorder.tab(id, 'popup');
    tabs.set(id, tab);
    track(contents, tab);
    contents.once('destroyed', () => {
      tabs.delete(id);
      recorder.dropTab(id);
    });
  }
  function onWindowCreated(_event, window) {
    if (window.webContents.session !== siteSession) return;
    popups.add(window);
    window.once('closed', () => popups.delete(window));
  }
  app.on('web-contents-created', onContentsCreated);
  app.on('browser-window-created', onWindowCreated);
  if (options.hidePageOpenedWindows) {
    // Test runs keep page-opened windows off screen too. Normal runs leave Electron's default.
    site.setWindowOpenHandler(() => ({
      action: 'allow',
      overrideBrowserWindowOptions: { show: false },
    }));
  }

  // Request observer. These three events only report; none of them can hold or change a request.
  const everything = { urls: ['<all_urls>'] };
  const counted = new Set();
  const tabOf = (details) => tabs.get(details.webContentsId) ?? mainTab;
  function observe(details) {
    if (counted.has(details.id)) return;
    if (!tabOf(details).request({ url: details.url })) return;
    counted.add(details.id);
    if (counted.size > 4096) counted.clear();
  }
  siteSession.webRequest.onSendHeaders(everything, observe);
  siteSession.webRequest.onErrorOccurred(everything, observe);
  siteSession.webRequest.onResponseStarted(everything, (details) => {
    observe(details);
    if (details.resourceType === 'mainFrame') {
      tabOf(details).mainResponse({
        status: details.statusCode,
        headers: lowerCaseHeaders(details.responseHeaders),
      });
    }
  });

  // ---- state shown by the toolbar page ----
  function getState() {
    const url = site.isDestroyed() ? '' : site.getURL();
    return {
      url: isHttp(url) ? url : '',
      loading: !site.isDestroyed() && site.isLoadingMainFrame(),
      canGoBack: !site.isDestroyed() && site.navigationHistory.canGoBack(),
      canGoForward: !site.isDestroyed() && site.navigationHistory.canGoForward(),
      ua: { mode: uaMode, strings: userAgents },
      network,
      recordHosts,
      run,
      currentSeq: mainTab.currentSeq(),
      rows: viewRows(recorder.snapshot()),
      versions: {
        tool: pkg.version,
        electron: process.versions.electron,
        chrome: process.versions.chrome,
      },
    };
  }

  function pushState() {
    if (stateTimer || closed) return;
    stateTimer = setTimeout(() => {
      stateTimer = null;
      if (!closed && !ui.isDestroyed()) ui.send('probe:state', getState());
    }, 16);
  }

  const chooseExportPath =
    options.chooseExportPath ??
    (async () => {
      const result = await dialog.showSaveDialog(win, {
        title: '导出记录',
        buttonLabel: '导出',
        defaultPath: path.join(app.getPath('documents'), `jfox-probe-${fileStamp()}.md`),
        filters: [{ name: 'Markdown', extensions: ['md'] }],
        properties: ['createDirectory', 'showOverwriteConfirmation'],
      });
      return result.canceled || !result.filePath ? null : result.filePath;
    });

  const confirm =
    options.confirm ??
    (async ({ message, detail }) => {
      const result = await dialog.showMessageBox(win, {
        type: 'question',
        buttons: ['取消', '继续'],
        defaultId: 0,
        cancelId: 0,
        message,
        detail,
      });
      return result.response === 1;
    });

  function exportMeta() {
    return {
      exportedAt: new Date().toISOString(),
      toolVersion: pkg.version,
      electron: process.versions.electron,
      chrome: process.versions.chrome,
      platform: `${process.platform} ${process.arch}`,
      userAgents: { ...userAgents },
    };
  }

  // ---- everything the toolbar can ask for. Each navigation here is the owner's own action. ----
  const commands = {
    ready() {
      return getState();
    },

    layout(rect) {
      const numbers = [rect?.x, rect?.y, rect?.width, rect?.height];
      if (!numbers.every((value) => Number.isFinite(value))) return;
      slot = { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
      layout();
    },

    navigate(text) {
      const address = normaliseAddress(text);
      if (!address.ok) return { ok: false, reason: address.reason };
      mainTab.ownerNavigation('address');
      siteView.setVisible(true);
      // A failed load is reported by 'did-fail-load' and recorded there.
      site.loadURL(address.url).catch(() => {});
      return { ok: true };
    },

    back() {
      if (!site.navigationHistory.canGoBack()) return { ok: false };
      mainTab.ownerNavigation('back');
      site.navigationHistory.goBack();
      return { ok: true };
    },

    forward() {
      if (!site.navigationHistory.canGoForward()) return { ok: false };
      mainTab.ownerNavigation('forward');
      site.navigationHistory.goForward();
      return { ok: true };
    },

    reload() {
      if (!isHttp(site.getURL())) return { ok: false };
      mainTab.ownerNavigation('reload');
      site.reload();
      return { ok: true };
    },

    stop() {
      site.stop();
      return { ok: true };
    },

    /** Takes effect on the next page load; nothing is reloaded here. */
    setUserAgentMode(mode) {
      if (mode !== 'electron' && mode !== 'chrome') return { ok: false };
      uaMode = mode;
      siteSession.setUserAgent(userAgents[mode]);
      site.setUserAgent(userAgents[mode]);
      for (const window of popups) {
        if (!window.isDestroyed()) window.webContents.setUserAgent(userAgents[mode]);
      }
      recorder.setUa(mode);
      pushState();
      return { ok: true };
    },

    async setNetwork(payload) {
      const mode = payload?.mode;
      if (mode === 'system') {
        await siteSession.setProxy({ mode: 'system' });
        network = { mode: 'system', proxy: network.proxy };
      } else if (mode === 'proxy') {
        const parsed = parseProxy(payload.proxy);
        if (!parsed.ok) return { ok: false, reason: parsed.reason };
        await siteSession.setProxy({ mode: 'fixed_servers', proxyRules: parsed.rules });
        network = { mode: 'proxy', proxy: parsed.rules };
      } else {
        return { ok: false, reason: 'format' };
      }
      await siteSession.closeAllConnections();
      recorder.setNetwork(network.mode);
      pushState();
      return { ok: true };
    },

    /** Forgets cookies, storage, caches and open connections. The records stay. */
    async clearSession() {
      for (const window of [...popups]) {
        if (!window.isDestroyed()) window.destroy();
      }
      site.stop();
      await site.loadURL('about:blank').catch(() => {});
      site.navigationHistory.clear();
      await Promise.all([
        siteSession.clearStorageData(),
        siteSession.clearCache(),
        siteSession.clearAuthCache(),
        siteSession.clearHostResolverCache(),
        siteSession.clearCodeCaches({}),
      ]);
      await siteSession.closeAllConnections();
      mainTab.reset();
      siteView.setVisible(false);
      pushState();
      return { ok: true };
    },

    setRecordHosts(on) {
      recordHosts = Boolean(on);
      recorder.setRecordHosts(recordHosts);
      pushState();
      return { ok: true };
    },

    /** seq null means "the page on screen in the main view". */
    setOutcome(payload) {
      const seq = payload?.seq ?? mainTab.currentSeq();
      const outcome = payload?.outcome ?? null;
      if (outcome !== null && !OUTCOMES.includes(outcome)) return { ok: false };
      return { ok: recorder.setOutcome(seq, outcome) };
    },

    setNote(payload) {
      const seq = payload?.seq ?? mainTab.currentSeq();
      return { ok: recorder.setNote(seq, payload?.note) };
    },

    async exportRecords() {
      const records = recorder.snapshot();
      const chosen = await chooseExportPath();
      if (!chosen) return { ok: false, reason: 'cancelled' };
      const base = chosen.replace(/\.(?:md|markdown|json)$/i, '');
      const files = { markdown: `${base}.md`, json: `${base}.json` };
      // The save panel has asked about the file the owner picked; ask about its companion.
      const companion = /\.json$/i.test(chosen) ? files.markdown : files.json;
      if (fs.existsSync(companion)) {
        const proceed = await confirm({
          message: '同名文件已存在，要覆盖吗？',
          detail: companion,
        });
        if (!proceed) return { ok: false, reason: 'cancelled' };
      }
      try {
        const text = buildExport(records, exportMeta());
        fs.writeFileSync(files.markdown, text.markdown, 'utf8');
        fs.writeFileSync(files.json, text.json, 'utf8');
      } catch (error) {
        return { ok: false, reason: 'write', detail: error.message };
      }
      return { ok: true, files, count: records.length };
    },

    async clearRecords() {
      const proceed = await confirm({
        message: '清空全部记录？',
        detail: '清空后无法恢复。需要保留的话，请先导出。',
      });
      if (!proceed) return { ok: false, reason: 'cancelled' };
      recorder.clear();
      flushSave();
      return { ok: true };
    },
  };

  ipcMain.handle('probe:command', async (event, name, payload) => {
    if (event.sender !== ui) throw new Error('refused');
    if (typeof name !== 'string' || !Object.hasOwn(commands, name)) throw new Error('unknown command');
    return commands[name](payload);
  });

  // ---- menu: clipboard shortcuts for the address bar, and reload that goes through the recorder ----
  const focusAddress = () => {
    if (ui.isDestroyed()) return;
    ui.focus();
    ui.send('probe:focus-address');
  };
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: WINDOW_TITLE,
        submenu: [
          { role: 'hide', label: '隐藏' },
          { role: 'hideOthers', label: '隐藏其他' },
          { role: 'unhide', label: '全部显示' },
          { type: 'separator' },
          { role: 'quit', label: '退出' },
        ],
      },
      {
        label: '编辑',
        submenu: [
          { role: 'undo', label: '撤销' },
          { role: 'redo', label: '重做' },
          { type: 'separator' },
          { role: 'cut', label: '剪切' },
          { role: 'copy', label: '拷贝' },
          { role: 'paste', label: '粘贴' },
          { role: 'selectAll', label: '全选' },
        ],
      },
      {
        label: '浏览',
        submenu: [
          { label: '地址栏', accelerator: 'CmdOrCtrl+L', click: focusAddress },
          { type: 'separator' },
          { label: '后退', accelerator: 'CmdOrCtrl+[', click: () => commands.back() },
          { label: '前进', accelerator: 'CmdOrCtrl+]', click: () => commands.forward() },
          { label: '重新载入', accelerator: 'CmdOrCtrl+R', click: () => commands.reload() },
          { label: '停止', accelerator: 'CmdOrCtrl+.', click: () => commands.stop() },
        ],
      },
      {
        label: '窗口',
        submenu: [
          { role: 'minimize', label: '最小化' },
          { role: 'close', label: '关闭窗口' },
        ],
      },
    ]),
  );

  win.on('closed', () => {
    closed = true;
    if (stateTimer) clearTimeout(stateTimer);
    flushSave();
    app.removeListener('web-contents-created', onContentsCreated);
    app.removeListener('browser-window-created', onWindowCreated);
    ipcMain.removeHandler('probe:command');
    for (const window of [...popups]) {
      if (!window.isDestroyed()) window.destroy();
    }
    // Views outlive their window unless closed; the in-memory sessions end with them.
    if (!site.isDestroyed()) site.close();
    if (!ui.isDestroyed()) ui.close();
  });

  await ui.loadFile(path.join(__dirname, 'ui', 'index.html'));
  if (show === 'active') win.show();
  else if (show === 'inactive') win.showInactive();

  return {
    win,
    uiView,
    siteView,
    siteSession,
    recorder,
    commands,
    getState,
    userAgents,
    storeFile,
    run,
    popups,
    flushSave,
  };
}

/**
 * Starts the tool.
 * @param {object} [options] see createProbe; plus `userDataDir` (test harness only)
 */
function run(options = {}) {
  // Electron reports every failed page load as a process warning that contains the full address.
  // The probe keeps addresses out of its output, so that one warning is dropped; the failure
  // itself is recorded as a visit (without the address). Other warnings are printed as usual.
  process.removeAllListeners('warning');
  process.on('warning', (warning) => {
    if (warning.name === 'electron' && /^Failed to load URL: /.test(warning.message)) return;
    console.warn(`(${warning.name}) ${warning.message}`);
  });

  if (options.userDataDir) app.setPath('userData', options.userDataDir);
  if (!app.requestSingleInstanceLock()) {
    // Two windows would write the same records file. The first one is brought forward instead.
    app.quit();
    return Promise.resolve(null);
  }
  app.on('window-all-closed', () => app.quit());
  return app.whenReady().then(async () => {
    const probe = await createProbe(options);
    app.on('second-instance', () => {
      if (probe.win.isDestroyed()) return;
      probe.win.show();
      probe.win.focus();
    });
    console.log('[owner-probe] ready');
    return probe;
  });
}

module.exports = { run, createProbe, SITE_PARTITION };

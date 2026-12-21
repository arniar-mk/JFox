'use strict';

// End-to-end check of the owner probe, run inside Electron by test/e2e/run.mjs.
//
// Rules this harness keeps:
//   - It talks only to the local page server and proxy in page-server.js. No real site.
//   - It drives the probe through the same command functions the toolbar calls, and reads our
//     OWN toolbar page. It sends no input to a site page and runs no script in one, not even in
//     the local test pages: what happened is read from the records and from the server's log.
//   - Windows stay hidden and are closed at the end.

const fs = require('node:fs');
const path = require('node:path');
const { app, BrowserWindow, nativeTheme } = require('electron');

const { startPageServer, startForwardProxy, closedPort, WIDGET_HOST, PROXIED_HOST } = require('./page-server');

const workDir = process.env.JFOX_PROBE_E2E_DIR;
const phase = process.env.JFOX_PROBE_E2E_PHASE ?? '1';
const shotFile = process.env.JFOX_PROBE_E2E_SHOT ?? '';
if (!workDir) {
  console.error('JFOX_PROBE_E2E_DIR is not set; start this through test/e2e/run.mjs');
  process.exit(2);
}

// Keep the run off the screen: no Dock icon, no activation, hidden windows.
if (process.platform === 'darwin') {
  try {
    app.setActivationPolicy('accessory');
  } catch {
    /* older macOS builds */
  }
}
// "mapped to localhost by the test": the fictional widget host resolves to this machine.
app.commandLine.appendSwitch('host-resolver-rules', `MAP ${WIDGET_HOST} 127.0.0.1`);

const { run } = require('../../src/app');

// Everything the probe prints as a warning, to check that no address shows up in the terminal.
const printedWarnings = [];
const originalWarn = console.warn;
console.warn = (...parts) => {
  printedWarnings.push(parts.join(' '));
  originalWarn(...parts);
};

// The probe quits when its window closes. Hold that until the results are written.
let finished = false;
app.on('before-quit', (event) => {
  if (!finished) event.preventDefault();
});

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, result: ok ? 'PASS' : 'FAIL', detail: String(detail) });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail !== '' ? `  [${detail}]` : ''}`);
}
function notRun(name, reason) {
  results.push({ name, result: 'NOT RUN', detail: reason });
  console.log(`NOT RUN  ${name}  [${reason}]`);
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(test, what, timeout = 12000) {
  const end = Date.now() + timeout;
  for (;;) {
    const value = await test();
    if (value) return value;
    if (Date.now() > end) throw new Error(`timed out waiting for: ${what}`);
    await sleep(40);
  }
}
async function section(name, body) {
  try {
    await body();
  } catch (error) {
    check(`${name}: completed without error`, false, error.stack ?? error);
  }
}

async function main() {
  fs.mkdirSync(workDir, { recursive: true });
  const exportPath = path.join(workDir, 'export', 'probe-export.md');
  fs.mkdirSync(path.dirname(exportPath), { recursive: true });
  const confirms = [];

  const pages = await startPageServer();
  const proxy = await startForwardProxy(pages.port);
  const widgetHostWithPort = `${WIDGET_HOST}:${pages.port}`;

  const probe = await run({
    show: 'hidden',
    hidePageOpenedWindows: true,
    userDataDir: path.join(workDir, 'user-data'),
    extraWidgetHosts: [WIDGET_HOST],
    chooseExportPath: async () => exportPath,
    confirm: async (question) => {
      confirms.push(question.message);
      return true;
    },
  });
  const { commands, recorder, siteView, uiView, siteSession, win } = probe;
  const site = siteView.webContents;
  const ui = uiView.webContents;
  const records = () => recorder.snapshot();
  const last = () => records().at(-1);
  const requests = () => pages.log.length;
  const inUi = (expression) => ui.executeJavaScript(expression);

  /** Types an address the way the toolbar does and waits for `count` new records to finish loading. */
  async function open(address, count = 1) {
    const before = records().length;
    const answer = commands.navigate(address);
    if (!answer.ok) throw new Error(`navigate refused: ${address} (${answer.reason})`);
    await until(() => {
      const all = records();
      const newest = all.at(-1);
      return all.length >= before + count && (newest.loadMs !== null || newest.error !== null);
    }, `${count} finished record(s) for ${address}`);
    return records().slice(before);
  }

  if (phase === '2') {
    await section('restart', async () => {
      const earlier = records().length;
      check('restart: records of the earlier run are loaded', earlier > 0 && records().every((r) => r.run === 1), `${earlier} records`);
      check('restart: this is start number 2', probe.run === 2 && probe.getState().run === 2);
      const [record] = await open(`${pages.origin}/cookie`);
      check('restart: the session is new (no cookie from the earlier run is sent)', pages.hits('/cookie').at(-1).cookie === '');
      check('restart: the new record continues the numbering and is marked start 2', record.run === 2 && record.seq === earlier + 1, `seq ${record.seq}`);
      check('restart: site labels start again at 站点 1', record.site === '站点 1', record.site);
      await until(async () => (await inUi('document.querySelectorAll("#rows tr:not(.run-heading)").length')) === records().length, 'toolbar rows');
      const headings = await inUi('[...document.querySelectorAll("#rows tr.run-heading")].map((row) => row.textContent).join("|")');
      check('restart: the results panel shows both runs under their own headings', headings === '第 1 次启动|第 2 次启动' && (await inUi('document.getElementById("run-note").textContent')).includes('第 2 次启动'), headings);
      const exported = await commands.exportRecords();
      const document = JSON.parse(fs.readFileSync(exported.files.json, 'utf8'));
      check('restart: export contains both runs', new Set(document.records.map((r) => r.run)).size === 2, `${document.records.length} records`);

      await inUi('document.getElementById("clear-records").click()');
      await until(() => records().length === 0, 'records cleared from the page');
      check('clear records: the button asks first, then empties the table and the local file', confirms.includes('清空全部记录？') && JSON.parse(fs.readFileSync(probe.storeFile, 'utf8')).records.length === 0);
      await until(async () => (await inUi('document.querySelectorAll("#rows tr").length')) === 0, 'empty table');
      check('clear records: the results panel is empty again', (await inUi('document.getElementById("no-rows").hidden')) === false && (await inUi('document.getElementById("count").textContent')) === '0');
      const [fresh] = await open(`${pages.origin}/normal?after=clear`);
      check('clear records: numbering starts again at 1', fresh.seq === 1 && fresh.attempt === 1 && fresh.run === 2);
    });
  } else {
    // ---------------------------------------------------------------- start-up
    await section('start-up', async () => {
      await sleep(800);
      check('start-up: no request was made and no address is loaded', requests() === 0 && site.getURL() === '', `url "${site.getURL()}"`);
      check('start-up: no records', records().length === 0);
      check('start-up: the site view is hidden until an address is entered', siteView.getVisible() === false);
      check('site session: in memory only', siteSession.isPersistent() === false && !siteSession.getStoragePath(), String(siteSession.getStoragePath()));
      const preferences = site.getLastWebPreferences();
      check('site view: no preload, sandboxed, isolated, no Node', !preferences.preload && preferences.sandbox === true && preferences.contextIsolation === true && preferences.nodeIntegration === false);
      check('site session: no session-wide preload scripts', siteSession.getPreloadScripts().length === 0);
      check('site view: no protocol client attached', site.debugger.isAttached() === false);
      check('first start is number 1', probe.run === 1);
      const direct = await siteSession.resolveProxy(`http://${widgetHostWithPort}/`);
      check('system network mode reaches the test hosts directly on this machine', direct === 'DIRECT', direct);
      check('default user agent is Electron\'s own string', /Electron\/\d/.test(probe.userAgents.electron) && probe.getState().ua.mode === 'electron', probe.userAgents.electron);
      check('Chrome-format user agent has no Electron or application token', !/Electron|JFox/i.test(probe.userAgents.chrome) && probe.userAgents.chrome.includes(`Chrome/${process.versions.chrome} Safari/537.36`), probe.userAgents.chrome);

      const texts = await inUi(`JSON.stringify({
        lang: document.documentElement.lang,
        title: document.title,
        buttons: [...document.querySelectorAll('button')].map((b) => b.textContent.trim() || b.getAttribute('aria-label')),
        labels: [...document.querySelectorAll('.segmented span, .check span, .label')].map((s) => s.textContent.trim()),
        recordHosts: document.getElementById('record-hosts').checked,
        ua: document.querySelector('input[name=ua]:checked').value,
        network: document.querySelector('input[name=network]:checked').value,
        outcomeDisabled: [...document.querySelectorAll('button.outcome')].every((b) => b.disabled),
      })`).then(JSON.parse);
      check('toolbar: Simplified Chinese page', texts.lang === 'zh-CN' && texts.title === 'JFox 站点探测');
      const wantedButtons = ['后退', '前进', '重新载入', '前往', '应用', '清除本次会话', '直接可用', '需要手动验证后可用', '无法通过', '导出…', '清空记录', '收起'];
      check('toolbar: all controls present', wantedButtons.every((text) => texts.buttons.includes(text)), texts.buttons.join(' | '));
      const wantedLabels = ['浏览器标识', 'Electron 默认', 'Chrome 格式', '网络', '系统设置', '代理', '记录主机名'];
      check('toolbar: both toggles and the checkbox are labelled', wantedLabels.every((text) => texts.labels.includes(text)), texts.labels.join(' | '));
      check('toolbar: "record host names" is off by default', texts.recordHosts === false && probe.getState().recordHosts === false);
      check('toolbar: defaults are Electron user agent and system network', texts.ua === 'electron' && texts.network === 'system');
      check('toolbar: the three conclusion buttons are disabled until a page is open', texts.outcomeDisabled === true);
    });

    // ---------------------------------------------------------------- normal page
    await section('normal page', async () => {
      const [record] = await open(`${pages.origin}/normal`);
      check('normal page: status 200, opened from the address bar', record.status === 200 && record.trigger === 'address', JSON.stringify(record));
      check('normal page: time and load time recorded', !Number.isNaN(Date.parse(record.time)) && record.loadMs > 0 && record.responseMs > 0 && record.loadMs >= record.responseMs, `${record.responseMs} / ${record.loadMs} ms`);
      check('normal page: counter label instead of a host name', record.site === '站点 1' && record.hostRecorded === false);
      await sleep(1500);
      const again = records()[0];
      check('normal page: not flagged as self-navigating, no widget, no detector verdict', records().length === 1 && again.selfNavBeforeInput === false && again.widgetRequested === false && again.detector === null);
      check('normal page: exactly one document request reached the server', pages.hits('/normal').length === 1);
      check('normal page: the request carried Electron\'s default user agent', pages.hits('/normal')[0].userAgent === probe.userAgents.electron, pages.hits('/normal')[0].userAgent);
      check('address bar state follows the page', probe.getState().url === `${pages.origin}/normal`);
      check('the site view is shown once a page is open', siteView.getVisible() === true);
    });

    // ---------------------------------------------------------------- self-navigation
    await section('self-navigation', async () => {
      const [first, second] = await open(`${pages.origin}/reload-once?k=a`, 2);
      await sleep(1500);
      check('reload-once (location.reload): first document flagged "navigated by itself before input"', first.selfNavBeforeInput === true && first.status === 200 && typeof first.selfNavAfterMs === 'number', `after ${first.selfNavAfterMs} ms`);
      check('reload-once: the reload is a second record of the same visit, marked as the page\'s own', second.trigger === 'page-auto' && second.attempt === first.attempt && second.status === 200 && second.selfNavBeforeInput === false);
      check('reload-once: it reloaded once (two requests, two records)', pages.hits('/reload-once').length === 2 && records().length === 3);

      const [replaceFirst, replaceSecond] = await open(`${pages.origin}/replace`, 2);
      check('location.replace: flagged, target recorded as the page\'s own navigation', replaceFirst.selfNavBeforeInput === true && replaceSecond.trigger === 'page-auto' && replaceSecond.status === 200);

      const [metaFirst, metaSecond] = await open(`${pages.origin}/meta-refresh`, 2);
      check('meta refresh: flagged, target recorded as the page\'s own navigation', metaFirst.selfNavBeforeInput === true && metaSecond.trigger === 'page-auto' && metaSecond.status === 200);

      const [gate, after] = await open(`${pages.origin}/interstitial`, 2);
      check('503 interstitial that sets a cookie and reloads (mock case 13): 503 flagged, then 200', gate.status === 503 && gate.selfNavBeforeInput === true && after.status === 200 && after.trigger === 'page-auto', `${gate.status} -> ${after.status}`);
      check('interstitial: the page was left alone (the reload carried the cookie the page set itself)', pages.hits('/interstitial').at(-1).cookie.includes('jfox_pass=1'));

      const [redirected] = await open(`${pages.origin}/redirect`);
      check('HTTP redirect: one record, counted as a redirect, not as self-navigation', redirected.redirects === 1 && redirected.status === 200 && redirected.selfNavBeforeInput === false && redirected.trigger === 'address');

      const countBefore = records().length;
      const [hash] = await open(`${pages.origin}/hash`);
      await sleep(1200);
      check('fragment change and pushState: no extra record, not flagged', records().length === countBefore + 1 && records().at(-1).seq === hash.seq && records().at(-1).selfNavBeforeInput === false);
    });

    // ---------------------------------------------------------------- widget host
    await section('widget host', async () => {
      const [record] = await open(`${pages.origin}/with-widget`);
      await until(() => pages.log.filter((entry) => entry.host === widgetHostWithPort && entry.status === 200).length >= 2, 'widget requests at the server');
      await until(() => last().widgetRequests >= 2, 'widget requests in the record');
      const now = records().find((r) => r.seq === record.seq);
      check('widget page (mock case 15): request to the widget host is noted on the visit', now.widgetRequested === true && now.widgetRequests === 2, `${now.widgetRequests} requests`);
      const served = pages.log.filter((entry) => entry.host === widgetHostWithPort);
      check('widget page: script and frame were both delivered (nothing blocked or changed)', served.length === 2 && served.every((entry) => entry.status === 200) && served.some((e) => e.path === '/widget.js') && served.some((e) => e.path === '/frame'));
      check('widget page: status 200 and not flagged as self-navigating', now.status === 200 && now.selfNavBeforeInput === false);
      check('widget page: the widget host name is not stored', !JSON.stringify(records()).includes('jfox-probe') && !('widgetHosts' in now));
    });

    // ---------------------------------------------------------------- 403
    await section('403 pages', async () => {
      const [plain] = await open(`${pages.origin}/forbidden`);
      check('403 page: status recorded, no detector verdict', plain.status === 403 && last().detector === null);
      const [recognised] = await open(`${pages.origin}/recognised`);
      check('403 with the header upstream\'s detector looks for (mock case 9): status 403, verdict "header"', recognised.status === 403 && last().detector === 'header', String(last().detector));
      await open(`${pages.origin}/title-only`);
      await until(() => last().detector === 'title', 'title verdict');
      check('403 with only the title upstream\'s detector looks for: verdict "title"', last().status === 403 && last().detector === 'title');
      check('403 pages: not flagged as self-navigating', records().slice(-3).every((r) => r.selfNavBeforeInput === false));
    });

    // ---------------------------------------------------------------- failures and refusals
    await section('failures', async () => {
      const refusedPort = await closedPort();
      const [refused] = await open(`http://127.0.0.1:${refusedPort}/`);
      check('connection refused: recorded as a failed visit without a status', refused.status === null && refused.error === 'ERR_CONNECTION_REFUSED', String(refused.error));
      check('connection refused: the address is not printed (Electron\'s own failed-load warning is off)', process.listenerCount('warning') === 1 && !printedWarnings.some((line) => line.includes(String(refusedPort)) || line.includes('Failed to load')), printedWarnings.join(' / '));
      await sleep(300);
      check('connection refused: the conclusion buttons apply to that visit', probe.getState().currentSeq === refused.seq);

      const before = records().length;
      commands.navigate(`${pages.origin}/slow`);
      await sleep(300);
      const [quick] = await open(`${pages.origin}/normal?after=slow`);
      await sleep(300);
      const slow = records()[before];
      check('a load replaced by a new address is marked stopped; the new visit is clean', slow.error === 'ERR_ABORTED' && slow.status === null && quick.status === 200 && records().find((r) => r.seq === quick.seq).error === null && records().length === before + 2, `${slow.error} / ${quick.status}`);

      const count = records().length;
      const hits = requests();
      const refusals = [commands.navigate('hello world'), commands.navigate('javascript:alert(1)'), commands.navigate('file:///etc/hosts'), commands.navigate(''), commands.navigate('searchterm')];
      await sleep(400);
      check('address bar: text that is not an http(s) address is refused, never searched', refusals.every((r) => r.ok === false) && records().length === count && requests() === hits, refusals.map((r) => r.reason).join(','));
    });

    // ---------------------------------------------------------------- user agent toggle
    await section('user agent toggle', async () => {
      const hits = requests();
      const count = records().length;
      check('user agent toggle: accepted', commands.setUserAgentMode('chrome').ok === true && probe.getState().ua.mode === 'chrome');
      await sleep(700);
      check('user agent toggle: switching loads nothing by itself', requests() === hits && records().length === count);
      const [chrome] = await open(`${pages.origin}/normal?ua=chrome`);
      const sent = pages.log.filter((e) => e.query === '?ua=chrome').at(-1).userAgent;
      check('Chrome format: the request carries exactly the Chrome-format string, without an Electron token', sent === probe.userAgents.chrome && !sent.includes('Electron'), sent);
      check('Chrome format: the visit is stamped with the setting', chrome.ua === 'chrome');
      await open(`${pages.origin}/whoami`);
      await until(() => pages.hits('/report').some((entry) => entry.query.startsWith('?seen=')), 'user agent seen by the page');
      const seen = decodeURIComponent(pages.hits('/report').find((entry) => entry.query.startsWith('?seen=')).query.slice('?seen='.length));
      check('Chrome format: the page\'s own script sees the same string as the request header', seen === probe.userAgents.chrome, seen);
      commands.setUserAgentMode('electron');
      const [electron] = await open(`${pages.origin}/normal?ua=electron`);
      const sentBack = pages.log.filter((e) => e.query === '?ua=electron').at(-1).userAgent;
      check('Electron default: switching back restores Electron\'s own string', sentBack === probe.userAgents.electron && electron.ua === 'electron', sentBack);
      check('user agent toggle: unknown value refused', commands.setUserAgentMode('something-else').ok === false && probe.getState().ua.mode === 'electron');
    });

    // ---------------------------------------------------------------- network toggle
    await section('network toggle', async () => {
      const bad = await commands.setNetwork({ mode: 'proxy', proxy: 'not a proxy' });
      const credentials = await commands.setNetwork({ mode: 'proxy', proxy: 'user:pw@127.0.0.1:1' });
      check('proxy: a malformed address or one with credentials is refused and nothing changes', bad.ok === false && credentials.ok === false && credentials.reason === 'credentials' && probe.getState().network.mode === 'system');
      const hits = requests();
      const ok = await commands.setNetwork({ mode: 'proxy', proxy: proxy.address });
      await sleep(500);
      check('proxy: accepted; switching loads nothing by itself', ok.ok === true && probe.getState().network.mode === 'proxy' && requests() === hits && proxy.log.length === 0);
      const [viaProxy] = await open(`http://${PROXIED_HOST}/normal?via=proxy`);
      check('proxy: the page was fetched through the proxy the owner typed', proxy.log.some((e) => e.kind === 'request' && e.host === PROXIED_HOST && e.path === '/normal') && viaProxy.status === 200 && pages.log.at(-1).host === PROXIED_HOST, JSON.stringify(proxy.log.slice(0, 2)));
      check('proxy: the visit is stamped "proxy"; neither the proxy address nor the host name is stored', viaProxy.network === 'proxy' && !JSON.stringify(records()).includes(String(proxy.port)) && !JSON.stringify(records()).includes('proxied'));
      check('proxy: only the test host was asked of it', proxy.log.every((e) => e.allowed), JSON.stringify(proxy.log.filter((e) => !e.allowed)));
      const proxyHits = proxy.log.length;
      const back = await commands.setNetwork({ mode: 'system' });
      const [direct] = await open(`${pages.origin}/normal?via=system`);
      check('system: switching back stops using the proxy', back.ok === true && proxy.log.length === proxyHits && direct.network === 'system' && direct.status === 200);
    });

    // ---------------------------------------------------------------- clear this session
    await section('clear this session', async () => {
      await open(`${pages.origin}/cookie`);
      await open(`${pages.origin}/cookie`);
      check('session: a cookie set by a page is sent back on the next visit', !pages.hits('/cookie').at(-2).cookie.includes('jfox_test') && pages.hits('/cookie').at(-1).cookie.includes('jfox_test=1'));
      const hits = requests();
      const count = records().length;
      const cleared = await commands.clearSession();
      await sleep(500);
      const cookies = await siteSession.cookies.get({});
      const state = probe.getState();
      check('clear session: cookies are gone and the page is closed', cleared.ok === true && cookies.length === 0 && site.getURL() === 'about:blank' && state.url === '' && state.canGoBack === false && state.currentSeq === null, `${cookies.length} cookies`);
      check('clear session: it loads no site and keeps the records', requests() === hits && records().length === count && siteView.getVisible() === false);
      await open(`${pages.origin}/cookie`);
      check('clear session: the next visit starts without the cookie', pages.hits('/cookie').at(-1).cookie === '');
      check('clear session: the site label is kept within this run', last().site === '站点 1');
    });

    // ---------------------------------------------------------------- record host names
    await section('record host names', async () => {
      commands.setRecordHosts(true);
      const [named] = await open(`${pages.origin}/with-widget?hosts=on`);
      await until(() => last().widgetRequests >= 2, 'widget requests');
      check('record host names on: the host name (no path) is stored', named.site === `127.0.0.1:${pages.port}` && named.hostRecorded === true && !JSON.stringify(named).includes('with-widget'), named.site);
      check('record host names on: the widget host is named too', JSON.stringify(last().widgetHosts) === JSON.stringify([WIDGET_HOST]), JSON.stringify(last().widgetHosts));
      commands.setRecordHosts(false);
      const [unnamed] = await open(`${pages.origin}/normal?hosts=off`);
      check('record host names off again: back to the counter label', unnamed.site === '站点 1' && unnamed.hostRecorded === false);
      const leaked = records().filter((r) => !r.hostRecorded && !/^站点 \d+$/.test(r.site));
      check('every record made with the box off carries only a counter label', leaked.length === 0 && records().filter((r) => r.hostRecorded).length === 1);
    });

    // ---------------------------------------------------------------- history buttons
    await section('toolbar navigation', async () => {
      await open(`${pages.origin}/normal?nav=1`);
      await open(`${pages.origin}/normal?nav=2`);
      const count = records().length;
      commands.back();
      await until(() => records().length === count + 1 && last().loadMs !== null, 'back');
      commands.forward();
      await until(() => records().length === count + 2 && last().loadMs !== null, 'forward');
      commands.reload();
      await until(() => records().length === count + 3 && last().loadMs !== null, 'reload');
      const three = records().slice(-3);
      check('back, forward and reload are recorded as the owner\'s own navigation', three.map((r) => r.trigger).join() === 'back,forward,reload' && three.every((r) => r.status === 200), three.map((r) => r.trigger).join());
      check('toolbar navigation never counts as self-navigation', records().slice(-5).every((r) => r.selfNavBeforeInput === false));
    });

    // ---------------------------------------------------------------- owner input
    await section('owner input', async () => {
      const [record] = await open(`${pages.origin}/reload-once?k=late&d=1800`);
      // No input is sent to the page. An event object is handed to the probe's own listener to
      // prove the listener is connected and filters correctly; Chromium never sees it.
      site.emit('input-event', {}, { type: 'mouseMove' });
      site.emit('input-event', {}, { type: 'mouseWheel' });
      const moved = records().find((r) => r.seq === record.seq).ownerInput;
      site.emit('input-event', {}, { type: 'mouseDown' });
      const pressed = records().find((r) => r.seq === record.seq).ownerInput;
      check('input listener: pointer movement and wheel do not count, a button press does', moved === false && pressed === true);
      await until(() => records().length > 0 && last().seq !== record.seq && last().loadMs !== null, 'the late reload');
      const first = records().find((r) => r.seq === record.seq);
      check('after the owner acted, a navigation of the page is not flagged as self-navigation', first.selfNavBeforeInput === false && last().trigger === 'page-user' && last().attempt === first.attempt, last().trigger);

      const [byKey] = await open(`${pages.origin}/normal?input=key`);
      site.emit('before-input-event', {}, { type: 'keyUp' });
      const released = records().find((r) => r.seq === byKey.seq).ownerInput;
      site.emit('before-input-event', {}, { type: 'keyDown' });
      const [byMouse] = await open(`${pages.origin}/normal?input=mouse`);
      site.emit('before-mouse-event', {}, { type: 'mouseMove' });
      const hovered = records().find((r) => r.seq === byMouse.seq).ownerInput;
      site.emit('before-mouse-event', {}, { type: 'mouseDown' });
      check('input listener: the keyboard and mouse reports are connected too', released === false && records().find((r) => r.seq === byKey.seq).ownerInput === true && hovered === false && records().find((r) => r.seq === byMouse.seq).ownerInput === true);
    });

    // ---------------------------------------------------------------- permissions
    await section('permissions', async () => {
      await open(`${pages.origin}/permission`);
      await until(() => pages.hits('/report').filter((entry) => !entry.query.startsWith('?seen=')).length >= 2, 'permission reports');
      const reports = pages.hits('/report').map((entry) => entry.query).filter((query) => !query.startsWith('?seen=')).sort().join(' ');
      check('permissions: a site is granted nothing (notification and geolocation denied)', reports === '?geolocation=denied ?notification=denied', reports);
    });

    // ---------------------------------------------------------------- windows opened by a page
    await section('page-opened window', async () => {
      const count = records().length;
      await open(`${pages.origin}/opens-window`);
      await sleep(2000);
      const opened = records().slice(count).find((r) => r.window === 'popup');
      if (!opened) {
        notRun('page-opened window is recorded as a new window', 'Chromium did not open a window without a user gesture; covered by the unit test only');
      } else {
        check('page-opened window is recorded as a new window with its status', opened.trigger === 'popup' && opened.status === 200, JSON.stringify(opened));
        check('page-opened window stays hidden in the test and is tracked for closing', probe.popups.size === 1 && [...probe.popups].every((w) => !w.isVisible()));
      }
      await commands.clearSession();
      check('clear session closes page-opened windows', probe.popups.size === 0);
    });

    // ---------------------------------------------------------------- conclusions, notes, toolbar page
    await section('conclusions and toolbar page', async () => {
      const [record] = await open(`${pages.origin}/normal?verdict=1`);
      check('conclusion: "manual" set on the page on screen', commands.setOutcome({ seq: null, outcome: 'manual' }).ok === true && last().outcome === 'manual');
      check('note: stored on the page on screen', commands.setNote({ seq: null, note: '出现验证，约 20 秒通过' }).ok === true && last().note === '出现验证，约 20 秒通过');
      check('conclusion: earlier rows can be set by number', commands.setOutcome({ seq: 1, outcome: 'direct' }).ok === true && commands.setOutcome({ seq: 2, outcome: 'blocked' }).ok === true && records()[0].outcome === 'direct' && records()[1].outcome === 'blocked');
      check('conclusion: unknown value refused', commands.setOutcome({ seq: 1, outcome: 'whatever' }).ok === false && records()[0].outcome === 'direct');

      // From here on the harness uses our own toolbar page the way the owner would.
      await until(async () => (await inUi('document.querySelectorAll("#rows tr:not(.run-heading)").length')) === records().length, 'toolbar rows');
      await until(async () => (await inUi('document.getElementById("current-note").value')) === '出现验证，约 20 秒通过' && (await inUi('document.querySelector("#rows tr select").value')) === 'direct', 'toolbar shows the conclusions');
      const view = await inUi(`JSON.stringify({
        count: document.getElementById('count').textContent,
        heading: document.querySelector('#rows tr.run-heading').textContent,
        firstRow: [...document.querySelector('#rows tr:not(.run-heading)').children].map((cell) => cell.querySelector('select, input') ? cell.querySelector('select, input').value : cell.textContent),
        currentRows: document.querySelectorAll('#rows tr.current').length,
        tableFits: document.querySelector('#table-wrap table').offsetWidth <= document.getElementById('table-wrap').clientWidth,
        summary: document.getElementById('current-summary').textContent,
        pressed: [...document.querySelectorAll('button.outcome')].filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.textContent),
        note: document.getElementById('current-note').value,
        address: document.getElementById('address').value,
        settings: document.getElementById('settings-note').textContent,
        headers: [...document.querySelectorAll('thead th')].map((th) => th.textContent),
      })`).then(JSON.parse);
      check('results panel: one row per record', Number(view.count) === records().length, view.count);
      check('results panel: the table fits the window width without sideways scrolling', view.tableFits === true);
      check('results panel: Chinese column headings', ['序号', '时间', '站点', '页面', '打开方式', '状态码', '加载用时', '未操作时自行跳转', '已操作', '验证组件', '上游检测器', '设置', '结论', '备注'].join('|') === view.headers.join('|'), view.headers.join('|'));
      check('results panel: a heading line for this start, then the first visit', view.heading === '第 1 次启动' && view.firstRow[0] === '1' && view.firstRow[2] === '站点 1' && view.firstRow[4] === '地址栏' && view.firstRow[5] === '200' && view.firstRow[11] === 'Electron · 系统' && view.firstRow[12] === 'direct', view.firstRow.join(' | '));
      check('toolbar: summary, pressed button and note reflect the page on screen', view.currentRows === 1 && view.summary.startsWith('站点 1') && view.pressed.join() === '需要手动验证后可用' && view.note === '出现验证，约 20 秒通过', view.summary);
      check('toolbar: address bar shows the current address; status line shows what is in effect', view.address === `${pages.origin}/normal?verdict=1` && view.settings.includes('网络：系统设置') && view.settings.includes(probe.userAgents.electron), view.settings);

      const bounds = siteView.getBounds();
      const slot = await inUi('JSON.stringify(document.getElementById("site-slot").getBoundingClientRect())').then(JSON.parse);
      const content = win.getContentBounds();
      check('layout: the site view sits exactly on the slot between toolbar and results', bounds.x === 0 && bounds.y === Math.round(slot.y) && bounds.y > 60 && bounds.width === content.width && bounds.height === Math.round(slot.height) && bounds.y + bounds.height < content.height, JSON.stringify(bounds));
      await inUi('document.getElementById("toggle-results").click()');
      await until(() => siteView.getBounds().height > bounds.height, 'taller site view');
      check('layout: collapsing the results panel gives the room to the site view', siteView.getBounds().height > bounds.height, `${bounds.height} -> ${siteView.getBounds().height}`);
      await inUi('document.getElementById("toggle-results").click()');

      const before = records().length;
      await inUi(`(() => { const a = document.getElementById('address'); a.value = ${JSON.stringify(`${pages.origin}/normal?typed=1`)}; document.getElementById('address-form').requestSubmit(); })()`);
      await until(() => records().length === before + 1 && last().loadMs !== null, 'navigation from the address form');
      check('toolbar: submitting the address form opens the page', pages.log.at(-1).query === '?typed=1' && last().trigger === 'address');
      await inUi('document.querySelector(\'button.outcome[data-outcome="blocked"]\').click()');
      await until(() => last().outcome === 'blocked', 'conclusion from the button');
      check('toolbar: a conclusion button stores the conclusion', last().outcome === 'blocked');
      await inUi(`(() => { const a = document.getElementById('address'); a.value = 'two words'; document.getElementById('address-form').requestSubmit(); })()`);
      await until(async () => (await inUi('document.getElementById("address-error").hidden')) === false, 'address error');
      check('toolbar: a refused address shows a Chinese message and opens nothing', (await inUi('document.getElementById("address-error").textContent')).includes('不做搜索') && records().length === before + 1);
      check('toolbar page never left its own file', ui.getURL().startsWith('file://') && ui.getURL().endsWith('/src/ui/index.html'));
      void record;
    });

    // ---------------------------------------------------------------- every toolbar control, used through our own page
    await section('toolbar controls', async () => {
      const click = (selector) => inUi(`document.querySelector(${JSON.stringify(selector)}).click()`);
      const text = (id) => inUi(`document.getElementById(${JSON.stringify(id)}).textContent`);
      const hits = requests();

      await click('input[name=ua][value=chrome]');
      await until(() => probe.getState().ua.mode === 'chrome', 'user agent radio');
      await until(async () => (await text('settings-note')).includes(probe.userAgents.chrome), 'status line shows the Chrome-format string');
      await click('input[name=ua][value=electron]');
      await until(() => probe.getState().ua.mode === 'electron', 'user agent radio back');
      check('toolbar: the user agent switch works from the page and the status line follows', true);

      await click('#record-hosts');
      await until(() => probe.getState().recordHosts === true, 'checkbox on');
      await click('#record-hosts');
      await until(() => probe.getState().recordHosts === false, 'checkbox off');
      check('toolbar: the "record host names" checkbox works from the page', (await inUi('document.getElementById("record-hosts").checked')) === false);

      await click('input[name=network][value=proxy]');
      await until(async () => (await inUi('document.getElementById("proxy").disabled')) === false, 'proxy field enabled');
      check('toolbar: choosing "proxy" without an address changes nothing yet', probe.getState().network.mode === 'system' && (await text('settings-note')).includes('应用'));
      await inUi('document.getElementById("proxy").value = "nonsense"');
      await click('#proxy-apply');
      await until(async () => (await inUi('document.getElementById("settings-note").classList.contains("is-error")')) === true, 'proxy error message');
      check('toolbar: a malformed proxy address shows a Chinese error and keeps the old setting', probe.getState().network.mode === 'system' && (await text('settings-note')).includes('主机:端口'), await text('settings-note'));
      await inUi(`document.getElementById("proxy").value = ${JSON.stringify(proxy.address)}`);
      await click('#proxy-apply');
      await until(() => probe.getState().network.mode === 'proxy', 'proxy applied');
      await click('input[name=network][value=system]');
      await until(() => probe.getState().network.mode === 'system', 'system network again');
      check('toolbar: the network switch works from the page', (await inUi('document.getElementById("proxy").disabled')) === true);

      const target = records().at(-2);
      await inUi(`(() => { const row = document.querySelectorAll('#rows tr:not(.run-heading)')[${records().length - 2}]; const select = row.querySelector('select'); select.value = 'manual'; select.dispatchEvent(new Event('change')); const note = row.querySelector('input'); note.value = '表格里改的备注'; note.dispatchEvent(new Event('change')); })()`);
      await until(() => records().find((r) => r.seq === target.seq).note === '表格里改的备注', 'row edit');
      check('results panel: conclusion and note can be edited in a row', records().find((r) => r.seq === target.seq).outcome === 'manual');

      await click('#export');
      await until(async () => (await text('results-message')).includes('已导出'), 'export message');
      check('results panel: the export button writes the files and says where', fs.existsSync(exportPath) && (await text('results-message')).includes(exportPath), await text('results-message'));

      await click('#clear-session');
      await until(() => site.getURL() === 'about:blank' && siteView.getVisible() === false, 'session cleared from the page');
      await until(async () => (await text('current-summary')) === '尚未打开页面', 'summary reset');
      check('toolbar: "clear this session" works from the page; conclusion buttons are disabled again', (await inUi('[...document.querySelectorAll("button.outcome")].every((b) => b.disabled)')) === true && (await inUi('document.getElementById("address").value')) === '');
      check('toolbar: none of these controls loaded anything', requests() === hits, `${requests() - hits} request(s)`);
    });

    // ---------------------------------------------------------------- export and local file
    await section('export', async () => {
      const exported = await commands.exportRecords();
      check('export: writes a Markdown file and a JSON file where the owner chose', exported.ok === true && exported.files.markdown === exportPath && fs.existsSync(exported.files.markdown) && fs.existsSync(exported.files.json), JSON.stringify(exported.files));
      const markdown = fs.readFileSync(exported.files.markdown, 'utf8');
      const document = JSON.parse(fs.readFileSync(exported.files.json, 'utf8'));
      check('export: JSON holds every record', document.records.length === records().length && JSON.stringify(document.records) === JSON.stringify(records()), `${document.records.length} records`);
      check('export: Markdown has the summary and one row per record', markdown.includes('## 汇总') && markdown.includes('## 全部记录') && markdown.split('\n').filter((l) => l.startsWith('| ')).length >= records().length + 2);
      check('export: Markdown states that the interception toggle is absent', markdown.includes('请求拦截开关：本版本没有') && document.requestInterceptionToggle === 'not-available');
      const hostOccurrences = (markdown.match(/127\.0\.0\.1/g) ?? []).length;
      // The opted-in visit appears twice in the Markdown: its own row and its line in the summary.
      check('export: no path, no proxy address, and the host name only for the one opted-in visit', !markdown.includes('/normal') && !markdown.includes(`:${proxy.port}`) && !markdown.includes('proxied') && hostOccurrences === 2 && !JSON.stringify(document.records.filter((r) => !r.hostRecorded)).includes('127.0.0.1'), `${hostOccurrences} occurrence(s)`);
      const again = await commands.exportRecords();
      check('export: asks before overwriting the companion file', again.ok === true && confirms.includes('同名文件已存在，要覆盖吗？'), confirms.join(' | '));

      probe.flushSave();
      const stored = JSON.parse(fs.readFileSync(probe.storeFile, 'utf8'));
      const text = fs.readFileSync(probe.storeFile, 'utf8');
      check('local records file: same records, private mode, nothing but what the panel shows', stored.runs === 1 && stored.records.length === records().length && (fs.statSync(probe.storeFile).mode & 0o077) === 0 && !text.includes('/normal') && !text.includes('proxied') && !text.includes('Mozilla'));
      check('site data never reached the disk: the site partition has no folder', !fs.existsSync(path.join(workDir, 'user-data', 'Partitions')), fs.readdirSync(path.join(workDir, 'user-data')).join(' '));
    });

  }

  if (shotFile) {
    // A picture of our own toolbar page with the state of this run, drawn off screen (the real
    // window stays hidden). The site view is a separate layer and is not part of the picture.
    const root = path.join(__dirname, '..', '..');
    if (['light', 'dark'].includes(process.env.JFOX_PROBE_E2E_THEME)) nativeTheme.themeSource = process.env.JFOX_PROBE_E2E_THEME;
    const painter = new BrowserWindow({
      width: 1320,
      height: 900,
      show: false,
      webPreferences: { offscreen: true, preload: path.join(root, 'src', 'ui', 'preload.js'), sandbox: true, contextIsolation: true, partition: 'owner-probe-ui' },
    });
    try {
      await painter.loadFile(path.join(root, 'src', 'ui', 'index.html'));
      painter.webContents.send('probe:state', probe.getState());
      await sleep(800);
      const image = await painter.webContents.capturePage();
      fs.writeFileSync(shotFile, image.toPNG());
      console.log(`INFO  toolbar picture: ${shotFile} (${image.getSize().width}x${image.getSize().height})`);
    } finally {
      painter.destroy();
    }
  }

  // ---------------------------------------------------------------- shut down
  const closed = new Promise((resolve) => win.once('closed', resolve));
  win.close();
  await closed;
  await pages.close();
  await proxy.close();
  const requestedHosts = [...new Set(pages.log.map((entry) => entry.host.replace(/:\d+$/, '')))].sort();
  check('every request of the run went to this machine\'s test server', requestedHosts.every((host) => ['127.0.0.1', WIDGET_HOST, PROXIED_HOST].includes(host)), requestedHosts.join(', '));

  fs.writeFileSync(path.join(workDir, `results-phase-${phase}.json`), JSON.stringify(results, null, 2));
  const failed = results.filter((entry) => entry.result === 'FAIL').length;
  const skipped = results.filter((entry) => entry.result === 'NOT RUN').length;
  console.log(`\nphase ${phase}: ${results.length - failed - skipped} passed, ${failed} failed, ${skipped} not run`);
  finished = true;
  app.exit(failed ? 1 : 0);
}

main().catch((error) => {
  console.error(error);
  finished = true;
  app.exit(1);
});

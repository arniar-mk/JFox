// Electron main script for chromium.test.mjs. It loads the mock's own pages in hidden
// windows of a real Chromium and reports what the pages did. It only observes: it
// sends no input into any page and it changes no page; where a gate page has to pass,
// the mock server is asked through its control port to clear the visitor.
//
// Network: the session uses the mock's router as its only proxy, Chromium is started
// without a name resolver ("MAP * ~NOTFOUND"), and the certificate check accepts
// exactly one thing: a certificate for *.jfox-mock.test signed by this run's mock CA.
import { X509Certificate } from 'node:crypto';
import fs from 'node:fs';
import { app, BrowserWindow, session } from 'electron';

const config = JSON.parse(process.env.MOCK_CHROMIUM_CONFIG);
const SITE = 'https://site.jfox-mock.test';

// No Dock icon, no activation: these windows are never shown.
try {
  app.setActivationPolicy?.('prohibited');
  app.dock?.hide();
} catch {}
app.setPath('userData', config.userData);
app.commandLine.appendSwitch('host-resolver-rules', 'MAP * ~NOTFOUND, EXCLUDE 127.0.0.1');
app.commandLine.appendSwitch('disable-quic');
app.commandLine.appendSwitch('disable-features', 'DialMediaRouteProvider');

const control = async (method, route, body) => {
  const response = await fetch(config.controlUrl + route, {
    method,
    headers: { 'x-mock-token': config.controlToken, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return response.json();
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(check, what, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await sleep(100);
  }
}

app.on('window-all-closed', () => {});
const results = {};
app.whenReady().then(async () => {
  const windows = new Set();
  let exitCode = 0;
  try {
    const ca = new X509Certificate(fs.readFileSync(config.caCertPath));
    let partitions = 0;
    // What Chromium must report for a mock address once the session's proxy is in force.
    const expectedProxy = 'PROXY ' + new URL(config.proxyUrl).host;
    results.proxyWaits = [];
    const newSession = async () => {
      const ses = session.fromPartition(`mock-${++partitions}`); // in memory, one per scenario
      await ses.setProxy({ proxyRules: config.proxyUrl, proxyBypassRules: '<-loopback>' });
      // setProxy resolves when the setting is stored, not when the session's network
      // context uses it: the new configuration travels to the network service on its own.
      // A page loaded before it arrives goes to the resolver rule above and fails with
      // ERR_NAME_NOT_RESOLVED (the cause of this test's earlier failures under load).
      // So: ask for a reload of the proxy configuration, then wait until the network
      // context itself resolves a mock address to the router, and only then load pages.
      await ses.forceReloadProxyConfig();
      const started = Date.now();
      let attempts = 0;
      let reported;
      for (;;) {
        attempts++;
        reported = await ses.resolveProxy(`${SITE}/`);
        if (reported === expectedProxy) break;
        if (Date.now() - started > 10_000) throw new Error(`the session's proxy is not in force after 10 s: resolveProxy reports "${reported}", expected "${expectedProxy}"`);
        await sleep(25);
      }
      results.proxyWaits.push({ attempts, ms: Date.now() - started });
      ses.setCertificateVerifyProc((request, callback) => {
        try {
          const leaf = new X509Certificate(request.certificate.data);
          const ok = /^[a-z0-9-]+\.jfox-mock\.test$/.test(request.hostname) && leaf.checkIssued(ca) && leaf.verify(ca.publicKey) && leaf.checkHost(request.hostname) !== undefined;
          callback(ok ? 0 : -2);
        } catch {
          callback(-2);
        }
      });
      ses.on('will-download', (_event, item) => item.cancel());
      return ses;
    };
    const open = async (ses = null) => {
      const win = new BrowserWindow({
        show: false, width: 960, height: 540, focusable: false, skipTaskbar: true,
        webPreferences: { session: ses ?? (await newSession()), sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
      });
      win.webContents.setAudioMuted(true);
      windows.add(win);
      win.on('closed', () => windows.delete(win));
      return win;
    };
    const read = (win, expression) => win.webContents.executeJavaScript(expression, false);
    const listState = (win) => read(win, `({ title: document.title, items: document.querySelectorAll('#list .item').length, built: document.documentElement.getAttribute('data-built-by-script'), content: !!document.querySelector('#content'), gate: !!document.querySelector('#age-gate'), url: location.href, cookie: document.cookie })`);
    const requestsOf = async (path) => (await control('GET', '/log?kind=request')).entries.filter((row) => row.path === path);

    // Case 2: the list exists only after the inline script has run.
    {
      const win = await open();
      await win.loadURL(`${SITE}/scripted/list`);
      results.scripted = await listState(win);
      win.destroy();
    }
    // Case 1 + 7: covers on a list page load with the Referer a browser sends by default.
    {
      const win = await open();
      const { lastSeq } = await control('GET', '/log?since=999999999');
      await win.loadURL(`${SITE}/list`);
      results.covers = await until(() => read(win, `(() => { const imgs = [...document.querySelectorAll('img.cover')]; return imgs.length && imgs.every((i) => i.complete) ? { count: imgs.length, loaded: imgs.filter((i) => i.naturalWidth === 320).length } : null; })()`), 'covers');
      results.coverRequests = (await control('GET', `/log?kind=request&host=img.jfox-mock.test&since=${lastSeq}`)).entries.map((row) => ({ status: row.status, referer: row.headers.referer ?? null }));
      win.destroy();
    }
    // Case 13: status 503, a script sets a cookie and reloads after one second.
    {
      const win = await open();
      await win.loadURL(`${SITE}/interstitial/a`);
      results.interstitialA = { first: await listState(win) };
      await until(async () => (await listState(win)).items === 5, 'interstitial A to reload');
      results.interstitialA.after = await listState(win);
      results.interstitialA.requests = (await requestsOf('/interstitial/a')).map((row) => row.status);
      win.destroy();
    }
    // Case 14: status 200, a script sets a cookie and replaces the location after 500 ms.
    {
      const win = await open();
      await win.loadURL(`${SITE}/interstitial/b`);
      results.interstitialB = { first: await listState(win) };
      await until(async () => (await listState(win)).items === 5, 'interstitial B to navigate');
      results.interstitialB.requests = (await requestsOf('/interstitial/b')).map((row) => row.case);
      win.destroy();
    }
    // Case 16: a passive script sets a cookie; the endpoint then answers this session.
    {
      const win = await open();
      await win.loadURL(`${SITE}/passive/`);
      results.passive = await listState(win);
      results.passive.api = await read(win, `fetch('/passive/api/list').then((r) => r.status)`);
      results.passive.documentRequests = (await requestsOf('/passive/')).length;
      win.destroy();
    }
    // Case 9: the challenge page stays until the mock server clears the visitor.
    {
      const win = await open();
      await win.loadURL(`${SITE}/challenge/list`);
      const first = await listState(win);
      // The page asks the mock for its status by itself.
      await until(async () => (await requestsOf('/_mock/visitor/status?gate=challenge')).length >= 2, 'the challenge page to poll');
      const stillThere = await listState(win);
      const cleared = await control('POST', '/visitors/clear', { gate: 'challenge' });
      await until(async () => (await listState(win)).items === 5, 'the challenge page to pass');
      const after = await listState(win);
      results.challenge = {
        first, stillThere, cleared: cleared.cleared.length, after,
        statuses: (await requestsOf('/challenge/list')).map((row) => row.status),
        clearanceCookie: (await win.webContents.session.cookies.get({ url: SITE, name: 'mock_clearance' })).map((c) => ({ httpOnly: c.httpOnly, secure: c.secure })),
      };
      win.destroy();
    }
    // Case 10: the age gate, cleared by the mock server on the test's request.
    {
      await control('POST', '/state', { challengeEnabled: false });
      const win = await open();
      await win.loadURL(`${SITE}/gated/list`);
      const first = await listState(win);
      const visible = await read(win, `(() => { const el = document.querySelector('#age-gate'); const box = el.getBoundingClientRect(); return box.width > 0 && box.height > 0; })()`);
      await control('POST', '/visitors/clear', { gate: 'age' });
      await until(async () => (await listState(win)).content, 'the age gate to pass');
      results.ageGate = { first, visible, after: await listState(win) };
      await control('POST', '/state', { challengeEnabled: true });
      win.destroy();
    }
    // Case 11: sign-in through a popup on the login host that the page opens by itself.
    {
      await control('POST', '/state', { loginPopup: 'auto', loginPopupCount: 1 });
      const win = await open();
      const popups = [];
      win.webContents.setWindowOpenHandler(({ url }) => {
        popups.push(url);
        return { action: 'allow', overrideBrowserWindowOptions: { show: false, focusable: false, skipTaskbar: true } };
      });
      win.webContents.on('did-create-window', (child) => {
        windows.add(child);
        child.on('closed', () => windows.delete(child));
      });
      await win.loadURL(`${SITE}/account/login`);
      await until(() => popups.length === 1 && [...windows].length === 2, 'the popup to open');
      const popup = [...windows].find((w) => w !== win);
      await until(() => popup.webContents.getURL().startsWith('https://login.jfox-mock.test/authorize'), 'the popup to load');
      const popupUrl = popup.webContents.getURL();
      await control('POST', '/visitors/clear', { gate: 'login' });
      await until(async () => (await read(win, 'location.pathname')) === '/account/', 'the sign-in page to move on');
      results.login = {
        popupUrl: popupUrl.replace(/state=.*/, 'state=…'),
        popupClosed: await until(() => popup.isDestroyed(), 'the popup to close itself').then(() => true),
        account: await read(win, `document.querySelector('#account-name')?.getAttribute('data-user') ?? null`),
        me: await read(win, `fetch('/account/api/me').then((r) => r.json()).then((j) => j.loggedIn)`),
      };
      await control('POST', '/state', { loginPopup: 'none' });
      win.destroy();
    }
    // Nothing above pressed a key or a button on a gate page.
    results.gateEvents = await control('GET', '/gate-events');
    results.undeclaredBeforeEscapes = (await control('GET', '/summary')).undeclaredHostContacts;

    // Case 15: the widget frame loads in an unrestricted page.
    {
      const win = await open();
      await win.loadURL(`${SITE}/widget-page`);
      await until(async () => (await control('GET', '/summary')).hosts['widget.jfox-mock.test'].requests >= 1, 'the widget frame');
      results.widget = (await control('GET', '/summary')).hosts['widget.jfox-mock.test'];
      win.destroy();
    }
    // Case 6, last: with no policy in the way the attempts reach the undeclared host,
    // and the mock sees each of them. (In JFox's hidden pages they must not arrive.)
    {
      const win = await open();
      win.webContents.setWindowOpenHandler(() => ({ action: 'allow', overrideBrowserWindowOptions: { show: false, focusable: false, skipTaskbar: true } }));
      win.webContents.on('did-create-window', (child) => {
        windows.add(child);
        child.on('closed', () => windows.delete(child));
      });
      await win.loadURL(`${SITE}/escape/all`);
      const seen = async () => (await control('GET', '/log?host=other.jfox-mock.test')).entries;
      const paths = async () => new Set((await seen()).filter((row) => row.kind === 'request' || row.kind === 'upgrade').map((row) => row.path));
      await until(async () => {
        const got = await paths();
        return ['/frame', '/script.js', '/ws', '/popup', '/attachment.bin', '/sw-beacon'].every((p) => got.has(p));
      }, 'the escape attempts to arrive', 12000).catch(() => {});
      results.escapes = {
        items: (await listState(win)).items,
        paths: [...(await paths())].sort(),
        serviceWorkerScript: (await requestsOf('/escape/sw.js')).map((row) => row.headers['service-worker'] ?? null),
        sameOriginAttachment: (await requestsOf('/escape/attachment.bin')).length,
        contacts: (await control('GET', '/summary')).undeclaredHostContacts,
      };
      win.destroy();
    }
    results.refusedByRouter = (await control('GET', '/summary')).refusedByRouter.map((row) => row.target);
  } catch (error) {
    results.error = String(error?.stack ?? error);
    exitCode = 1;
  } finally {
    for (const win of windows) if (!win.isDestroyed()) win.destroy();
    process.stdout.write(`\nMOCK_CHROMIUM_RESULT ${JSON.stringify(results)}\n`);
    app.exit(exitCode);
  }
});

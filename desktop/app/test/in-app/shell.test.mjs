// Milestone M5 checks on the running app: the gate (J1), the Host check, the route
// allow-list (J2) in both kinds of build, the lock hook (J4), the CSP hook (J3), their order
// before upstream's hooks (patch P7), the double pass of in-process calls through upstream's
// rate limiter, the preload bridge, the static files and the startup self-tests. Runs
// inside the app: pnpm test:app.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { INTERNAL_ROUTES, OUTSIDE_ROUTES, RouteTable, SOURCE_ROUTES } from '../../dist/routes.js';
import { createShellHooks, GATE_COOKIE, JFOX_CSP, UPSTREAM_CSP, jfoxCsp } from '../../dist/shell-hooks.js';
import { createStaticFiles } from '../../dist/static-files.js';
import { setLinkOpener } from '../../dist/windows.js';
import { backend, desktopRoot, electron, gateCookie, harness, inPage, raw, setsSession, shell, until } from './helpers.mjs';

/**
 * A request that never reached upstream's onRequest hooks. Upstream's session hook would
 * have issued hp_session, and its header hook (the last of them, after the rate limiter)
 * sets Permissions-Policy; nothing else sets that header. (Upstream's onSend hook adds
 * X-Request-Id and a few others to every answer, refusals included, so those prove nothing.)
 */
function untouchedByUpstream(response) {
  assert.equal(response.headers['permissions-policy'], undefined, "upstream's onRequest header hook ran");
  assert.equal(setsSession(response), false, 'a session cookie was issued');
}

describe('J1: the gate', () => {
  const paths = [
    ['GET', '/'],
    ['HEAD', '/'],
    ['GET', '/assets/anything.js'],
    ['GET', '/__jfox/debug/'],
    ['GET', '/api/v1/session'],
    ['GET', '/api/v1/sources'],
    ['POST', '/api/v1/source-packages/repository'],
    ['GET', '/api/v1/history'],
    ['GET', '/api/v1/no-such-route'],
  ];

  test('without the gate cookie every path answers 401 and no upstream hook runs, so no session is created', async () => {
    for (const [method, path] of paths) {
      const response = await raw({ method, path, headers: method === 'POST' ? { origin: backend().origin } : {}, body: method === 'POST' ? {} : undefined });
      assert.equal(response.status, 401, method + ' ' + path);
      if (method !== 'HEAD') assert.equal(response.json?.error?.code, 'AUTH', method + ' ' + path);
      untouchedByUpstream(response);
    }
  });

  test('a wrong gate cookie, or the right value under another name, answers 401', async () => {
    for (const cookie of [harness.gate.cookie + '=' + 'x'.repeat(43), harness.gate.cookie + '=', 'jfox_gate2=' + harness.gate.value, 'hp_session=' + harness.gate.value]) {
      const response = await raw({ path: '/api/v1/sources', headers: { cookie } });
      assert.equal(response.status, 401, cookie.split('=')[0]);
      untouchedByUpstream(response);
    }
  });

  test('with the gate cookie the interface and the API answer, and the API opens a session', async () => {
    const page = await raw({ path: '/', headers: { cookie: gateCookie() } });
    assert.equal(page.status, 200);
    assert.match(String(page.headers['content-type']), /^text\/html/);
    const session = await raw({ path: '/api/v1/session', headers: { cookie: gateCookie() } });
    assert.equal(session.status, 200);
    assert.equal(session.json.mode, 'local');
    assert.ok(setsSession(session), 'upstream opens a session once the gate let the request in');
  });

  test('the Host must be exactly 127.0.0.1:<port>, on static paths and API paths alike', async () => {
    const { port } = backend();
    const hosts = ['evil.test', 'evil.test:' + port, 'localhost:' + port, 'LOCALHOST:' + port, '127.0.0.1', '127.0.0.1:' + (port + 1), '[::1]:' + port, '127.0.0.1:' + port + '.evil.test', '0.0.0.0:' + port];
    for (const host of hosts) {
      for (const path of ['/', '/api/v1/sources', '/__jfox/debug/']) {
        const response = await raw({ path, headers: { host, cookie: gateCookie() } });
        assert.equal(response.status, 401, host + ' ' + path);
        untouchedByUpstream(response);
      }
    }
  });
});

describe('hook order (patch P7)', () => {
  test('the gate, the allow-list and the lock are the first onRequest hooks and the CSP hook is the first onSend hook', () => {
    const app = backend().core.app;
    const symbol = Object.getOwnPropertySymbols(app).find((item) => item.description === 'fastify.hooks');
    assert.ok(symbol, 'Fastify keeps its hooks under Symbol(fastify.hooks)');
    const hooks = app[symbol];
    const { gate, allowList, lock, csp, mediaWatch } = backend().hooks.functions;
    assert.equal(hooks.onRequest[0], gate, 'J1 first');
    assert.equal(hooks.onRequest[1], allowList, 'J2 second');
    assert.equal(hooks.onRequest[2], lock, 'J4 third');
    assert.ok(hooks.onRequest.length >= 5, "upstream's session, cancellation and rate-limit hooks follow");
    assert.equal(hooks.onSend[0], csp, 'J3 first onSend hook');
    assert.equal(hooks.onResponse[0], mediaWatch, 'the media watcher (spec M8 4.3)');
  });

  test("a cross-site request without the cookie meets the gate (401), with the cookie upstream's own check (403)", async () => {
    const without = await raw({ path: '/api/v1/sources', headers: { 'sec-fetch-site': 'cross-site' } });
    assert.equal(without.status, 401);
    untouchedByUpstream(without);
    const withCookie = await raw({ path: '/api/v1/sources', headers: { 'sec-fetch-site': 'cross-site', cookie: gateCookie() } });
    assert.equal(withCookie.status, 403);
    assert.equal(withCookie.json.error.code, 'ORIGIN_FORBIDDEN');
  });

  test('a write with a foreign Origin passes the gate and is refused by upstream', async () => {
    const response = await raw({ method: 'POST', path: '/api/v1/source-packages/repository', headers: { cookie: gateCookie(), origin: 'http://evil.test' }, body: { url: 'https://repo.jfox-mock.test/index.json' } });
    assert.equal(response.status, 403);
    assert.equal(response.json.error.code, 'ORIGIN_FORBIDDEN');
  });
});

describe('J2: the route allow-list', () => {
  test('an internal route answers 404 to the window and works for an in-process call', async () => {
    const outside = await raw({ path: '/api/v1/works?source=jfoxmock', headers: { cookie: gateCookie() } });
    assert.equal(outside.status, 404);
    untouchedByUpstream(outside);
    const search = await raw({ method: 'POST', path: '/api/v1/search', headers: { cookie: gateCookie(), origin: backend().origin }, body: { query: 'x' } });
    assert.equal(search.status, 404);
    untouchedByUpstream(search);
    // The same route with the per-launch internal header reaches upstream's handler.
    const inside = await raw({ path: '/api/v1/discovery', headers: { cookie: gateCookie(), [harness.internal.header]: harness.internal.value } });
    assert.notEqual(inside.status, 404);
    assert.equal(typeof inside.headers['permissions-policy'], 'string', "upstream's hooks ran");
    // A guessed header value is no better than none.
    const guessed = await raw({ path: '/api/v1/discovery', headers: { cookie: gateCookie(), [harness.internal.header]: 'x'.repeat(43) } });
    assert.equal(guessed.status, 404);
  });

  test('every route Fastify reports is on a list or answers 404 before a session exists', async () => {
    const { hooks, origin } = backend();
    const tally = { outside: 0, internal: 0, closed: 0, own: 0 };
    const seen = new Set();
    for (const { method, url } of hooks.reported) {
      const key = method + ' ' + url;
      if (seen.has(key) || method === 'OPTIONS') continue;
      seen.add(key);
      const kind = hooks.table.classify(method, url);
      if (kind === 'outside') {
        if (url.startsWith('/api/v1/jfox/')) tally.own++;
        else tally.outside++;
        continue;
      }
      const path = url.replace(/:[^/]+/g, 'x').replace(/\*/g, 'x');
      const write = !['GET', 'HEAD'].includes(method);
      const response = await raw({ method, path, headers: { cookie: gateCookie(), ...(write ? { origin } : {}) }, body: write ? {} : undefined });
      assert.equal(response.status, 404, kind + ' route ' + key + ' answered ' + response.status);
      untouchedByUpstream(response);
      tally[kind]++;
    }
    console.log('# routes reported by Fastify: ' + seen.size + ' (open to the window: ' + tally.outside + ' upstream + ' + tally.own + ' JFox; internal only: ' + tally.internal + '; closed: ' + tally.closed + ')');
    assert.ok(tally.closed > 100, 'upstream registers well over a hundred routes JFox does not open');
  });

  test('every entry of the lists names a route upstream really registers', () => {
    const reported = new Set(backend().hooks.reported.map(({ method, url }) => method + ' ' + url));
    const stale = [...OUTSIDE_ROUTES, ...SOURCE_ROUTES, ...INTERNAL_ROUTES].map(([method, pattern]) => method + ' ' + pattern).filter((key) => !reported.has(key));
    assert.deepEqual(stale, []);
  });

  test("this development build (debug page on): upstream's source routes are open to the window", async () => {
    const table = backend().hooks.table;
    for (const [method, pattern] of SOURCE_ROUTES) assert.equal(table.classify(method, pattern), 'outside', method + ' ' + pattern);
    const sources = await raw({ path: '/api/v1/sources', headers: { cookie: gateCookie() } });
    assert.equal(sources.status, 200);
  });

  test("a packaged build (debug page off): the source routes are internal, and the window's request answers 404 before any session", async () => {
    const table = new RouteTable({ debug: false });
    for (const [method, pattern] of SOURCE_ROUTES) assert.equal(table.classify(method, pattern), 'internal', method + ' ' + pattern);
    for (const [method, pattern] of OUTSIDE_ROUTES) assert.equal(table.classify(method, pattern), 'outside', method + ' ' + pattern);
    // The same hooks on an application of the test's own that has upstream's GET /api/v1/sources.
    const { default: Fastify } = await import('fastify');
    const hooks = createShellHooks({ port: 50001, gateSecret: harness.gate.value, internalSecret: harness.internal.value, debug: false });
    const app = Fastify();
    hooks.configure(app);
    app.get('/api/v1/sources', async () => ({ items: [] }));
    try {
      const headers = { host: '127.0.0.1:50001', cookie: GATE_COOKIE + '=' + harness.gate.value };
      const outside = await app.inject({ method: 'GET', url: '/api/v1/sources', headers });
      assert.equal(outside.statusCode, 404);
      assert.equal(JSON.parse(outside.payload).error.causeCategory, 'not_found');
      const inside = await app.inject({ method: 'GET', url: '/api/v1/sources', headers: { ...headers, [harness.internal.header]: harness.internal.value } });
      assert.equal(inside.statusCode, 200);
    } finally {
      await app.close();
    }
  });

  test('the closed official plugin index stays closed behind the gate', async () => {
    const check = await raw({ method: 'POST', path: '/api/v1/source-packages/check', headers: { cookie: gateCookie(), origin: backend().origin }, body: {} });
    assert.equal(check.status, 404);
    const official = await raw({ method: 'POST', path: '/api/v1/source-packages/repository', headers: { cookie: gateCookie(), origin: backend().origin }, body: { url: 'https://repo.jfox-mock.test/index.json', official: true } });
    assert.equal(official.status, 403);
  });
});

describe('J3: the Content-Security-Policy', () => {
  test("upstream's policy at the pin is the one the shell transforms; the result drops https: from img-src and adds worker-src 'self'", () => {
    const vendored = readFileSync(join(desktopRoot, 'backend/apps/api/src/index.ts'), 'utf8');
    assert.ok(vendored.includes(UPSTREAM_CSP), 'the vendored index.ts sets exactly UPSTREAM_CSP');
    assert.equal(JFOX_CSP, jfoxCsp(UPSTREAM_CSP));
    const directives = Object.fromEntries(JFOX_CSP.split('; ').map((directive) => [directive.split(' ')[0], directive.split(' ').slice(1)]));
    assert.deepEqual(directives['img-src'], ["'self'", 'data:', 'blob:']);
    assert.deepEqual(directives['worker-src'], ["'self'"]);
    assert.deepEqual(directives['script-src'], ["'self'"]);
    assert.deepEqual(directives['connect-src'], ["'self'"]);
    assert.deepEqual(directives['media-src'], ["'self'", 'blob:']);
  });

  test('every kind of answer carries the JFox policy', async () => {
    const answers = [
      await raw({ path: '/', headers: { cookie: gateCookie() } }),
      await raw({ path: '/api/v1/session', headers: { cookie: gateCookie() } }),
      await raw({ path: '/__jfox/debug/', headers: { cookie: gateCookie() } }),
      await raw({ path: '/api/v1/sources' }),
      await raw({ path: '/api/v1/history', headers: { cookie: gateCookie() } }),
      await raw({ path: '/no-such-file.js', headers: { cookie: gateCookie() } }),
    ];
    for (const answer of answers) assert.equal(answer.headers['content-security-policy'], JFOX_CSP, 'status ' + answer.status);
    assert.deepEqual(answers.map((answer) => answer.status), [200, 200, 200, 401, 404, 404]);
  });

  test('the window enforces it: a remote image and a blob worker are refused before any request', async () => {
    const ui = shell.ui;
    const violations = await inPage(
      ui,
      `new Promise((resolve) => {
        const seen = [];
        const listener = (event) => seen.push(event.effectiveDirective + ' ' + event.blockedURI.split(':')[0]);
        document.addEventListener('securitypolicyviolation', listener);
        const image = new Image();
        image.src = 'https://img.jfox-mock.test/covers/m101.png';
        try { new Worker(URL.createObjectURL(new Blob(['postMessage(1)'], { type: 'text/javascript' }))); } catch (error) { seen.push('worker threw ' + error.name); }
        setTimeout(() => { document.removeEventListener('securitypolicyviolation', listener); resolve(seen); }, 600);
      })`,
    );
    assert.ok(violations.includes('img-src https'), JSON.stringify(violations));
    assert.ok(violations.some((line) => line.startsWith('worker-src')), JSON.stringify(violations));
  });
});

describe('the double pass through upstream rate limiter', () => {
  test('2,400 reads in a minute of a JFox route that makes 3 inner calls all succeed; the next one gets 429', async () => {
    const { core, hooks, origin } = backend();
    const app = core.app;
    const host = new URL(origin).host;
    // A fresh client address, so that no earlier request of these suites counts. A real
    // socket from another loopback address would need a loopback alias, which is a
    // privileged change; app.inject runs the same hooks with the address it is given.
    const session = await app.inject({ method: 'GET', url: '/api/v1/session', remoteAddress: '127.0.0.76', headers: { host, cookie: gateCookie() } });
    const sessionCookie = session.headers['set-cookie'];
    const pair = [sessionCookie].flat().find((line) => String(line).startsWith('hp_session='));
    assert.ok(pair, 'a session for the test client');
    const cookie = gateCookie() + '; ' + String(pair).split(';')[0];
    const before = hooks.innerCalls();
    const started = Date.now();
    const statuses = new Map();
    let next = 0;
    const one = async () => {
      while (next < 2400) {
        next++;
        const response = await app.inject({ method: 'GET', url: '/api/v1/jfox/debug/overview', remoteAddress: '127.0.0.77', headers: { host, cookie, accept: 'application/json' } });
        statuses.set(response.statusCode, (statuses.get(response.statusCode) ?? 0) + 1);
      }
    };
    await Promise.all(Array.from({ length: 12 }, one));
    const elapsed = Date.now() - started;
    assert.ok(elapsed < 55_000, 'the 2,400 requests must fit into one rate-limit minute (took ' + elapsed + ' ms)');
    assert.deepEqual([...statuses], [[200, 2400]]);
    assert.equal(hooks.innerCalls() - before, 7200, 'three inner calls each');
    const refused = await app.inject({ method: 'GET', url: '/api/v1/jfox/debug/overview', remoteAddress: '127.0.0.77', headers: { host, cookie, accept: 'application/json' } });
    assert.equal(refused.statusCode, 429);
    assert.equal(JSON.parse(refused.payload).error.code, 'RATE_LIMITED');
    assert.equal(hooks.innerCalls() - before, 7200, 'the refused request made no inner call');
    console.log('# 2,400 JFox requests with 7,200 inner calls in ' + elapsed + ' ms; request 2,401 answered 429');
  });
});

describe('the UI window and its preload', () => {
  test('the window shows the served interface and window.jfoxDesktop has three strings and nothing else', async () => {
    const ui = shell.ui;
    assert.ok(ui && !ui.isDestroyed());
    assert.equal(new URL(ui.webContents.getURL()).origin, backend().origin);
    const bridge = await inPage(
      ui,
      `({
        keys: Object.getOwnPropertyNames(window.jfoxDesktop).sort(),
        frozen: Object.isFrozen(window.jfoxDesktop),
        values: { ...window.jfoxDesktop },
        types: Object.values(window.jfoxDesktop).map((value) => typeof value),
        require: typeof window.require, process: typeof window.process, module: typeof window.module, ipc: typeof window.ipcRenderer,
        shellAttribute: document.documentElement.dataset.shell ?? null,
        platformAttribute: document.documentElement.dataset.platform ?? null,
      })`,
    );
    assert.deepEqual(bridge.keys, ['platform', 'shell', 'version']);
    assert.equal(bridge.frozen, true);
    assert.deepEqual(bridge.values, { shell: 'electron', platform: process.platform, version: electron.app.getVersion() });
    assert.deepEqual(bridge.types, ['string', 'string', 'string']);
    assert.deepEqual([bridge.require, bridge.process, bridge.module, bridge.ipc], ['undefined', 'undefined', 'undefined', 'undefined']);
    if ((await backend().files.uiState()) === 'ui-build') assert.deepEqual([bridge.shellAttribute, bridge.platformAttribute], ['desktop', process.platform]);
  });

  test('the UI partition holds the gate cookie as an HttpOnly, SameSite=Strict session cookie', async () => {
    const cookies = await electron.session.fromPartition('persist:jfox-ui').cookies.get({ url: backend().origin, name: harness.gate.cookie });
    assert.equal(cookies.length, 1);
    assert.deepEqual([cookies[0].httpOnly, cookies[0].sameSite, cookies[0].session, cookies[0].value === harness.gate.value], [true, 'strict', true, true]);
    // The page cannot read it.
    assert.equal(await inPage(shell.ui, 'document.cookie.includes(' + JSON.stringify(harness.gate.cookie) + ')'), false);
  });

  test('navigation away from the app origin is refused', async () => {
    const ui = shell.ui;
    const before = ui.webContents.getURL();
    await inPage(ui, "setTimeout(() => { location.href = 'https://other.jfox-mock.test/'; }, 0); true");
    await new Promise((resolve) => setTimeout(resolve, 500));
    assert.equal(new URL(ui.webContents.getURL()).origin, backend().origin);
    assert.equal(ui.webContents.getURL().split('#')[0], before.split('#')[0]);
  });
});

describe('static files', () => {
  test('/ is the UI build; a path without an extension also gets it; assets come with their type', async () => {
    if ((await backend().files.uiState()) !== 'ui-build') return;
    const index = readFileSync(join(desktopRoot, '..', 'apps', 'ui', 'dist', 'index.html'), 'utf8');
    const root = await raw({ path: '/', headers: { cookie: gateCookie() } });
    assert.equal(root.text, index);
    assert.equal(root.headers['cache-control'], 'no-cache');
    const deep = await raw({ path: '/title/JFX-204', headers: { cookie: gateCookie() } });
    assert.equal(deep.text, index);
    const asset = index.match(/(?:src|href)="\.?(\/assets\/[^"]+\.js)"/)?.[1];
    assert.ok(asset, 'index.html names a script under /assets/');
    const script = await raw({ path: asset, headers: { cookie: gateCookie() } });
    assert.equal(script.status, 200);
    assert.match(String(script.headers['content-type']), /^text\/javascript/);
  });

  test('dot segments, sidecar files and files outside the roots are refused', async () => {
    for (const path of ['/._index.html', '/assets/._x.js', '/%2e%2e/package.json', '/assets/%2e%2e/%2e%2e/package.json', '/assets/..%2f..%2fpackage.json', '/%5c..%5cpackage.json', '/.env', '/__jfox/debug/%2e%2e/%2e%2e/package.json', '/__jfox/vendor/hls/hls.js', '/__jfox/vendor/hls/package.json', '/missing.css']) {
      const response = await raw({ path, headers: { cookie: gateCookie() } });
      assert.equal(response.status, 404, path);
    }
  });

  test('without a UI build "/" is the placeholder page; without the debug switch the debug page does not exist, while the backend identity and the hls.js files do', async () => {
    // The same file handler as the app's, on a Fastify instance of the test's own, given a
    // UI directory that does not exist (the real apps/ui/dist belongs to another team).
    const { default: Fastify } = await import('fastify');
    const files = createStaticFiles({ uiDir: join(desktopRoot, '.tmp', 'no-such-ui-build'), shellDir: shell.paths.shellDir, hlsDir: shell.paths.hlsDir, debug: false });
    const app = Fastify();
    app.setNotFoundHandler((request, reply) => files.handle(request, reply));
    try {
      const root = await app.inject({ method: 'GET', url: '/' });
      assert.equal(root.statusCode, 200);
      assert.match(root.payload, /data-jfox-placeholder/);
      assert.equal(await files.uiState(), 'placeholder');
      for (const url of ['/assets/app.js', '/title/x', '/__jfox/debug/', '/__jfox/debug/debug.js']) assert.equal((await app.inject({ method: 'GET', url })).statusCode, 404, url);
      for (const url of ['/__jfox/vendor/hls/hls.min.js', '/__jfox/vendor/hls/hls.worker.js']) assert.equal((await app.inject({ method: 'GET', url })).statusCode, 200, url);
      const env = await app.inject({ method: 'GET', url: '/__jfox/env.json' });
      assert.deepEqual([env.statusCode, env.headers['cache-control'], JSON.parse(env.payload)], [200, 'no-store', { backend: 'jfox', version: 1 }]);
    } finally {
      await app.close();
    }
  });

  test('the debug page, the two hls.js files and the backend identity are served in a development build', async () => {
    for (const path of ['/__jfox/debug/', '/__jfox/debug/debug.js', '/__jfox/debug/debug.css', '/__jfox/vendor/hls/hls.min.js', '/__jfox/vendor/hls/hls.worker.js', '/__jfox/env.json']) {
      const response = await raw({ path, headers: { cookie: gateCookie() } });
      assert.equal(response.status, 200, path);
    }
  });
});

describe('links out of the window', () => {
  test("a page of JFox's own repository goes to the system browser, anything else nowhere, and no window opens", async () => {
    const opened = [];
    setLinkOpener((address) => opened.push(address));
    const windows = electron.BrowserWindow.getAllWindows().length;
    const project = 'https://github.com/arniar-mk/JFox/releases/tag/v0.2.0';
    // A link as the interface draws it (Row, external), and a script's window.open.
    await inPage(shell.ui, `(() => {
      for (const href of ${JSON.stringify([project, 'https://elsewhere.example/', 'file:///etc/hosts'])}) {
        const link = Object.assign(document.createElement('a'), { href, target: '_blank', rel: 'noopener noreferrer' });
        document.body.append(link);
        link.click();
        link.remove();
      }
      window.open('https://elsewhere.example/');
    })()`);
    await until(() => opened.length > 0, { label: 'the link to reach the opener' });
    assert.deepEqual(opened, [project]);
    assert.equal(electron.BrowserWindow.getAllWindows().length, windows);
  });
});

describe('startup', () => {
  test('the four self-tests passed before the window opened: runner lock, node:sqlite, runner, volume key', () => {
    assert.deepEqual(
      shell.selfTests.map((result) => [result.name, result.ok]),
      [
        ['runner-lock', true],
        ['sqlite', true],
        ['runner', true],
        ['key', true],
      ],
    );
    for (const result of shell.selfTests) console.log('# self-test ' + result.name + ': ' + result.detail + ' (' + result.ms + ' ms)');
  });

  test('the server listens on 127.0.0.1 only, on the port in config.json', async () => {
    const address = backend().core.app.server.address();
    assert.equal(address.address, '127.0.0.1');
    const config = JSON.parse(readFileSync(shell.paths.config, 'utf8'));
    assert.equal(address.port, config.port);
    assert.notEqual(address.port, 8787);
    await until(() => shell.ui && !shell.ui.webContents.isLoading(), { label: 'the UI window to finish loading' });
  });
});

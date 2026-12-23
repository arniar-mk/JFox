// What the built backend must do after patches P1-P10 and with the JFox stubs in place.
// Needs `pnpm build:backend`. Everything runs in memory or in a temporary directory; no
// request leaves the machine and no window is opened.
import assert from 'node:assert/strict';
import { existsSync, lstatSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const desktop = fileURLToPath(new URL('../', import.meta.url));
const scratch = mkdtempSync(join(tmpdir(), 'jfox-backend-'));
const previousDirectory = process.cwd();
before(() => {
  // In-memory mode derives a data directory from the working directory; keep it out of the repository.
  process.chdir(scratch);
  process.env.WEB_DATA_KEY_DIR = join(scratch, 'keys');
});
after(() => {
  process.chdir(previousDirectory);
  rmSync(scratch, { recursive: true, force: true });
});

const j = (...pieces) => pieces.join('');
const isSidecar = (name) => name.startsWith('._') || name === '.DS_Store';

// ------------------------------------------------------------------ links and closure

test('package links resolve to the one real module in backend/', async () => {
  const linked = await import('@hentai-park/source-host');
  const direct = await import('../backend/packages/source-host/dist/index.js');
  assert.equal(linked.HostError, direct.HostError, 'same class object, so instanceof works across packages');
  assert.equal(linked.SourceHost, direct.SourceHost);
  const catalog = await import('@hentai-park/api/catalog');
  assert.equal(typeof catalog.SourceCatalog, 'function');
  const database = await import('@hentai-park/api/database');
  assert.equal(typeof database.AppDatabase, 'function');
});

test('nothing in the package links or the runner closure is a symlink', () => {
  const visit = (directory) => {
    for (const name of readdirSync(directory)) {
      if (isSidecar(name)) continue;
      const path = join(directory, name);
      const info = lstatSync(path);
      assert.ok(!info.isSymbolicLink(), path + ' is a real file or directory');
      if (info.isDirectory()) visit(path);
    }
  };
  visit(join(desktop, 'node_modules/@hentai-park'));
  visit(join(desktop, 'backend/apps/source-runner/node_modules'));
});

test('the runner closure holds exactly the packages the runner needs', () => {
  const root = join(desktop, 'backend/apps/source-runner/node_modules');
  const names = [];
  for (const name of readdirSync(root).filter((item) => !isSidecar(item))) {
    if (name.startsWith('@')) for (const inner of readdirSync(join(root, name)).filter((item) => !isSidecar(item))) names.push(name + '/' + inner);
    else names.push(name);
  }
  assert.deepEqual(names.sort(), [
    '@hentai-park/source-contract',
    '@hentai-park/source-runtime',
    '@jitl/quickjs-ffi-types',
    '@jitl/quickjs-wasmfile-debug-asyncify',
    '@jitl/quickjs-wasmfile-debug-sync',
    '@jitl/quickjs-wasmfile-release-asyncify',
    '@jitl/quickjs-wasmfile-release-sync',
    'quickjs-emscripten',
    'quickjs-emscripten-core',
  ]);
  assert.ok(existsSync(join(desktop, 'backend/assets/runtime/polyfills.js')), 'polyfills.js is built');
});

// ------------------------------------------------------------------ P1

test('P1: source-host exports configureRunnerProcess', async () => {
  const host = await import('@hentai-park/source-host');
  assert.equal(typeof host.configureRunnerProcess, 'function');
  host.configureRunnerProcess({}); // unset: upstream's behaviour
});

// ------------------------------------------------------------------ P2

test('P2: the tunnel accepts the proxy placeholder only while an instance proxy is configured', async () => {
  const { createBrowserTunnel } = await import('@hentai-park/browser-worker');
  const { configureHttpProxy } = await import('@hentai-park/source-host');
  const tunnel = await createBrowserTunnel();
  try {
    const target = new URL('https://site.jfox-mock.test/');
    const placeholder = [{ address: 'proxy-remote', family: 0 }];
    assert.throws(() => tunnel.approve(target, placeholder), /invalid pinned destination/, 'refused without a proxy (upstream behaviour)');
    assert.throws(() => tunnel.approve(target, [{ address: '127.0.0.1', family: 4 }]), /invalid pinned destination/);
    configureHttpProxy('http://127.0.0.1:9', { allowLocal: true }); // nothing connects in this test
    try {
      tunnel.approve(target, placeholder);
      assert.throws(() => tunnel.approve(target, [{ address: '127.0.0.1', family: 4 }]), /invalid pinned destination/, 'a private address is still refused');
      assert.throws(() => tunnel.approve(new URL('http://site.jfox-mock.test/'), placeholder), /invalid pinned destination/, 'http is still refused');
    } finally {
      configureHttpProxy(undefined);
    }
    assert.throws(() => tunnel.approve(target, placeholder), /invalid pinned destination/, 'refused again once the proxy is removed');
  } finally {
    await tunnel.close();
  }
});

// ------------------------------------------------------------------ P3

function fakeProtocolSession() {
  const listeners = new Map();
  const sent = [];
  return {
    sent,
    session: {
      async send(method, parameters) {
        sent.push({ method, parameters });
        if (method === 'Page.getFrameTree') return { frameTree: { frame: { id: 'main', url: 'about:blank' }, childFrames: [] } };
        return {};
      },
      on(event, handler) {
        listeners.set(event, [...(listeners.get(event) ?? []), handler]);
      },
    },
    emit(event, payload) {
      for (const handler of listeners.get(event) ?? []) handler(payload);
    },
  };
}

test('P3: client-hint headers pass through interception unchanged', async () => {
  const { interceptRequests } = await import('../backend/apps/browser-worker/dist/interception.js');
  // The brand upstream used to rewrite. JFox must send whatever Chromium wrote.
  const brand = j('"Headless', 'Chrome";v="156", "Not A Brand";v="24"');
  const requestHeaders = { 'sec-ch-ua': brand, 'sec-ch-ua-platform': '"macOS"', accept: 'text/html' };
  const paused = (requestId) => ({
    requestId,
    frameId: 'main',
    resourceType: 'Document',
    request: { url: 'https://site.jfox-mock.test/', method: 'GET', headers: requestHeaders },
  });

  // 1. The policy handler continues with the headers it was given: no override is sent at all.
  {
    const fake = fakeProtocolSession();
    await interceptRequests(fake.session, async (route) => route.continueRequest(await route.request().allHeaders()), async () => []);
    fake.emit('Fetch.requestPaused', paused('r1'));
    await new Promise((resolve) => setTimeout(resolve, 20));
    const continued = fake.sent.filter((item) => item.method === 'Fetch.continueRequest');
    assert.equal(continued.length, 1);
    assert.deepEqual(continued[0].parameters, { requestId: 'r1' }, 'no headers override, so Chromium sends its own client hints');
    assert.ok(!fake.sent.some((item) => item.method === 'Fetch.failRequest'));
  }

  // 2. The handler changes another header: the override carries the client hints exactly as they were.
  {
    const fake = fakeProtocolSession();
    await interceptRequests(fake.session, async (route) => route.continueRequest({ ...(await route.request().allHeaders()), referer: 'https://site.jfox-mock.test/list' }), async () => []);
    fake.emit('Fetch.requestPaused', paused('r2'));
    await new Promise((resolve) => setTimeout(resolve, 20));
    const continued = fake.sent.filter((item) => item.method === 'Fetch.continueRequest');
    assert.equal(continued.length, 1);
    const sentHeaders = Object.fromEntries(continued[0].parameters.headers.map((header) => [header.name, header.value]));
    assert.equal(sentHeaders['sec-ch-ua'], brand, 'brand list is not rewritten');
    assert.equal(sentHeaders['sec-ch-ua-platform'], '"macOS"');
    assert.equal(sentHeaders.referer, 'https://site.jfox-mock.test/list');
  }
});

// ------------------------------------------------------------------ P4 and the browser stubs

test('P4: the executor has no navigate-and-replay path left', () => {
  const compiled = readFileSync(join(desktop, 'backend/apps/browser-worker/dist/network-executor.js'), 'utf8');
  assert.ok(compiled.includes("'target-response'"), 'a refused in-page request still fails with the target-response stage');
  assert.ok(!compiled.includes('target-recovery'), 'the stage of the removed navigation is gone');
  assert.ok(!compiled.includes('target-replay'), 'the stage of the removed replay is gone');
  assert.ok(compiled.includes("from './page-shim.js'") === false, 'the shim import is type-only and leaves no runtime import');
});

test('P4, P5: page scripts are the read-only probes of probes.ts, and nothing else can be sent to a page', async () => {
  const worker = await import('@hentai-park/browser-worker');
  assert.deepEqual([...worker.READ_ONLY_PROBE_NAMES], ['inPageResourceFetch', 'documentIsHtml', 'documentSnapshot', 'inPageFetch', 'completionSnapshot', 'localStorageRead', 'locatorCount', 'confirmState']);
  assert.ok(Object.isFrozen(worker.READ_ONLY_PROBES));
  for (const name of worker.READ_ONLY_PROBE_NAMES) {
    const probe = worker.READ_ONLY_PROBES[name];
    assert.ok(worker.isReadOnlyProbe(probe), name);
    assert.equal(worker.probeSource(probe), probe.toString(), name);
  }
  // Anything else is refused at run time, whatever its type claims.
  for (const other of [() => true, Object.defineProperty(() => true, 'name', { value: 'documentIsHtml' }), worker.READ_ONLY_PROBES.documentIsHtml.bind(null), 'document.title', undefined]) {
    assert.equal(worker.isReadOnlyProbe(other), false);
    assert.throws(() => worker.probeSource(other), { code: 'UNSUPPORTED' });
  }
  // The probes only read: no click, submit, focus, field write, editing command or synthetic event.
  const writes = new RegExp(['\\.cli' + 'ck\\(', 'dispatch' + 'Event', '\\.fo' + 'cus\\(', '\\.val' + 'ue\\s*=(?!=)', '\\.chec' + 'ked\\s*=', 'exec' + 'Command', 'Sub' + 'mit', 'new\\s+\\w*Ev' + 'ent\\('].join('|'));
  for (const name of worker.READ_ONLY_PROBE_NAMES) assert.doesNotMatch(worker.probeSource(worker.READ_ONLY_PROBES[name]), writes, name);
  // The vendored call sites name a probe; no function literal is passed to evaluate any more.
  for (const file of ['backend/apps/browser-worker/dist/network-executor.js', 'backend/apps/api/dist/source-login.js']) {
    const compiled = readFileSync(join(desktop, file), 'utf8');
    const calls = [...compiled.matchAll(/\.evaluate\(\s*([^,)\s]+)/g)].map((match) => match[1]);
    assert.ok(calls.length >= 2, file);
    for (const argument of calls) assert.match(argument, /^READ_ONLY_PROBES\.\w+$/, file);
  }
});

test("P8, P9: no address of upstream's official plugin index anywhere in backend/ (sources, builds, runner closure)", async () => {
  const hits = [];
  const visit = (directory) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (isSidecar(entry.name)) continue;
      const path = join(directory, entry.name);
      if (entry.isDirectory()) visit(path);
      else if (entry.isFile() && readFileSync(path).includes(j('githubuser', 'content'))) hits.push(path.slice(desktop.length));
    }
  };
  visit(join(desktop, 'backend'));
  assert.deepEqual(hits, []);
  const { officialRepositories } = await import('@hentai-park/domain-model');
  assert.deepEqual(officialRepositories, { base: '', legacyBase: '', channels: [], tagTranslations: 'tag-translations' });
  // An entry offered as an official asset is refused: nothing is recognised as one.
  const { parseSourceRepository } = await import('@hentai-park/api/source-packages');
  const entry = { key: 'jfoxmock', name: 'Mock', version: '0.0.1', url: 'https://repo.jfox-mock.test/jfoxmock.js', sha256: 'a'.repeat(64), apiVersion: 2, minAppVersion: '0.15.0' };
  const official = parseSourceRepository({ apiVersion: 2, sources: [entry] }, true);
  assert.deepEqual([official.entries, official.failures], [[], { jfoxmock: 'INVALID_ENTRY' }]);
  assert.equal(parseSourceRepository({ apiVersion: 2, sources: [entry] }, false).entries.length, 1, 'the same entry from a repository the user entered is read');
});

test('browser transport stubs: contexts are UNSUPPORTED until M6, and there is no BrowserWorker to construct', async () => {
  const worker = await import('@hentai-park/browser-worker');
  await assert.rejects(() => worker.createGuardedContext({ domains: ['site.jfox-mock.test'] }), { code: 'UNSUPPORTED' });
  assert.equal(worker.BrowserWorker, undefined, 'type only');
  assert.equal(worker.BrowserSession, undefined, 'type only');
  assert.equal(worker.playwrightFactory, undefined);
  assert.equal(typeof worker.BrowserNetworkExecutor, 'function');
  assert.equal(
    worker.chromiumUserAgent('156.0.8078.129', 'darwin'),
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.8078.129 Safari/537.36',
  );
});

// ------------------------------------------------------------------ P5

test('P5: SourceLogins has no frame relay and no input relay; create() asks for a visible context', async () => {
  const { default: Fastify } = await import('fastify');
  const { SourceLogins, registerSourceLoginRoutes } = await import('@hentai-park/api/source-login');
  assert.equal(SourceLogins.prototype.frame, undefined);
  assert.equal(SourceLogins.prototype.control, undefined);
  assert.equal(typeof SourceLogins.prototype.status, 'function');
  assert.equal(typeof SourceLogins.prototype.complete, 'function');

  const app = Fastify();
  registerSourceLoginRoutes(app, { closeAll: async () => {} }, { sessionId: () => 'session' });
  await app.ready();
  assert.equal(app.hasRoute({ method: 'GET', url: '/api/v1/source-logins/:id/frame' }), false);
  assert.equal(app.hasRoute({ method: 'POST', url: '/api/v1/source-logins/:id/control' }), false);
  assert.equal(app.hasRoute({ method: 'GET', url: '/api/v1/source-logins/:id/status' }), true);
  assert.equal(app.hasRoute({ method: 'POST', url: '/api/v1/source-logins/:id/complete' }), true);
  assert.equal(app.hasRoute({ method: 'POST', url: '/api/v1/sources/:key/verify-browser' }), true);
  await app.close();

  // create() hands the factory visible:true and a purpose, and returns no frame address.
  const manifest = { key: 'jfoxtrivial', domains: ['site.jfox-mock.test'], homepage: 'https://site.jfox-mock.test/' };
  const host = { registry: { get: () => ({ enabled: true, manifest, sha256: 'x'.repeat(64) }) }, browserCookies: async () => [] };
  let received;
  const page = { on() {}, mainFrame: () => ({}), goto: async () => {}, url: () => manifest.homepage };
  const factory = async (options) => {
    received = options;
    return { context: { cookies: async () => [], pages: () => [page] }, page, activePage: page, resetError() {}, close: async () => {} };
  };
  const logins = new SourceLogins(host, factory, {});
  const created = await logins.create('jfoxtrivial', 'owner', true);
  assert.equal(received.visible, true);
  assert.equal(received.purpose, 'verification');
  assert.equal(created.state, 'active');
  assert.ok(!('frameUrl' in created));
  await logins.closeAll();
});

// ------------------------------------------------------------------ P6

test('P6: the automated "verify" operation answers UNSUPPORTED', async () => {
  const { SourceOperations } = await import('@hentai-park/api/source-operations');
  const manifest = {
    key: 'jfoxtrivial',
    domains: ['site.jfox-mock.test'],
    homepage: 'https://site.jfox-mock.test/',
    network: { confirmation: { selector: '#gate' } },
  };
  const host = { registry: { get: () => ({ enabled: true, manifest }), list: () => [] } };
  const operations = new SourceOperations(host, undefined, [], scratch);
  await assert.rejects(() => operations.execute('jfoxtrivial', 'verify', {}), { code: 'UNSUPPORTED', statusCode: 422 });
});

// ------------------------------------------------------------------ P7 and the API stubs

test('P7: configure runs before upstream hooks, extend after; a fresh database lists zero sources', async () => {
  const { buildApp } = await import('@hentai-park/api');
  const { AppDatabase } = await import('@hentai-park/api/database');
  const order = [];
  const app = buildApp(new AppDatabase(':memory:'), undefined, {
    configure(instance) {
      order.push('configure');
      instance.addHook('onRequest', async (request, reply) => {
        if (request.url.startsWith('/refused')) return reply.code(401).send({ refused: true });
      });
    },
    extend(instance) {
      order.push('extend');
      instance.get('/api/v1/jfox/ping', async () => ({ pong: true }));
    },
  });
  try {
    await app.ready();
    assert.deepEqual(order, ['configure', 'extend']);

    // A request the embedding application refuses never reaches upstream's session hook.
    const refused = await app.inject({ method: 'GET', url: '/refused' });
    assert.equal(refused.statusCode, 401);
    assert.equal(refused.headers['set-cookie'], undefined, 'no upstream session was created');

    // A route added in extend sits behind upstream's hooks (a local-mode session is issued).
    const ping = await app.inject({ method: 'GET', url: '/api/v1/jfox/ping', headers: { host: '127.0.0.1:1' } });
    assert.equal(ping.statusCode, 200);
    assert.deepEqual(ping.json(), { pong: true });
    assert.match(String(ping.headers['set-cookie']), /hp_session=/);

    const sources = await app.inject({ method: 'GET', url: '/api/v1/sources', headers: { host: '127.0.0.1:1' } });
    assert.equal(sources.statusCode, 200);
    assert.deepEqual(sources.json().items, [], 'no bundled or pre-installed source');

    // The stubs registered nothing.
    assert.equal(app.hasRoute({ method: 'POST', url: '/api/v1/live/:source/:workId/chat' }), false, 'live-chat stub');
    assert.equal(app.hasRoute({ method: 'GET', url: '/api/v1/tag-packs/available' }), false, 'translation stub');
    assert.equal(app.hasRoute({ method: 'GET', url: '/api/v1/source-logins/:id/frame' }), false);
  } finally {
    await app.close();
  }
});

// ------------------------------------------------------------------ P10

test('P10: with a thousand places kept in lists, the oldest makes room for a new one', async () => {
  const { SourceCatalog } = await import('@hentai-park/api/catalog');
  const { AppDatabase } = await import('@hentai-park/api/database');
  const manifest = {
    key: 'jfoxtrivial',
    version: '0.0.1',
    type: 'video',
    domains: ['site.jfox-mock.test'],
    homepage: 'https://site.jfox-mock.test/',
    capabilities: { search: true, feed: true },
    feeds: [{ key: 'new' }],
  };
  const record = { source: 'jfoxtrivial', enabled: true, manifest, packagePath: 'jfoxtrivial-0.0.1' };
  const host = {
    registry: { get: () => record, list: () => [record] },
    invoke: async (_manifest, _package, _method, { page }) => ({ items: [{ id: 'w' + page, title: 'Film ' + page }], hasNext: true }),
  };
  const catalog = new SourceCatalog(new AppDatabase(':memory:'), host);
  const lists = {
    search: (cursor) => catalog.search({ query: 'film', scope: 'title', source: 'jfoxtrivial', limit: 1, cursor }),
    feed: (cursor) => catalog.browse({ source: 'jfoxtrivial', feed: 'new', limit: 1, cursor }),
  };
  for (const [name, list] of Object.entries(lists)) {
    const places = [];
    for (let i = 0; i <= 1000; i++) places.push((await list()).page.nextCursor);
    assert.equal(new Set(places).size, 1001, name + ': every list has a place to go on from');
    await assert.rejects(() => list(places[0]), { code: 'BAD_REQUEST' }, name + ': the oldest begins again');
    for (const place of [places[1], places.at(-1)]) assert.deepEqual((await list(place)).items.map((item) => item.workId), ['w2'], name);
  }
});

test('API stubs: lifecycle calls do nothing, work calls throw UNSUPPORTED', async () => {
  const { WebDaemon } = await import('@hentai-park/api/daemon');
  const daemon = new WebDaemon();
  await daemon.start('a', 'b', 'c');
  await daemon.close();
  await assert.rejects(() => daemon.forward({}, {}, 'history', {}), { code: 'UNSUPPORTED' });

  const { Maintenance } = await import('@hentai-park/api/maintenance');
  let called = 0;
  const maintenance = new Maintenance({}, scratch, async () => void called++, async () => void called++, () => void called++, async () => void called++);
  maintenance.start();
  await new Promise((resolve) => setTimeout(resolve, 30));
  await maintenance.stop();
  assert.equal(called, 0, 'no library check, no official-index check, no backup');

  const backup = await import('@hentai-park/api/backup');
  assert.throws(() => backup.exportBackup({}), { code: 'UNSUPPORTED' });
  const encryption = await import('@hentai-park/api/backup-encryption');
  await assert.rejects(() => encryption.sealBackup(Buffer.alloc(1), 'json', 'x'), { code: 'UNSUPPORTED' });
});

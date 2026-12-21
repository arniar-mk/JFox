// Milestone M3, "Headless core: add, install, enable, browse (native path)", on route P.
//
// The core (upstream's SourceHost, registry, journal, database, catalog and buildApp,
// wired by packages/core) runs in this process with no browser executor. The mock
// source's CONNECT router is its HTTP proxy. Everything goes through the core's
// loopback HTTP API, as the UI will; the tests read the mock's own log to see what
// really left the core.
//
// The tests in this file build on each other and run in order.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { VolumeKey } from '@hentai-park/api/data-key';
import {
  apiClient,
  createCore,
  installFromRepository,
  makeDirs,
  mockRequests,
  OTHER,
  PLUGIN_COMPATIBILITY_VERSION,
  previewFromRepository,
  processesMentioning,
  routeP,
  runtimeLabel,
  SITE,
  startMock,
  UPDATE_PERMISSION_DELTA,
} from './helpers.mjs';

const codes = (items) => items.map((item) => item.workCode);
const errorOf = (response) => [response.status, response.error?.code];

describe(`M3 headless core on route P (${runtimeLabel})`, () => {
  let mock, dirs, core, api;
  const savedEnvironment = {};
  // Upstream's start script read these. The core must ignore every one of them.
  const hostileEnvironment = {
    HTTPS_PROXY: 'http://127.0.0.1:9',
    HTTP_PROXY: 'http://127.0.0.1:9',
    https_proxy: 'http://127.0.0.1:9',
    WEB_HTTP_PROXY: 'http://127.0.0.1:9',
    WEB_SESSION_MODE: 'server',
    DATA_DIR: path.join(os.tmpdir(), 'jfox-must-not-be-used'),
    WEB_DB_PATH: path.join(os.tmpdir(), 'jfox-must-not-be-used.sqlite'),
  };

  const start = async () => {
    core = await createCore({ dataDir: dirs.dataDir, keyDir: dirs.keyDir, network: routeP(mock) });
    const { origin } = await core.listen();
    api = apiClient(origin);
  };
  const sources = async () => (await api.get('/api/v1/sources')).json.items;
  const summary = () => mock.control('GET', '/summary');

  before(async () => {
    for (const [name, value] of Object.entries(hostileEnvironment)) {
      savedEnvironment[name] = process.env[name];
      process.env[name] = value;
    }
    mock = await startMock();
    dirs = makeDirs('m3');
    await start();
  });
  after(async () => {
    await core?.close();
    await mock?.close();
    for (const [name, value] of Object.entries(savedEnvironment)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    const left = dirs ? processesMentioning(dirs.root) : [];
    dirs?.remove();
    assert.deepEqual(left, [], 'a plugin runner of this test is still running');
  });

  test('the core runs with the pinned compatibility version, upstream\'s User-Agent format and no browser', () => {
    assert.equal(core.compatibilityVersion, PLUGIN_COMPATIBILITY_VERSION);
    assert.equal(core.compatibilityVersion, '0.16.1');
    const system = process.platform === 'win32' ? 'Windows NT 10.0; Win64; x64' : process.platform === 'darwin' ? 'Macintosh; Intel Mac OS X 10_15_7' : 'X11; Linux x86_64';
    // Inside Electron: the Chromium this binary really contains. Plain Node: upstream's built-in string.
    const chrome = process.versions.chrome ?? '133.0.0.0';
    assert.equal(core.userAgent, `Mozilla/5.0 (${system}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chrome} Safari/537.36`);
    assert.equal(core.app.server.address().address, '127.0.0.1');
  });

  test('a fresh data directory lists zero sources and nothing has been requested', async () => {
    const list = await api.get('/api/v1/sources');
    assert.equal(list.status, 200);
    assert.deepEqual(list.json.items, []);
    assert.deepEqual(core.host.registry.list(), []);
    assert.deepEqual(fs.readdirSync(core.paths.plugins), []);
    assert.equal(core.db.db.prepare('SELECT COUNT(*) AS n FROM source_registry').get().n, 0);
    // Starting the core sends nothing anywhere: no index, no update check.
    assert.deepEqual((await mock.control('GET', '/log')).entries, []);
    const discovery = await api.get('/api/v1/discovery');
    assert.equal(discovery.status, 200);
    assert.deepEqual([discovery.json.items, discovery.json.sources], [[], []]);
  });

  test('the repository the user adds is listed: seven entries with address, version and SHA-256', async () => {
    const listing = await api.post('/api/v1/source-packages/repository', { url: mock.repositoryUrl });
    assert.equal(listing.status, 200);
    assert.equal(listing.json.url, mock.repositoryUrl);
    assert.deepEqual(listing.json.failures, {});
    assert.deepEqual(
      listing.json.entries.map((entry) => entry.key).sort(),
      ['jfoxmock', 'jfoxmock-badsha', 'jfoxmock-browser', 'jfoxmock-future', 'jfoxmock-gate', 'jfoxmock-meta', 'jfoxmock-min015'],
    );
    for (const entry of listing.json.entries) {
      assert.match(entry.sha256, /^[a-f0-9]{64}$/);
      assert.equal(new URL(entry.url).origin, 'https://repo.jfox-mock.test');
      assert.equal(entry.apiVersion, 2);
    }
    // Listing a repository installs nothing.
    assert.deepEqual(await sources(), []);
  });

  let candidate;
  test('repository preview shows the manifest and the permissions before anything is installed', async () => {
    const preview = await previewFromRepository(api, mock, 'jfoxmock');
    assert.equal(preview.status, 200);
    candidate = preview.json;
    assert.deepEqual(
      [candidate.source, candidate.version, candidate.currentVersion, candidate.currentSha256, candidate.official, candidate.computedSha256],
      ['jfoxmock', '0.0.1', null, null, false, false],
    );
    // The SHA-256 is that of the exact bytes the repository serves.
    assert.equal(candidate.sha256, mock.repository.plugins.v1.sha256);
    const manifest = candidate.manifest;
    assert.deepEqual([manifest.key, manifest.name, manifest.type, manifest.apiVersion, manifest.minAppVersion], ['jfoxmock', 'JFox Mock', 'video', 2, '0.14.0']);
    assert.deepEqual(manifest.domains, ['site.jfox-mock.test', 'cdn.jfox-mock.test']);
    assert.equal(manifest.network.mode, 'auto');
    assert.deepEqual([manifest.media.mode, manifest.media.domains], ['native', ['cdn2.jfox-mock.test']]);
    assert.deepEqual(manifest.capabilities, { feed: true, search: true, detail: true, videos: true });
    assert.deepEqual(candidate.permissions, {
      added: [
        'detail',
        'feed',
        'media-mode:native',
        'media-scope:domains',
        'media:cdn2.jfox-mock.test',
        'network-mode:auto',
        'network:cdn.jfox-mock.test',
        'network:site.jfox-mock.test',
        'search',
        'videos',
      ],
      removed: [],
    });
    // The candidate waits on disk, outside the plugin directory, and is not a source yet.
    assert.deepEqual(fs.readdirSync(path.join(dirs.dataDir, 'plugin-management/previews')), [candidate.candidateId + '.js']);
    assert.deepEqual(fs.readdirSync(core.paths.plugins), []);
    assert.deepEqual(await sources(), []);
  });

  const installBody = (overrides = {}) => ({
    source: candidate.source,
    candidateId: candidate.candidateId,
    expectedSha256: candidate.sha256,
    expectedVersion: candidate.version,
    expectedCurrentVersion: candidate.currentVersion,
    confirmed: true,
    requestKey: api.key('install'),
    ...overrides,
  });

  test('install is refused without confirmed:true', async () => {
    assert.deepEqual(errorOf(await api.post('/api/v1/source-packages/install', installBody({ confirmed: false }))), [409, 'CONFIRM_REQUIRED']);
    const { confirmed: _omitted, ...withoutField } = installBody();
    assert.deepEqual(errorOf(await api.post('/api/v1/source-packages/install', withoutField)), [409, 'CONFIRM_REQUIRED']);
    assert.deepEqual(errorOf(await api.post('/api/v1/source-packages/install', installBody({ confirmed: 'true' }))), [409, 'CONFIRM_REQUIRED']);
    assert.deepEqual(await sources(), []);
  });

  test('install is refused with a wrong SHA-256', async () => {
    // (a) The caller confirms other bytes than the ones that were inspected.
    assert.deepEqual(errorOf(await api.post('/api/v1/source-packages/install', installBody({ expectedSha256: 'a'.repeat(64) }))), [409, 'CONFLICT']);
    // (b) The repository lists a digest the served script does not have.
    const before = fs.readdirSync(path.join(dirs.dataDir, 'plugin-management/previews'));
    assert.deepEqual(errorOf(await previewFromRepository(api, mock, 'jfoxmock-badsha')), [400, 'INVALID_MANIFEST']);
    // (c) A direct address with a digest that does not match.
    const direct = await api.post('/api/v1/source-packages/preview', { url: 'https://repo.jfox-mock.test/plugins/' + mock.repository.plugins.v1.file, sha256: 'b'.repeat(64) });
    assert.deepEqual(errorOf(direct), [400, 'INVALID_MANIFEST']);
    assert.deepEqual(fs.readdirSync(path.join(dirs.dataDir, 'plugin-management/previews')), before, 'refused bytes are not kept');
    assert.deepEqual(await sources(), []);
  });

  test('a plugin with minAppVersion 99.0.0 is refused', async () => {
    assert.deepEqual(errorOf(await previewFromRepository(api, mock, 'jfoxmock-future')), [422, 'INCOMPATIBLE']);
    assert.deepEqual(await sources(), []);
  });

  test('a plugin with minAppVersion 0.15.0 installs: the host is given 0.16.1, not its built-in 0.14.8', async () => {
    const { candidate: min015, installed } = await installFromRepository(api, mock, 'jfoxmock-min015');
    assert.equal(min015.manifest.minAppVersion, '0.15.0');
    assert.deepEqual([installed.source, installed.version, installed.status], ['jfoxmock-min015', '0.0.1', 'completed']);
    assert.deepEqual((await sources()).map((item) => [item.source, item.installed, item.enabled, item.version]), [['jfoxmock-min015', true, true, '0.0.1']]);
  });

  test('the confirmed install succeeds; the plugin is stored under its SHA-256 and the same request key is idempotent', async () => {
    const body = installBody();
    const first = await api.post('/api/v1/source-packages/install', body);
    assert.equal(first.status, 200);
    assert.deepEqual([first.json.source, first.json.version, first.json.sha256, first.json.status], ['jfoxmock', '0.0.1', candidate.sha256, 'completed']);
    const again = await api.post('/api/v1/source-packages/install', body);
    assert.deepEqual([again.status, again.json.status, again.json.sha256], [200, 'completed', candidate.sha256]);
    const file = path.join(core.paths.plugins, candidate.sha256 + '.js');
    assert.equal(createHash('sha256').update(fs.readFileSync(file)).digest('hex'), candidate.sha256);
    const record = core.host.registry.get('jfoxmock');
    assert.deepEqual([record.version, record.sha256, record.enabled, record.origin], ['0.0.1', candidate.sha256, true, { url: candidate.url, repository: mock.repositoryUrl, official: false }]);
    // The used candidate is gone.
    assert.ok(!fs.existsSync(path.join(dirs.dataDir, 'plugin-management/previews', candidate.candidateId + '.js')));
  });

  test('the browser-mode and the metadata plugin install too; the list shows four sources', async () => {
    await installFromRepository(api, mock, 'jfoxmock-browser');
    await installFromRepository(api, mock, 'jfoxmock-meta');
    const list = await sources();
    assert.deepEqual(
      list.map((item) => [item.source, item.installed, item.enabled, item.version]).sort(),
      [
        ['jfoxmock', true, true, '0.0.1'],
        ['jfoxmock-browser', true, true, '0.0.1'],
        ['jfoxmock-meta', true, true, '0.0.1'],
        ['jfoxmock-min015', true, true, '0.0.1'],
      ],
    );
    assert.equal(list.find((item) => item.source === 'jfoxmock-meta').manifest.metadataOnly, true);
    assert.equal(list.find((item) => item.source === 'jfoxmock-browser').manifest.network.mode, 'browser');
    const one = await api.get('/api/v1/sources/jfoxmock');
    assert.deepEqual([one.status, one.json.source, one.json.enabled, one.json.manifest.homepage], [200, 'jfoxmock', true, SITE + '/']);
  });

  test('feed returns the fixtures, page by page (JSON list and HTML list)', async () => {
    const first = await api.get('/api/v1/works?source=jfoxmock&feed=latest');
    assert.equal(first.status, 200);
    assert.deepEqual(codes(first.json.items), ['MOCK-101', 'MOCK-102', 'MOCK-103', 'MOCK-104', 'MOCK-105']);
    const item = first.json.items[0];
    assert.deepEqual(
      [item.source, item.workId, item.title, item.mediaKind, item.category, item.sourceUrl, item.blocked],
      ['jfoxmock', 'm101', 'カラーバーの午後', 'video', 'jav', SITE + '/title/m101', false],
    );
    assert.ok(first.json.page.nextCursor, 'the first page has a next page');
    const second = await api.get('/api/v1/works?source=jfoxmock&feed=latest&cursor=' + encodeURIComponent(first.json.page.nextCursor));
    assert.deepEqual(codes(second.json.items), ['MOCK-106', 'MOCK-107', 'MOCK-108', 'MOCK-109', 'MOCK-110']);
    // The HTML list is parsed inside the sandboxed runner with upstream's DOM polyfill.
    const html = await api.get('/api/v1/works?source=jfoxmock&feed=html');
    assert.deepEqual(html.json.items.map((work) => work.workId), ['m101', 'm102', 'm103', 'm104', 'm105']);
    // No origin address of a cover reaches the client: only a same-origin authorisation.
    assert.equal(item.cover, undefined);
    assert.match(item.coverAuthorization.directUrl, /^\/api\/v1\/media\/direct\/[\w-]+$/);
  });

  test('the plugin runs in upstream\'s sandboxed runner: this binary as Node, permission flags, an almost empty environment', { skip: process.platform === 'win32' ? 'reads the process list with ps' : false }, (t) => {
    const runners = processesMentioning(dirs.root);
    assert.ok(runners.length >= 1, 'the runner of jfoxmock is kept for reuse');
    for (const line of runners) {
      const pid = line.trim().split(/\s+/)[0];
      const command = line.trim().slice(pid.length + 1);
      assert.ok(command.startsWith(process.execPath + ' --permission --allow-fs-read='), command.slice(0, 200));
      assert.ok(command.includes(' --max-old-space-size=384 ' + core.paths.runner + ' --plugin ' + core.paths.plugins + path.sep), 'runner script and plugin path');
      assert.match(command, /[\\/][a-f0-9]{64}\.js --runtime /, 'the plugin is the installed, SHA-256-named file');
      assert.ok(command.endsWith(' --runtime ' + core.paths.runtime));
      assert.ok(!command.includes('--allow-fs-write') && !command.includes('--allow-child-process') && !command.includes('--allow-worker') && !command.includes('--allow-addons'));
      // The data directory is readable only as far as the one plugin file: no key, no database, no private state.
      const readable = command.split(' --allow-fs-read=').slice(1).map((value) => value.split(' --max-old-space-size')[0]);
      assert.deepEqual(readable.filter((value) => value.startsWith(dirs.root)).map((value) => path.dirname(value)), [core.paths.plugins]);
      // The environment: NODE_ENV, and ELECTRON_RUN_AS_NODE when this is Electron. Nothing of this process's own.
      const withEnvironment = spawnSync('ps', ['eww', '-o', 'command=', '-p', pid], { encoding: 'utf8' }).stdout.trim();
      if (!withEnvironment.includes('NODE_ENV=')) {
        t.diagnostic('ps does not show the environment of other processes here; environment not checked');
        continue;
      }
      const environment = withEnvironment.slice(withEnvironment.lastIndexOf(' --runtime ' + core.paths.runtime) + ' --runtime '.length + core.paths.runtime.length).trim().split(/\s+/).sort();
      assert.deepEqual(environment, process.versions.electron ? ['ELECTRON_RUN_AS_NODE=1', 'NODE_ENV=production'] : ['NODE_ENV=production']);
    }
  });

  test('search returns the fixtures: by code and by keyword', async () => {
    const byCode = await api.post('/api/v1/search', { query: 'mock-101', source: 'jfoxmock' });
    assert.equal(byCode.status, 200);
    assert.deepEqual(byCode.json.items.map((work) => [work.workId, work.workCode]), [['m101', 'MOCK-101']]);
    assert.deepEqual(byCode.json.sources.map((row) => [row.source, row.status]), [['jfoxmock', 'ready']]);
    const byKeyword = await api.post('/api/v1/search', { query: '字幕', source: 'jfoxmock' });
    assert.deepEqual(codes(byKeyword.json.items), ['TEST-201', 'TEST-202']);
    const nothing = await api.post('/api/v1/search', { query: 'no-such-title-anywhere', source: 'jfoxmock' });
    assert.deepEqual([nothing.status, nothing.json.items], [200, []]);
  });

  test('detail returns the fixture and its single chapter', async () => {
    const detail = await api.get('/api/v1/works/jfoxmock/m101');
    assert.equal(detail.status, 200);
    const work = detail.json;
    assert.deepEqual(
      [work.workId, work.workCode, work.title, work.studio, work.series, work.director, work.releaseDate],
      ['m101', 'MOCK-101', 'カラーバーの午後', 'JFox Mock Pictures', 'テストパターン・シリーズ', '見本 一郎', '2026-01-10'],
    );
    assert.deepEqual(work.actors, ['試験 花子', '模擬 太郎']);
    assert.deepEqual(work.related.map((other) => other.workCode), ['MOCK-102', 'MOCK-103']);
    assert.ok(work.tags.some((tag) => tag.namespace === 'series' && tag.label === 'テストパターン・シリーズ'));
    const chapters = await api.get('/api/v1/works/jfoxmock/m101/chapters');
    assert.deepEqual(chapters.json.items.map((chapter) => [chapter.workId, chapter.chapterId, chapter.readState]), [['m101', '_', 'unread']]);
    assert.deepEqual(errorOf(await api.get('/api/v1/works/jfoxmock/m999')), [404, 'NOT_FOUND']);
  });

  test('the metadata plugin answers a search by code (scope "metadata")', async () => {
    const found = await api.post('/api/v1/search', { query: 'TEST-201', source: 'jfoxmock-meta', scope: 'metadata' });
    assert.equal(found.status, 200);
    assert.deepEqual(found.json.items.map((work) => [work.source, work.workId, work.workCode]), [['jfoxmock-meta', 'm111', 'TEST-201']]);
  });

  test('a cover loads through the core with the declared image header and without cookies', async () => {
    const feed = await api.get('/api/v1/works?source=jfoxmock&feed=latest');
    const cover = await fetch(api.origin + feed.json.items[0].coverAuthorization.directUrl, { headers: { cookie: [...api.cookies].map(([name, value]) => `${name}=${value}`).join('; ') } });
    const bytes = Buffer.from(await cover.arrayBuffer());
    assert.equal(cover.status, 200);
    assert.deepEqual([...bytes.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10], 'a PNG');
    const request = (await mockRequests(mock, '&host=img.jfox-mock.test')).at(-1);
    assert.deepEqual([request.path, request.status, request.headers.referer, request.headers.cookie], ['/covers/m101.png', 200, SITE + '/', undefined]);
  });

  test('every request so far went through the configured proxy with the one User-Agent; the environment proxy was ignored', async () => {
    const log = await mockRequests(mock);
    assert.ok(log.length >= 10);
    assert.deepEqual([...new Set(log.map((row) => row.headers['user-agent']))], [core.userAgent]);
    const state = await summary();
    assert.deepEqual(state.refusedByRouter, []);
    assert.equal(state.undeclaredHostContacts, 0);
    assert.equal(state.hosts['site.jfox-mock.test'].connects, state.hosts['site.jfox-mock.test'].tls);
    assert.ok(!fs.existsSync(hostileEnvironment.DATA_DIR) && !fs.existsSync(hostileEnvironment.WEB_DB_PATH));
  });

  test('a browser-mode feed answers UNSUPPORTED and sends nothing', async () => {
    const before = (await mock.control('GET', '/log')).entries.length;
    assert.deepEqual(errorOf(await api.get('/api/v1/works?source=jfoxmock-browser&feed=scripted')), [422, 'UNSUPPORTED']);
    assert.deepEqual(errorOf(await api.get('/api/v1/works/jfoxmock-browser/m101')), [422, 'UNSUPPORTED']);
    assert.deepEqual(errorOf(await api.post('/api/v1/search', { query: 'mock-101', source: 'jfoxmock-browser' })), [422, 'UNSUPPORTED']);
    assert.equal((await mock.control('GET', '/log')).entries.length, before, 'no tunnel, no TLS connection, no request');
    // The automated "verify" operation of upstream is gone (patch P6).
    assert.deepEqual(errorOf(await api.post('/api/v1/sources/jfoxmock-browser/verify', { requestKey: api.key('verify') })), [422, 'UNSUPPORTED']);
  });

  test('a recognised challenge page ends the request with CLOUDFLARE and an offer to verify by hand; nothing operates the page', async () => {
    const refused = await api.get('/api/v1/works?source=jfoxmock&feed=challenge');
    assert.deepEqual(errorOf(refused), [409, 'CLOUDFLARE']);
    assert.deepEqual([refused.error.details.transport, refused.error.details.host, refused.error.details.status], ['native', 'site.jfox-mock.test', 403]);
    assert.match(refused.error.details.verificationId, /^[\w-]{16,}$/);
    // One request, no retry, no waiting for the page to change.
    const challenge = (await mockRequests(mock)).filter((row) => row.path.startsWith('/challenge/'));
    assert.deepEqual(challenge.map((row) => row.status), [403]);
    assert.equal((await mock.control('GET', '/gate-events')).operated, 0);
  });

  test('the private state file is ciphertext, bound to its source', async () => {
    // The challenge page gave the visitor a cookie; the host keeps it in the source's private state.
    const file = path.join(core.paths.privateState, 'jfoxmock.json');
    const sealed = fs.readFileSync(file, 'utf8');
    assert.match(sealed, /^hp1:[A-Za-z0-9+/]+={0,2}$/);
    for (const word of ['mock_vid', 'cookies', 'jfox-mock', 'settings']) assert.ok(!sealed.includes(word), `"${word}" is readable in the private state file`);
    // With the volume key (kept outside the data directory) it opens, and only for this source.
    const keyFile = path.join(dirs.keyDir, 'instance.key');
    const keyBytes = fs.readFileSync(keyFile);
    assert.equal(keyBytes.length, 32);
    const key = new VolumeKey(keyBytes);
    const state = JSON.parse(key.open('host:jfoxmock', sealed));
    const cookie = state.cookies.cookies.find((entry) => entry.key === 'mock_vid');
    assert.equal(cookie.domain, 'site.jfox-mock.test');
    assert.throws(() => key.open('host:jfoxmock-meta', sealed));
    assert.throws(() => new VolumeKey(Buffer.alloc(32, 7)).open('host:jfoxmock', sealed));
    // Neither the cookie value nor the key is anywhere else under the data directory.
    for (const name of fs.readdirSync(dirs.dataDir, { recursive: true })) {
      const target = path.join(dirs.dataDir, name);
      if (!fs.statSync(target).isFile()) continue;
      const bytes = fs.readFileSync(target);
      assert.ok(!bytes.includes(Buffer.from(cookie.value)), `the cookie value is readable in ${name}`);
      assert.ok(!bytes.includes(keyBytes), `the volume key is inside the data directory, in ${name}`);
    }
    // The diagnostics log carries codes, not addresses (so far: the start and the refused 99.0.0 plugin).
    const diagnostics = fs.readFileSync(path.join(core.paths.logs, 'app.log'), 'utf8');
    assert.match(diagnostics, /"event":"runtime.ready"/);
    assert.match(diagnostics, /"event":"api.error","code":"INCOMPATIBLE","status":422/);
    assert.ok(!diagnostics.includes('jfox-mock.test') && !diagnostics.includes('https:'));
  });

  test('a media address on the undeclared host is BLOCKED before any connection', async () => {
    await assert.rejects(core.host.fetchResource('jfoxmock', OTHER + '/mp4/m101/720p.mp4'), { code: 'BLOCKED' });
    await assert.rejects(core.host.fetchResource('jfoxmock', 'https://localhost/mp4/m101/720p.mp4'), { code: 'BLOCKED' });
    await assert.rejects(core.host.fetchResource('jfoxmock', 'http://cdn.jfox-mock.test/mp4/m101/720p.mp4'), { code: 'BLOCKED' });
    const state = await summary();
    assert.equal(state.undeclaredHostContacts, 0);
    assert.deepEqual(state.refusedByRouter, []);
  });

  test('disable and enable: a disabled source is not asked and sends nothing', async () => {
    const off = await api.post('/api/v1/sources/jfoxmock-min015/enable', { enabled: false, requestKey: api.key('disable') });
    assert.deepEqual([off.status, off.json.enabled, off.json.status], [200, false, 'completed']);
    await api.post('/api/v1/sources/jfoxmock-meta/enable', { enabled: false, requestKey: api.key('disable-meta') });
    const before = (await mock.control('GET', '/log')).entries.length;
    assert.deepEqual(errorOf(await api.get('/api/v1/works?source=jfoxmock-min015&feed=latest')), [409, 'CONFIG']);
    assert.deepEqual(errorOf(await api.get('/api/v1/works/jfoxmock-min015/m101')), [409, 'CONFIG']);
    // A search that names only a disabled source has no source left to ask.
    assert.deepEqual(errorOf(await api.post('/api/v1/search', { query: 'TEST-201', source: 'jfoxmock-meta', scope: 'metadata' })), [422, 'UNSUPPORTED']);
    assert.equal((await mock.control('GET', '/log')).entries.length, before);
    assert.deepEqual(
      (await sources()).map((item) => [item.source, item.enabled]).sort(),
      [['jfoxmock', true], ['jfoxmock-browser', true], ['jfoxmock-meta', false], ['jfoxmock-min015', false]],
    );
    // A disabled source is left out of the home feed without an error row.
    const discovery = await api.get('/api/v1/discovery');
    assert.ok(!discovery.json.sources.some((row) => ['jfoxmock-min015', 'jfoxmock-meta'].includes(row.source)));

    const on = await api.post('/api/v1/sources/jfoxmock-min015/enable', { enabled: true, requestKey: api.key('enable') });
    assert.deepEqual([on.status, on.json.enabled], [200, true]);
    assert.equal((await api.get('/api/v1/works?source=jfoxmock-min015&feed=latest')).json.items.length, 5);
    // jfoxmock-meta stays disabled for the restart test below.
  });

  test('upstream\'s official plugin index is closed: no route reaches it', async () => {
    assert.deepEqual(errorOf(await api.post('/api/v1/source-packages/check', {})), [404, 'NOT_FOUND']);
    assert.deepEqual(errorOf(await api.post('/api/v1/source-packages/repository', { url: mock.repositoryUrl, official: true })), [403, 'BLOCKED']);
    assert.deepEqual(errorOf(await api.post('/api/v1/source-packages/repository-preview', { url: mock.repositoryUrl, key: 'jfoxmock', official: true })), [403, 'BLOCKED']);
    // official:false is the ordinary request and still works.
    assert.equal((await api.post('/api/v1/source-packages/repository', { url: mock.repositoryUrl, official: false })).status, 200);
    for (const record of core.host.registry.list()) assert.equal(record.origin.official, false);
    // Had anything tried to leave for a host outside the mock, the router would have refused and logged it.
    assert.deepEqual((await summary()).refusedByRouter, []);
  });

  test('restart keeps the registry, the enabled states and the installed scripts', async () => {
    const before = (await sources()).map((item) => [item.source, item.version, item.enabled, item.candidate.sha256]).sort();
    const repositoryRequests = (await mockRequests(mock, '&host=repo.jfox-mock.test')).length;
    const oldCookie = api.cookies.get('hp_session');
    await core.close();
    assert.deepEqual(processesMentioning(dirs.root), [], 'closing the core stops every plugin runner');
    await start();
    const list = await sources();
    assert.deepEqual(list.map((item) => [item.source, item.version, item.enabled, item.candidate.sha256]).sort(), before);
    assert.deepEqual(
      list.map((item) => [item.source, item.enabled]).sort(),
      [['jfoxmock', true], ['jfoxmock-browser', true], ['jfoxmock-meta', false], ['jfoxmock-min015', true]],
    );
    assert.equal(core.host.registry.get('jfoxmock-meta').enabled, false);
    // The installed script runs again from the data directory; nothing is fetched from the repository.
    const feed = await api.get('/api/v1/works?source=jfoxmock&feed=latest');
    assert.deepEqual(codes(feed.json.items), ['MOCK-101', 'MOCK-102', 'MOCK-103', 'MOCK-104', 'MOCK-105']);
    assert.equal((await mockRequests(mock, '&host=repo.jfox-mock.test')).length, repositoryRequests);
    // The cookie the site set before the restart is still in the sealed private state.
    const key = new VolumeKey(fs.readFileSync(path.join(dirs.keyDir, 'instance.key')));
    const state = JSON.parse(key.open('host:jfoxmock', fs.readFileSync(path.join(core.paths.privateState, 'jfoxmock.json'), 'utf8')));
    assert.ok(state.cookies.cookies.some((entry) => entry.key === 'mock_vid'));
    // Sessions live in memory: the new process issued a new one.
    assert.notEqual(api.cookies.get('hp_session'), oldCookie);
  });

  test('the 0.0.2 update shows the added domain and the changed network mode, and nothing changes until it is confirmed', async () => {
    await mock.control('POST', '/state', { repoStage: 2 });
    const update = await api.post('/api/v1/sources/jfoxmock/check-update', {});
    assert.equal(update.status, 200);
    assert.deepEqual([update.json.source, update.json.version, update.json.currentVersion, update.json.currentSha256], ['jfoxmock', '0.0.2', '0.0.1', mock.repository.plugins.v1.sha256]);
    assert.deepEqual(update.json.permissions, { added: [...UPDATE_PERMISSION_DELTA.added], removed: [...UPDATE_PERMISSION_DELTA.removed] });
    assert.deepEqual(update.json.permissions, { added: ['network-mode:browser', 'network:img.jfox-mock.test'], removed: ['network-mode:auto'] });
    assert.equal(update.json.manifest.network.mode, 'browser');
    assert.ok(update.json.manifest.domains.includes('img.jfox-mock.test'));
    assert.equal((await sources()).find((item) => item.source === 'jfoxmock').version, '0.0.1');

    // Confirming it replaces the source; its feed is now browser-mode and, without a browser, UNSUPPORTED.
    const body = {
      source: 'jfoxmock',
      candidateId: update.json.candidateId,
      expectedSha256: update.json.sha256,
      expectedVersion: '0.0.2',
      expectedCurrentVersion: '0.0.1',
      expectedCurrentSha256: update.json.currentSha256,
      confirmed: true,
      requestKey: api.key('update'),
    };
    assert.deepEqual(errorOf(await api.post('/api/v1/source-packages/install', { ...body, expectedCurrentVersion: '0.0.0', requestKey: api.key('stale') })), [409, 'CONFLICT']);
    const installed = await api.post('/api/v1/source-packages/install', body);
    assert.deepEqual([installed.status, installed.json.version], [200, '0.0.2']);
    assert.equal((await sources()).find((item) => item.source === 'jfoxmock').version, '0.0.2');
    assert.deepEqual(errorOf(await api.get('/api/v1/works?source=jfoxmock&feed=latest')), [422, 'UNSUPPORTED']);

    // Upstream's rollback returns to the previous script, which is still on disk.
    const back = await api.post('/api/v1/sources/jfoxmock/update', { action: 'rollback', requestKey: api.key('rollback') });
    assert.deepEqual([back.status, back.json.action, back.json.status], [200, 'rollback', 'completed']);
    assert.equal((await sources()).find((item) => item.source === 'jfoxmock').version, '0.0.1');
    assert.equal((await api.get('/api/v1/works?source=jfoxmock&feed=latest')).json.items.length, 5);
  });

  test('uninstall removes the source and its private state', async () => {
    const gone = await api.delete('/api/v1/sources/jfoxmock-min015', { requestKey: api.key('uninstall') });
    assert.deepEqual([gone.status, gone.json.status, gone.json.bundled], [200, 'uninstalled', false]);
    assert.deepEqual((await sources()).map((item) => item.source).sort(), ['jfoxmock', 'jfoxmock-browser', 'jfoxmock-meta']);
    assert.ok(!fs.existsSync(path.join(core.paths.privateState, 'jfoxmock-min015.json')));
    assert.deepEqual(errorOf(await api.get('/api/v1/works?source=jfoxmock-min015&feed=latest')).slice(0, 1), [409]);
  });

  // Last: it leaves contacts with the undeclared host in the mock's log.
  test('PLAN DIFFERS FROM CODE: a native plugin request to an undeclared host is sent (without cookies), not BLOCKED', async () => {
    assert.equal((await summary()).undeclaredHostContacts, 0);
    // Upstream's NetworkBroker validates native requests against no domain list; the
    // declared domains only decide whether cookies travel (source-host/src/index.ts).
    assert.deepEqual(errorOf(await api.get('/api/v1/works?source=jfoxmock&feed=otherDirect')), [502, 'PARSE']);
    assert.deepEqual(errorOf(await api.get('/api/v1/works?source=jfoxmock&feed=redirectOther')), [502, 'PARSE']);
    const arrived = await mockRequests(mock, '&host=other.jfox-mock.test');
    assert.equal(arrived.length, 2);
    for (const row of arrived) {
      assert.equal(row.headers.cookie, undefined, 'the site\'s cookies do not travel to an undeclared host');
      assert.equal(row.headers['user-agent'], core.userAgent);
    }
    // The same address as a browser-mode request is refused before anything is sent.
    const before = (await mockRequests(mock)).length;
    assert.deepEqual(errorOf(await api.get('/api/v1/works?source=jfoxmock-browser&feed=otherDirect')), [422, 'UNSUPPORTED']);
    assert.equal((await mockRequests(mock)).length, before);
    assert.deepEqual((await summary()).refusedByRouter, []);
  });
});

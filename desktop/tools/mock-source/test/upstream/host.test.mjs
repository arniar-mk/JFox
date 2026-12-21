// The mock on route P under upstream's real plugin host: SourceHost from the vendored
// backend of the desktop workspace, its QuickJS runner as a child process, and its
// pinned native HTTPS client going through the mock's CONNECT router as the instance
// proxy. This is the set-up the desktop app's own tests will use; it is also the
// shortest example of how to point the host at the mock.
//
// Skipped when the vendored backend is not built. No browser executor is attached, so
// only the native path runs here.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import tls from 'node:tls';
import { defaultWorkDir, exportRepository, PACKAGE_ROOT } from '../../src/index.mjs';
import { CDN2, OTHER, SITE, startKit } from '../helpers.mjs';
import { APP_VERSION, configureRunnerForThisProcess } from './upstream.mjs';

const desktop = path.resolve(PACKAGE_ROOT, '..', '..');
const runnerPath = path.join(desktop, 'backend', 'apps', 'source-runner', 'dist', 'index.js');
const runtimePath = path.join(desktop, 'backend', 'assets', 'runtime', 'park_runtime.js');
const missing = [runnerPath, runtimePath, path.join(path.dirname(runtimePath), 'polyfills.js')].filter((file) => !fs.existsSync(file));
let upstreamHost = null;
if (!missing.length) {
  try {
    upstreamHost = await import('@hentai-park/source-host');
  } catch {}
}
const skip = missing.length
  ? `the vendored backend is not built (missing ${path.relative(desktop, missing[0])}; run "pnpm build:backend" in desktop/)`
  : !upstreamHost ? '@hentai-park/source-host cannot be resolved (run "pnpm install" and "pnpm build:backend" in desktop/)'
    : typeof tls.setDefaultCACertificates !== 'function' ? 'this Node has no tls.setDefaultCACertificates' : false;

describe('upstream\'s SourceHost against the mock on route P', { skip }, () => {
  const out = path.join(defaultWorkDir(), `host-${process.pid}`);
  let kit, host, repository, manifests;
  const file = (plugin) => path.join(out, 'plugins', plugin.file);
  const invoke = (name, method, params) => host.invoke(manifests[name], file(repository.plugins[name]), method, params);
  const requests = async () => (await kit.mock.control('GET', '/log?kind=request')).entries;

  before(async () => {
    kit = await startKit();
    repository = exportRepository(path.join(PACKAGE_ROOT, 'plugins'), out);
    // 1. This process trusts the mock's throw-away CA and nothing else.
    tls.setDefaultCACertificates([kit.mock.caCertPem]);
    // 2. Route P: the router is the host's instance proxy. With a proxy the host does
    //    not resolve names; it asks the proxy for "CONNECT name:443".
    upstreamHost.configureHttpProxy(kit.mock.proxyUrl, { allowLocal: true });
    // 3. Under Electron-as-Node the runner child is started as Node as well (patch P1).
    configureRunnerForThisProcess(upstreamHost);
    // 4. The host is told the plugin compatibility version explicitly.
    host = new upstreamHost.SourceHost(runnerPath, APP_VERSION, { runtimePath });
    manifests = {};
    for (const name of ['v1', 'browser', 'gate', 'meta']) manifests[name] = await host.inspect(file(repository.plugins[name]));
  });
  after(async () => {
    // dispose() without a source stops every runner child and the host's idle timer.
    await host?.dispose();
    upstreamHost.configureHttpProxy(undefined);
    await kit?.mock.close();
    fs.rmSync(out, { recursive: true, force: true });
  });

  test('feed, search and detail return the fixtures (JSON and HTML)', async () => {
    const feed = await invoke('v1', 'feed', { key: 'latest', page: 1 });
    assert.deepEqual(feed.items.map((item) => item.workCode), ['MOCK-101', 'MOCK-102', 'MOCK-103', 'MOCK-104', 'MOCK-105']);
    assert.equal(feed.hasNext, true);
    // The HTML list is parsed inside the QuickJS runner with upstream's DOM polyfill.
    const html = await invoke('v1', 'feed', { key: 'html', page: 3 });
    assert.deepEqual(html.items.map((item) => [item.id, item.title]), [['m111', '字幕は音に合わせて'], ['m112', '二つの言語、一つの時間軸']]);
    assert.equal(html.hasNext, false);
    assert.deepEqual((await invoke('v1', 'search', { keyword: 'mock-101' })).items.map((item) => item.id), ['m101']);
    const detail = await invoke('v1', 'detail', { id: 'm101' });
    assert.deepEqual([detail.workCode, detail.studio, detail.series], ['MOCK-101', 'JFox Mock Pictures', 'テストパターン・シリーズ']);
    assert.deepEqual(detail.actors, ['試験 花子', '模擬 太郎']);
    assert.equal(detail.thumbnails.length, 3);
    const found = await invoke('meta', 'metadataSearch', { keyword: 'TEST-201' });
    assert.deepEqual(found.map((item) => [item.id, item.code]), [['m111', 'TEST-201']]);
    const info = await invoke('meta', 'metadataDetail', { id: 'm111' });
    assert.deepEqual([info.code, info.series, info.images.length], ['TEST-201', '字幕テスト', 3]);
  });

  test('every request went through the router and carried the host\'s one User-Agent', async () => {
    const log = await requests();
    assert.ok(log.length >= 6);
    const agents = new Set(log.map((row) => row.headers['user-agent']));
    assert.deepEqual([...agents], [upstreamHost.getSourceUserAgent()]);
    const summary = await kit.mock.control('GET', '/summary');
    assert.equal(summary.hosts['site.jfox-mock.test'].connects, summary.hosts['site.jfox-mock.test'].tls, 'one tunnel per TLS connection');
    assert.deepEqual(summary.refusedByRouter, []);
  });

  test('redirects: five hops pass, the sixth is BLOCKED, the cross-origin hop arrives', async () => {
    assert.equal((await invoke('v1', 'feed', { key: 'redirect5' })).items.length, 5);
    await assert.rejects(invoke('v1', 'feed', { key: 'redirect6' }), { code: 'BLOCKED' });
    assert.equal((await invoke('v1', 'feed', { key: 'redirectCross' })).items.length, 5);
  });

  test('the session API stays 403 and the challenge page is CLOUDFLARE when no browser is attached', async () => {
    await assert.rejects(invoke('v1', 'feed', { key: 'session' }), { code: 'HTTP', status: 403 });
    await assert.rejects(invoke('v1', 'feed', { key: 'uaSession' }), { code: 'HTTP', status: 403 });
    await assert.rejects(invoke('v1', 'feed', { key: 'challenge' }), (error) => {
      assert.equal(error.code, 'CLOUDFLARE');
      assert.deepEqual(error.details, { transport: 'native', host: 'site.jfox-mock.test', status: 403 });
      return true;
    });
    assert.equal((await kit.mock.control('GET', '/gate-events')).operated, 0);
  });

  test('a browser-mode feed answers UNSUPPORTED and sends nothing', async () => {
    const before = (await requests()).length;
    await assert.rejects(invoke('browser', 'feed', { key: 'scripted' }), { code: 'UNSUPPORTED' });
    await assert.rejects(invoke('gate', 'feed', { key: 'gated' }), { code: 'UNSUPPORTED' });
    assert.equal((await requests()).length, before);
  });

  test('media through upstream\'s pinned client: Referer on cdn, Range, the redirect to cdn2, the domain list', async () => {
    const videos = await invoke('v1', 'videos', { id: 'm101' });
    assert.deepEqual(videos.map((video) => video.label), ['HLS 360p/720p (AES-128)', 'MP4 720p', 'MP4 360p (cdn → cdn2)']);
    const domains = [...manifests.v1.domains, ...manifests.v1.media.domains];
    const fetchMedia = async (url, headers) => {
      const response = await upstreamHost.fetchPinnedResource(url, domains, { headers });
      return { status: response.status, url: response.url, body: Buffer.from(await response.arrayBuffer()) };
    };
    const referer = videos[0].headers.Referer;
    const master = await fetchMedia(videos[0].url, { referer });
    assert.equal(master.status, 200);
    assert.match(master.body.toString('utf8'), /^#EXTM3U/);
    const mp4 = await fetchMedia(videos[1].url, { referer, range: 'bytes=0-99' });
    assert.deepEqual([mp4.status, mp4.body.length], [206, 100]);
    // Upstream drops the Referer on the cross-origin hop; cdn2 goes by the signature.
    const redirected = await fetchMedia(videos[2].url, { referer, range: 'bytes=0-99' });
    assert.deepEqual([redirected.status, redirected.body.length, new URL(redirected.url).origin], [206, 100, CDN2]);
    const log = await requests();
    assert.equal(log.findLast((row) => row.host === 'cdn2.jfox-mock.test').headers.referer, undefined);
    assert.equal((await fetchMedia(videos[1].url, {})).status, 403, 'cdn refuses media without the Referer');
    // A media address outside the declared domains is refused before any connection.
    await assert.rejects(upstreamHost.fetchPinnedResource(`${OTHER}/video.mp4`, domains, {}), { code: 'BLOCKED' });
    assert.equal((await kit.mock.control('GET', '/summary')).undeclaredHostContacts, 0);
  });

  test('a host that is not part of the mock cannot be reached: the router refuses the tunnel', async () => {
    await assert.rejects(upstreamHost.fetchPinnedResource('https://example.com/', undefined, {}), { code: 'NETWORK' });
    const summary = await kit.mock.control('GET', '/summary');
    assert.deepEqual(summary.refusedByRouter.map((row) => [row.target, row.reason]), [['example.com:443', 'not-a-mock-host']]);
  });

  // Last, because it leaves contacts with the undeclared host in this mock's log.
  test('upstream sends a native plugin request to an undeclared host (declared domains limit cookies, not native requests)', async () => {
    assert.equal((await kit.mock.control('GET', '/summary')).undeclaredHostContacts, 0);
    await assert.rejects(invoke('v1', 'feed', { key: 'redirectOther' }), { code: 'PARSE' });
    await assert.rejects(invoke('v1', 'feed', { key: 'otherDirect' }), { code: 'PARSE' });
    const { entries } = await kit.mock.control('GET', '/log?host=other.jfox-mock.test&kind=request');
    assert.deepEqual(entries.map((row) => row.path), ['/landed', '/api/list']);
    assert.ok(entries.every((row) => row.headers.cookie === undefined));
    assert.ok((await kit.mock.control('GET', '/summary')).undeclaredHostContacts >= 6);
    assert.equal(SITE, 'https://site.jfox-mock.test');
  });
});

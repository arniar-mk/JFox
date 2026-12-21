// The mock plugins run against the mock on route P, inside upstream's park_runtime.js
// (the shared plugin SDK) under plain V8. The native side of the bridge is a small
// stand-in written here; it reuses upstream's own response classifier, host check and
// redirect rule. It is not upstream's SourceHost: the full path (QuickJS runner, pinned
// requests, cookie jar, browser executor) is exercised by the desktop app's own tests.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { CDN, REFERER, SITE, startKit } from '../helpers.mjs';
import { loadPlugin, loadUpstream } from './upstream.mjs';

const upstream = await loadUpstream();
const skip = upstream.skip ?? false;
const skipDom = skip || (upstream.DOMParser ? false : 'linkedom is not installed (it is a devDependency of the desktop workspace)');
after(() => upstream.cleanup?.());

/**
 * Park.__native.request for a host without a browser executor, following upstream's
 * NetworkBroker (source-host/src/index.ts, executeOnce) at the pinned commit:
 * - any https address on the default port may be requested in native mode; the
 *   plugin's declared domains only decide whether cookies travel (see README.md,
 *   "What upstream's code does differently from the plan");
 * - a redirect is followed five times at most, the sixth is BLOCKED;
 * - a cross-origin redirect keeps only a few headers (upstream's redirectRequest) and
 *   no cookies from then on;
 * - a recognised challenge page is turned into an error (upstream's responseChallenge).
 * `browser` may be given to stand in for a browser executor: (request, client) -> response.
 */
function nativeFor(manifest, client, { browser } = {}) {
  const fail = (code, message, extra) => Object.assign(new Error(message), { code, ...extra });
  const headersOf = (response) => Object.fromEntries(Object.entries(response.headers).map(([k, v]) => [k, Array.isArray(v) ? v.join(', ') : String(v)]));
  return {
    async request(o) {
      if (o.mode === 'browser') {
        if (!browser) throw fail('UNSUPPORTED', 'browser executor is unavailable');
        if (!upstream.policy.hostAllowed(new URL(o.url).hostname, manifest.domains)) throw fail('BLOCKED', 'network target is outside declared domains');
        return browser(o, client);
      }
      let request = { url: o.url, method: o.method ?? 'GET', headers: { ...o.headers }, body: o.body };
      let siteCredentials = true;
      for (let hops = 0; ; hops++) {
        const target = new URL(request.url);
        if (target.protocol !== 'https:' || target.port || target.username || target.password) throw fail('BLOCKED', 'network target is outside declared domains');
        const sourceTarget = upstream.policy.hostAllowed(target.hostname, manifest.domains);
        const response = await client.request(request.url, { method: request.method, headers: request.headers, body: request.body, cookies: siteCredentials && sourceTarget });
        if (upstream.policy.REDIRECT_STATUSES.has(response.status) && o.followRedirects !== false) {
          if (!response.headers.location || hops >= 5) throw fail('BLOCKED', 'invalid redirect');
          const next = new URL(response.headers.location, target);
          request = upstream.policy.redirectRequest(request, target, next, response.status);
          if (next.origin !== target.origin) siteCredentials = false;
          continue;
        }
        const out = { status: response.status, headers: headersOf(response), body: response.text(), url: target.href };
        const challenge = upstream.challenge.responseChallenge(out, true);
        if (challenge) throw fail(challenge, 'Site verification required', { status: response.status });
        return out;
      }
    },
  };
}

describe('jfoxmock (auto mode) on route P', { skip }, () => {
  let kit, plugin, client;
  before(async () => {
    kit = await startKit();
    client = kit.newClient();
    const script = kit.mock.repository.plugins.v1.bytes.toString('utf8');
    const manifest = loadPlugin(upstream, script).manifest;
    plugin = loadPlugin(upstream, script, { native: nativeFor(manifest, client) });
  });
  after(async () => {
    await kit.mock.close();
  });

  test('feed: JSON list with pages', async () => {
    const first = await plugin.invoke('feed', { key: 'latest', page: 1 });
    assert.equal(first.items.length, 5);
    assert.deepEqual([first.page, first.totalPages, first.total, first.hasNext], [1, 3, 12, true]);
    assert.deepEqual(first.items[0], {
      id: 'm101', title: 'カラーバーの午後', cover: 'https://img.jfox-mock.test/covers/m101.png', coverAspect: 16 / 9,
      subtitle: '試験 花子 / 模擬 太郎', workCode: 'MOCK-101', uploaded: '2026-01-10', duration: 60, url: 'https://site.jfox-mock.test/title/m101', mediaKind: 'video',
    });
    const last = await plugin.invoke('feed', { key: 'latest', page: 3 });
    assert.deepEqual([last.items.length, last.hasNext], [2, false]);
    // No key: the default feed.
    assert.equal((await plugin.invoke('feed', {})).items.length, 5);
    await assert.rejects(plugin.invoke('feed', { key: 'nope' }), { code: 'CONFIG' });
  });

  test('feed: the HTML list gives the same works as the JSON list', { skip: skipDom }, async () => {
    const html = await plugin.invoke('feed', { key: 'html', page: 1 });
    const json = await plugin.invoke('feed', { key: 'latest', page: 1 });
    assert.deepEqual(html.items.map((i) => [i.id, i.title, i.cover, i.workCode, i.uploaded, i.subtitle]), json.items.map((i) => [i.id, i.title, i.cover, i.workCode, i.uploaded, i.subtitle]));
    assert.equal(html.hasNext, true);
    assert.equal((await plugin.invoke('feed', { key: 'html', page: 3 })).hasNext, false);
  });

  test('search by keyword and by code', async () => {
    assert.deepEqual((await plugin.invoke('search', { keyword: 'mock-101' })).items.map((i) => i.id), ['m101']);
    assert.deepEqual((await plugin.invoke('search', { keyword: '字幕テスト' })).items.map((i) => i.workCode), ['TEST-201', 'TEST-202']);
    assert.deepEqual((await plugin.invoke('search', { keyword: '   ' })).items, []);
  });

  test('detail', async () => {
    const detail = await plugin.invoke('detail', { id: 'm101' });
    assert.equal(detail.id, 'm101');
    assert.equal(detail.workCode, 'MOCK-101');
    assert.deepEqual(detail.actors, ['試験 花子', '模擬 太郎']);
    assert.deepEqual([detail.studio, detail.series, detail.director, detail.releaseDate], ['JFox Mock Pictures', 'テストパターン・シリーズ', '見本 一郎', '2026-01-10']);
    assert.equal(detail.chapters, null);
    assert.equal(detail.thumbnails.length, 3);
    assert.deepEqual(detail.tags.map((group) => group.namespace), ['cast', 'series', 'genre']);
    await assert.rejects(plugin.invoke('detail', { id: 'not-an-id' }), { code: 'NOT_FOUND' });
    await assert.rejects(plugin.invoke('detail', { id: 'm999' }), { code: 'NOT_FOUND' });
  });

  test('videos: the streams pass upstream\'s media header rule and play from the media hosts', async () => {
    const videos = await plugin.invoke('videos', { id: 'm101' });
    assert.deepEqual(videos.map((v) => [v.label, v.format, v.preferred]), [['HLS 360p/720p (AES-128)', 'hls', true], ['MP4 720p', undefined, false], ['MP4 360p (cdn → cdn2)', undefined, false]]);
    const mediaDomains = [...plugin.manifest.domains, ...plugin.manifest.media.domains];
    for (const video of videos) {
      // What upstream's host would send: only the allowed headers, here the Referer.
      const headers = upstream.policy.mediaRequestHeaders(plugin.manifest, video.headers);
      assert.deepEqual(headers, { referer: 'https://site.jfox-mock.test/' });
      assert.ok(upstream.policy.hostAllowed(new URL(video.url).hostname, mediaDomains));
      const response = await client.get(video.url, { headers: { ...headers, range: 'bytes=0-99' }, followRedirects: true });
      assert.ok([200, 206].includes(response.status), `${video.label}: ${response.status}`);
      assert.ok(upstream.policy.hostAllowed(new URL(response.url).hostname, mediaDomains), 'the redirect target is a declared media host');
    }
    assert.equal((await client.get(videos[0].url)).status, 403, 'and not without the Referer');
  });

  test('redirects: five hops arrive, the sixth is refused, the cross-origin hop arrives without the site\'s cookies', async () => {
    assert.equal((await plugin.invoke('feed', { key: 'redirect5' })).items.length, 5);
    await assert.rejects(plugin.invoke('feed', { key: 'redirect6' }), { code: 'BLOCKED' });
    // Give this visitor a cookie of the site first (the visitor id of a gate page).
    await client.get(`${SITE}/challenge/list`, { cookies: true });
    assert.ok(client.jar.get('site.jfox-mock.test').has('mock_vid'));
    assert.equal((await plugin.invoke('feed', { key: 'redirectCross' })).items.length, 5);
    const { entries } = await kit.mock.control('GET', '/log?kind=request');
    assert.match(entries.findLast((row) => row.path === '/redirect/cross').headers.cookie, /mock_vid=/);
    const landed = entries.findLast((row) => row.path === '/redirect/landed');
    assert.equal(landed.host, 'cdn.jfox-mock.test');
    assert.equal(landed.headers.cookie, undefined);
    assert.equal((await kit.mock.control('GET', '/summary')).undeclaredHostContacts, 0);
  });

  test('session feed: a native 403 stays a 403 when no browser may be used; with the cookie it works', async () => {
    // The runtime asks for a browser retry after the native 403; this host answers
    // UNSUPPORTED, and the runtime keeps the 403.
    await assert.rejects(plugin.invoke('feed', { key: 'session' }), { code: 'HTTP', status: 403 });
    await assert.rejects(plugin.invoke('feed', { key: 'uaSession' }), { code: 'HTTP', status: 403 });
    // What a visit of the site's page leaves behind (here: the same cookie jar).
    await client.get(`${SITE}/`, { cookies: true });
    assert.equal((await plugin.invoke('feed', { key: 'session' })).items.length, 5);
    assert.equal((await plugin.invoke('feed', { key: 'uaSession' })).items.length, 5);
  });

  test('challenge feed: CLOUDFLARE until the mock server has cleared the visitor', { skip: skipDom }, async () => {
    await assert.rejects(plugin.invoke('feed', { key: 'challenge' }), { code: 'CLOUDFLARE' });
    await kit.mock.control('POST', '/visitors/clear', { gate: 'challenge' });
    await client.get(`${SITE}/_mock/visitor/status?gate=challenge`, { cookies: true });
    assert.equal((await plugin.invoke('feed', { key: 'challenge' })).items.length, 5);
    assert.equal((await kit.mock.control('GET', '/gate-events')).operated, 0);
  });
});

describe('jfoxmock-meta on route P', { skip }, () => {
  let kit, plugin;
  before(async () => {
    kit = await startKit();
    const script = kit.mock.repository.plugins.meta.bytes.toString('utf8');
    plugin = loadPlugin(upstream, script, { native: nativeFor(loadPlugin(upstream, script).manifest, kit.newClient()) });
  });
  after(async () => {
    await kit.mock.close();
  });

  test('metadataSearch by code and by keyword', async () => {
    assert.deepEqual(await plugin.invoke('metadataSearch', { keyword: 'MOCK-101' }), [
      { id: 'm101', code: 'MOCK-101', title: 'カラーバーの午後', url: 'https://site.jfox-mock.test/title/m101', cover: 'https://img.jfox-mock.test/covers/m101.png' },
    ]);
    // More than one page of results is collected.
    const many = await plugin.invoke('metadataSearch', { keyword: 'JFox Mock Pictures' });
    assert.equal(many.length, 12);
    assert.deepEqual(await plugin.invoke('metadataSearch', { keyword: 'MOCK-999' }), []);
  });

  test('metadataDetail: code, cast, series, studio and stills', async () => {
    const detail = await plugin.invoke('metadataDetail', { id: 'm111' });
    assert.equal(detail.code, 'TEST-201');
    assert.deepEqual(detail.actors, ['試験 花子', '模擬 太郎', '仮名 さくら']);
    assert.deepEqual([detail.series, detail.studio, detail.director, detail.releaseDate, detail.duration], ['字幕テスト', 'JFox Mock Pictures', '見本 二葉', '2026-06-06', 60]);
    assert.deepEqual(detail.images, [1, 2, 3].map((n) => ({ url: `https://img.jfox-mock.test/stills/m111-${n}.png`, thumbnail: `https://img.jfox-mock.test/stills/m111-${n}.png` })));
    assert.deepEqual(detail.tags, ['字幕', '同期']);
    await assert.rejects(plugin.invoke('metadataDetail', { id: 'x' }), { code: 'NOT_FOUND' });
  });
});

describe('the browser-mode plugins', { skip }, () => {
  let kit;
  before(async () => {
    kit = await startKit();
  });
  after(async () => {
    await kit.mock.close();
  });

  test('without a browser executor every feed of jfoxmock-browser and jfoxmock-gate answers UNSUPPORTED and sends nothing', async () => {
    for (const name of ['browser', 'gate']) {
      const script = kit.mock.repository.plugins[name].bytes.toString('utf8');
      const manifest = loadPlugin(upstream, script).manifest;
      const plugin = loadPlugin(upstream, script, { native: nativeFor(manifest, kit.newClient()) });
      for (const feed of manifest.feeds) {
        if (feed.key === 'bigPost') continue; // builds a 3 MiB body first; same answer
        await assert.rejects(plugin.invoke('feed', { key: feed.key }), { code: 'UNSUPPORTED' }, `${manifest.key} ${feed.key}`);
      }
    }
    const { entries } = await kit.mock.control('GET', '/log?kind=request');
    assert.deepEqual(entries, []);
  });

  /**
   * A stand-in for the browser executor, good enough to test the plugins' parsing:
   * it fetches the address and, for a script-built page, puts the list where the
   * inline script would put it. It runs no page script and is no browser.
   */
  const pretendBrowser = async (o, client) => {
    const response = await client.request(o.url, { method: o.method ?? 'GET', headers: o.headers, body: o.body, cookies: true, followRedirects: true });
    let body = response.text();
    const built = /<(ul id="list"|article id="content"[^>]*)><\/(ul|article)>\s*<script>[\s\S]*?atob\("([A-Za-z0-9+/=]+)"\)[\s\S]*?<\/script>/.exec(body);
    if (built) body = body.replace(built[0], `<${built[1]}>${Buffer.from(built[3], 'base64').toString('utf8')}</${built[2]}>`);
    return { status: response.status, headers: Object.fromEntries(Object.entries(response.headers).map(([k, v]) => [k, String(v)])), body, url: response.url };
  };

  test('jfoxmock-browser parses the script-built list, search and detail, and posts with its custom header', { skip: skipDom }, async () => {
    const script = kit.mock.repository.plugins.browser.bytes.toString('utf8');
    const manifest = loadPlugin(upstream, script).manifest;
    const plugin = loadPlugin(upstream, script, { native: nativeFor(manifest, kit.newClient(), { browser: pretendBrowser }) });
    const list = await plugin.invoke('feed', { key: 'scripted', page: 1 });
    assert.deepEqual(list.items.map((i) => i.id), ['m101', 'm102', 'm103', 'm104', 'm105']);
    assert.deepEqual([list.items[0].workCode, list.items[0].subtitle, list.items[0].uploaded, list.hasNext], ['MOCK-101', '試験 花子 / 模擬 太郎', '2026-01-10', true]);
    assert.equal((await plugin.invoke('feed', { key: 'scripted', page: 3 })).items.length, 2);
    assert.deepEqual((await plugin.invoke('search', { keyword: 'TEST-202' })).items.map((i) => i.id), ['m112']);
    const detail = await plugin.invoke('detail', { id: 'm107' });
    assert.deepEqual([detail.workCode, detail.studio, detail.director, detail.series, detail.releaseDate], ['MOCK-107', 'JFox Mock Pictures', '見本 三郎', '配信テスト', '2026-04-04']);
    assert.deepEqual(detail.actors, ['架空 みどり']);
    assert.equal(detail.thumbnails.length, 3);
    assert.equal((await plugin.invoke('feed', { key: 'post' })).items.length, 5);
    assert.equal((await plugin.invoke('feed', { key: 'redirect5' })).items.length, 5);
    assert.equal((await plugin.invoke('feed', { key: 'widget' })).items.length, 5);
    const big = await plugin.invoke('feed', { key: 'bigCover' });
    assert.deepEqual(big.items.map((i) => i.cover), ['https://img.jfox-mock.test/big/33mib.bin']);
    // Session API: refused until the site's page has set the cookie in this visitor's jar.
    await assert.rejects(plugin.invoke('feed', { key: 'session' }), { code: 'HTTP', status: 403 });
  });

  test('jfoxmock-gate parses the protected list and reports sign-in state', { skip: skipDom }, async () => {
    const own = await startKit();
    try {
      await own.mock.control('POST', '/state', { challengeEnabled: false, ageGateEnabled: false });
      const client = own.newClient();
      const script = own.mock.repository.plugins.gate.bytes.toString('utf8');
      const manifest = loadPlugin(upstream, script).manifest;
      const plugin = loadPlugin(upstream, script, { native: nativeFor(manifest, client, { browser: pretendBrowser }) });
      const list = await plugin.invoke('feed', { key: 'gated' });
      assert.equal(list.items.length, 5);
      assert.equal(list.items[0].url, 'https://site.jfox-mock.test/gated/title/m101');
      assert.equal((await plugin.invoke('detail', { id: 'm101' })).workCode, 'MOCK-101');
      await assert.rejects(plugin.invoke('feed', { key: 'members' }), { code: 'LOGIN_REQUIRED' });
      assert.deepEqual(await plugin.invoke('account.status', { args: [] }), { loggedIn: false, configured: false });
      // Sign the visitor in through the control port, then the plugin sees the account.
      await client.get(`${SITE}/account/login`, { cookies: true });
      await own.mock.control('POST', '/visitors/clear', { gate: 'login' });
      await client.get(`${SITE}/_mock/visitor/status?gate=login`, { cookies: true });
      assert.deepEqual(await plugin.invoke('account.status', { args: [] }), { loggedIn: true, name: 'モックテスター', configured: true });
      assert.equal((await plugin.invoke('feed', { key: 'members' })).items.length, 5);
    } finally {
      await own.mock.close();
    }
  });
});

describe('what the plugins point at exists on the mock', { skip }, () => {
  test('covers and stills named by jfoxmock load with the declared image headers', async () => {
    const kit = await startKit();
    try {
      const client = kit.newClient();
      const script = kit.mock.repository.plugins.v1.bytes.toString('utf8');
      const manifest = loadPlugin(upstream, script).manifest;
      const plugin = loadPlugin(upstream, script, { native: nativeFor(manifest, client) });
      const detail = await plugin.invoke('detail', { id: 'm103' });
      const headers = upstream.policy.mediaRequestHeaders(manifest, manifest.imageHeaders, true);
      assert.deepEqual(headers, REFERER);
      for (const url of [detail.cover, ...detail.thumbnails]) {
        const image = await client.get(url, { headers });
        assert.deepEqual([image.status, image.headers['content-type']], [200, 'image/png'], url);
      }
      assert.ok(detail.cover.startsWith('https://img.jfox-mock.test/'));
      assert.ok(CDN.endsWith('cdn.jfox-mock.test'));
    } finally {
      await kit.mock.close();
    }
  });
});

describe('the undeclared host and a native-mode plugin (upstream\'s rule, not the plan\'s)', { skip }, () => {
  test('a native request to other.jfox-mock.test is sent: declared domains do not limit native requests', async () => {
    const kit = await startKit();
    try {
      const script = kit.mock.repository.plugins.v1.bytes.toString('utf8');
      const manifest = loadPlugin(upstream, script).manifest;
      const plugin = loadPlugin(upstream, script, { native: nativeFor(manifest, kit.newClient()) });
      assert.ok(!upstream.policy.hostAllowed('other.jfox-mock.test', manifest.domains));
      // The answer of the undeclared host is not a list, so the plugin fails to parse it;
      // the point is that the request arrived.
      await assert.rejects(plugin.invoke('feed', { key: 'redirectOther' }), { code: 'PARSE' });
      await assert.rejects(plugin.invoke('feed', { key: 'otherDirect' }), { code: 'PARSE' });
      const summary = await kit.mock.control('GET', '/summary');
      assert.equal(summary.hosts['other.jfox-mock.test'].requests, 2);
      const { entries } = await kit.mock.control('GET', '/log?host=other.jfox-mock.test&kind=request');
      assert.deepEqual(entries.map((row) => row.path), ['/landed', '/api/list']);
      assert.ok(entries.every((row) => row.headers.cookie === undefined), 'no cookie of the site goes there');
    } finally {
      await kit.mock.close();
    }
  });

  test('a browser-mode request to it is refused before anything is sent', async () => {
    const kit = await startKit();
    try {
      const script = kit.mock.repository.plugins.browser.bytes.toString('utf8');
      const manifest = loadPlugin(upstream, script).manifest;
      const never = async () => assert.fail('the stand-in browser must not be asked');
      const plugin = loadPlugin(upstream, script, { native: nativeFor(manifest, kit.newClient(), { browser: never }) });
      await assert.rejects(plugin.invoke('feed', { key: 'otherDirect' }), { code: 'BLOCKED' });
      assert.equal((await kit.mock.control('GET', '/summary')).undeclaredHostContacts, 0);
    } finally {
      await kit.mock.close();
    }
  });
});

// The site cases of the plan's mock_source section, each on route P (through the
// CONNECT router). Case 8 (media) is in media.test.mjs; case 17 belongs to route D.
import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, test } from 'node:test';
import tls from 'node:tls';
import { TEST_ACCOUNT, TITLES } from '../src/index.mjs';
import { CDN, countMatches, IMG, LOGIN, OTHER, REFERER, setCookieNames, SITE, startKit, WIDGET } from './helpers.mjs';

let kit;
before(async () => {
  kit = await startKit();
});
after(async () => {
  await kit.mock.close();
});

const items = (html) => countMatches(html, /<li class="item"/g);
/** What upstream's detector looks at (source-host/src/challenge.ts): header and title. */
const looksLikeRecognisedChallenge = (response) =>
  response.headers['cf-mitigated'] === 'challenge' || /<title[^>]*>\s*(?:Just a moment|Attention Required)\b/i.test(response.text()) ||
  /cloudflare|_cf_chl_opt|challenge-form|cf-challenge-running|cf-error-details/i.test(response.text());
const expectUntouchedOther = async (mock) => assert.equal((await mock.control('GET', '/summary')).undeclaredHostContacts, 0, 'the undeclared host was not contacted');

describe('case 1: native JSON and HTML', () => {
  test('JSON list with pages', async () => {
    const first = await kit.client.getJson(`${SITE}/api/list`);
    assert.equal(first.items.length, 5);
    assert.deepEqual([first.page, first.totalPages, first.total, first.hasNext], [1, 3, 12, true]);
    assert.deepEqual(Object.keys(first.items[0]).sort(), ['cast', 'code', 'cover', 'durationSeconds', 'id', 'releaseDate', 'series', 'title', 'url']);
    const last = await kit.client.getJson(`${SITE}/api/list?page=3`);
    assert.deepEqual([last.items.length, last.hasNext], [2, false]);
    assert.equal(TITLES.length, 12);
  });

  test('HTML list with a next link, and the last page without one', async () => {
    const first = (await kit.client.get(`${SITE}/list`)).text();
    assert.equal(items(first), 5);
    assert.match(first, /<a class="next" rel="next" href="\/list\?page=2">/);
    assert.match(first, /data-id="m101" data-code="MOCK-101"/);
    const last = (await kit.client.get(`${SITE}/list?page=3`)).text();
    assert.equal(items(last), 2);
    assert.doesNotMatch(last, /class="next"/);
  });

  test('search by keyword', async () => {
    const byCast = await kit.client.getJson(`${SITE}/api/search?q=${encodeURIComponent('架空 みどり')}`);
    assert.deepEqual(byCast.items.map((item) => item.code), ['MOCK-107', 'MOCK-108', 'MOCK-110', 'TEST-202']);
    const byTitle = await kit.client.getJson(`${SITE}/api/search?q=${encodeURIComponent('カラーバー')}`);
    assert.ok(byTitle.items.some((item) => item.id === 'm101'));
    assert.deepEqual((await kit.client.getJson(`${SITE}/api/search?q=${encodeURIComponent('存在しない語')}`)).items, []);
    assert.deepEqual((await kit.client.getJson(`${SITE}/api/search`)).items, []);
    const html = (await kit.client.get(`${SITE}/search?q=${encodeURIComponent('字幕テスト')}`)).text();
    assert.equal(items(html), 2);
  });

  test('search by code: exact, with or without the hyphen, in any letter case', async () => {
    for (const q of ['MOCK-101', 'mock-101', 'MOCK101', 'Mock 101']) {
      const found = await kit.client.getJson(`${SITE}/api/search?q=${encodeURIComponent(q)}`);
      assert.deepEqual(found.items.map((item) => item.id), ['m101'], q);
    }
    assert.deepEqual((await kit.client.getJson(`${SITE}/api/search?q=MOCK-10`)).items, [], 'a code prefix is not a match');
    assert.deepEqual((await kit.client.getJson(`${SITE}/api/search?q=TEST-202`)).items.map((item) => item.id), ['m112']);
  });

  test('detail as JSON and as HTML; an unknown id is 404', async () => {
    const detail = await kit.client.getJson(`${SITE}/api/title/m101`);
    assert.equal(detail.code, 'MOCK-101');
    assert.deepEqual(detail.cast, ['試験 花子', '模擬 太郎']);
    assert.equal(detail.series, 'テストパターン・シリーズ');
    assert.equal(detail.studio, 'JFox Mock Pictures');
    assert.equal(detail.stills.length, 3);
    assert.ok(detail.related.length >= 1);
    assert.equal((await kit.client.get(`${SITE}/api/title/m999`)).status, 404);
    const page = await kit.client.get(`${SITE}/title/m101`);
    assert.equal(page.status, 200);
    assert.match(page.text(), /<dd class="code">MOCK-101<\/dd>/);
    assert.match(page.text(), /<article id="content" class="detail" data-id="m101"/);
    assert.equal((await kit.client.get(`${SITE}/title/m999`)).status, 404);
  });

  test('HEAD is answered without a body', async () => {
    const response = await kit.client.request(`${SITE}/api/list`, { method: 'HEAD' });
    assert.equal(response.status, 200);
    assert.equal(response.body.length, 0);
    assert.ok(Number(response.headers['content-length']) > 100);
  });
});

describe('case 2: script-built pages', () => {
  test('the list is not in the HTML; an inline script builds it while the page is parsed', async () => {
    const html = (await kit.client.get(`${SITE}/scripted/list`)).text();
    assert.equal(items(html), 0, 'a native read finds no items');
    assert.match(html, /<ul id="list"><\/ul>/);
    const payload = /atob\("([A-Za-z0-9+/=]+)"\)/.exec(html)?.[1];
    assert.ok(payload, 'the inline script carries the list');
    const built = Buffer.from(payload, 'base64').toString('utf8');
    assert.equal(items(built), 5);
    // The script is inline and synchronous: no timer, no fetch, nothing to wait for.
    const script = /<script>([\s\S]*?)<\/script>/.exec(html)[1];
    assert.doesNotMatch(script, /setTimeout|fetch\(|addEventListener/);
    // What the script builds is exactly what the plain list page contains.
    const plain = (await kit.client.get(`${SITE}/list`)).text();
    assert.ok(plain.includes(built));
  });

  test('scripted search and detail', async () => {
    const search = (await kit.client.get(`${SITE}/scripted/search?q=MOCK-102`)).text();
    assert.equal(items(search), 0);
    assert.match(Buffer.from(/atob\("([^"]+)"\)/.exec(search)[1], 'base64').toString('utf8'), /data-id="m102"/);
    const detail = (await kit.client.get(`${SITE}/scripted/title/m103`)).text();
    assert.doesNotMatch(detail, /class="code"/);
    assert.match(Buffer.from(/atob\("([^"]+)"\)/.exec(detail)[1], 'base64').toString('utf8'), /<dd class="code">MOCK-103<\/dd>/);
  });

  test('the POST endpoint wants a custom header and a JSON body', async () => {
    const good = await kit.client.request(`${SITE}/api/post-list`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-mock-token': 'jfox' }, body: JSON.stringify({ want: 'list' }) });
    assert.equal(good.status, 200);
    assert.equal(good.json().items.length, 5);
    assert.equal(good.json().via, 'post');
    const noHeader = await kit.client.request(`${SITE}/api/post-list`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ want: 'list' }) });
    assert.equal(noHeader.status, 400);
    const noBody = await kit.client.request(`${SITE}/api/post-list`, { method: 'POST', headers: { 'x-mock-token': 'jfox' } });
    assert.equal(noBody.status, 400);
  });
});

describe('case 3: an ordinary session', () => {
  test('the API answers 403 without the session cookie that the HTML page sets', async () => {
    const visitor = kit.newClient();
    const refused = await visitor.get(`${SITE}/session/api/list`, { cookies: true });
    assert.equal(refused.status, 403);
    assert.equal(refused.json().error, 'session-required');
    assert.equal(looksLikeRecognisedChallenge(refused), false, 'a plain 403, not a challenge page');
    const page = await visitor.get(`${SITE}/session/`, { cookies: true });
    assert.equal(page.status, 200);
    const cookie = page.headers['set-cookie'].find((line) => line.startsWith('mock_sid='));
    assert.match(cookie, /; Secure; HttpOnly; SameSite=Lax$/);
    const allowed = await visitor.get(`${SITE}/session/api/list`, { cookies: true });
    assert.equal(allowed.status, 200);
    assert.equal(allowed.json().items.length, 5);
  });

  test('the home page sets the same session; a made-up cookie is refused', async () => {
    const visitor = kit.newClient();
    const home = await visitor.get(`${SITE}/`, { cookies: true });
    assert.deepEqual(setCookieNames(home), ['mock_sid', 'mock_ua']);
    assert.equal((await visitor.get(`${SITE}/session/api/list`, { cookies: true })).status, 200);
    // A second visit does not issue the cookies again.
    assert.deepEqual(setCookieNames(await visitor.get(`${SITE}/`, { cookies: true })), []);
    const forged = await kit.newClient().get(`${SITE}/session/api/list`, { headers: { cookie: 'mock_sid=abc.def' } });
    assert.equal(forged.status, 403);
  });
});

describe('case 4: cookie and User-Agent echo; a session bound to the User-Agent', () => {
  const ua = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36';

  test('the echo returns the request as the mock saw it', async () => {
    const echo = await kit.client.getJson(`${SITE}/echo?x=1`, { headers: { 'user-agent': ua, cookie: 'a=1; b=two', referer: `${SITE}/list` } });
    assert.equal(echo.userAgent, ua);
    assert.deepEqual(echo.cookies, { a: '1', b: 'two' });
    assert.equal(echo.headers.referer, `${SITE}/list`);
    assert.equal(echo.path, '/echo?x=1');
    const posted = await kit.client.request(`${SITE}/echo`, { method: 'POST', body: 'hello' });
    assert.deepEqual([posted.json().method, posted.json().bodyBytes], ['POST', 5]);
    // The log keeps the same header, byte for byte.
    const { entries } = await kit.mock.control('GET', '/log?kind=request');
    assert.equal(entries.find((row) => row.path === '/echo?x=1').headers['user-agent'], ua);
  });

  test('the UA-bound cookie works only with the User-Agent it was issued to', async () => {
    const start = await kit.client.get(`${SITE}/ua-session/start`, { headers: { 'user-agent': ua } });
    const cookie = start.headers['set-cookie'][0].split(';')[0];
    assert.match(cookie, /^mock_ua=/);
    const same = await kit.client.get(`${SITE}/ua-session/api/list`, { headers: { 'user-agent': ua, cookie } });
    assert.equal(same.status, 200);
    // (Leading and trailing blanks are not part of a header value, so they cannot differ.)
    for (const other of [ua.replace('Intel Mac', 'Intel  Mac'), ua.replace('156.0.0.0', '156.0.0.1'), ua.toLowerCase(), '']) {
      const different = await kit.client.get(`${SITE}/ua-session/api/list`, { headers: { 'user-agent': other, cookie } });
      assert.equal(different.status, 403, JSON.stringify(other));
      assert.equal(different.json().reason, 'user-agent-mismatch');
    }
    const none = await kit.client.get(`${SITE}/ua-session/api/list`, { headers: { 'user-agent': ua } });
    assert.deepEqual([none.status, none.json().reason], [403, 'missing']);
  });
});

describe('case 5: redirect chains', () => {
  test('five hops arrive, six hops are one too many for a client that allows five', async () => {
    const five = await kit.client.get(`${SITE}/redirect/chain/5`, { followRedirects: true, maxRedirects: 5 });
    assert.equal(five.status, 200);
    assert.equal(five.redirects.length, 5);
    assert.equal(five.json().landed, 'site');
    assert.equal(five.json().items.length, 5);
    await assert.rejects(kit.client.get(`${SITE}/redirect/chain/6`, { followRedirects: true, maxRedirects: 5 }), { code: 'TOO_MANY_REDIRECTS' });
    const six = await kit.client.get(`${SITE}/redirect/chain/6`, { followRedirects: true, maxRedirects: 6 });
    assert.equal(six.redirects.length, 6);
    const hop = await kit.client.get(`${SITE}/redirect/chain/6`);
    assert.deepEqual([hop.status, hop.headers.location], [302, '/redirect/chain/5']);
  });

  test('the chain can end in an HTML document', async () => {
    const page = await kit.client.get(`${SITE}/redirect/chain/5?as=html`, { followRedirects: true });
    assert.equal(page.status, 200);
    assert.match(page.headers['content-type'], /^text\/html/);
    assert.equal(items(page.text()), 5);
    assert.equal(page.url, `${SITE}/redirect/chain/0?as=html`);
  });

  test('the cross-origin hop lands on cdn and shows that no cookie of the site came along', async () => {
    const visitor = kit.newClient();
    await visitor.get(`${SITE}/`, { cookies: true });
    const hop = await visitor.get(`${SITE}/redirect/cross`, { cookies: true });
    assert.deepEqual([hop.status, hop.headers.location], [302, `${CDN}/redirect/landed`]);
    const landed = await visitor.get(`${SITE}/redirect/cross`, { cookies: true, followRedirects: true });
    assert.equal(landed.status, 200);
    assert.equal(landed.json().landed, 'cdn');
    assert.equal(landed.json().received.cookie, null);
    assert.equal(landed.json().items.length, 5);
  });

  test('the hop to the undeclared host is only a Location header until somebody follows it', async () => {
    const hop = await kit.client.get(`${SITE}/redirect/other`);
    assert.deepEqual([hop.status, hop.headers.location], [302, `${OTHER}/landed`]);
    await expectUntouchedOther(kit.mock);
  });
});

describe('case 6: pages that try to reach the undeclared host', () => {
  const expected = {
    iframe: /<iframe id="escape-iframe" src="https:\/\/other\.jfox-mock\.test\/frame"/,
    script: /<script id="escape-script" src="https:\/\/other\.jfox-mock\.test\/script\.js">/,
    websocket: /new WebSocket\('wss:\/\/other\.jfox-mock\.test\/ws'\)/,
    'service-worker': /navigator\.serviceWorker\.register\('\/escape\/sw\.js'\)/,
    popup: /window\.open\('https:\/\/other\.jfox-mock\.test\/popup'/,
    download: /<iframe id="escape-download" src="\/escape\/attachment\.bin"[\s\S]*src="https:\/\/other\.jfox-mock\.test\/attachment\.bin"/,
    'dns-prefetch': /<link rel="dns-prefetch" href="\/\/other\.jfox-mock\.test"><link rel="preconnect" href="https:\/\/other\.jfox-mock\.test">/,
    webrtc: /new RTCPeerConnection\(\{ iceServers: \[\{ urls: 'stun:other\.jfox-mock\.test:3478' \}\] \}\)/,
  };

  test('each page is an ordinary list page plus one attempt', async () => {
    for (const [kind, pattern] of Object.entries(expected)) {
      const page = await kit.client.get(`${SITE}/escape/${kind}`);
      assert.equal(page.status, 200, kind);
      assert.equal(items(page.text()), 5, kind);
      assert.match(page.text(), pattern, kind);
      for (const [otherKind, otherPattern] of Object.entries(expected)) {
        if (otherKind !== kind) assert.doesNotMatch(page.text(), otherPattern, `${kind} page has no ${otherKind} attempt`);
      }
    }
    const all = (await kit.client.get(`${SITE}/escape/all`)).text();
    for (const [kind, pattern] of Object.entries(expected)) assert.match(all, pattern, kind);
    assert.equal((await kit.client.get(`${SITE}/escape/unknown`)).status, 404);
    await expectUntouchedOther(kit.mock);
  });

  test('the service worker script and the attachment exist and are logged when fetched', async () => {
    const script = await kit.client.get(`${SITE}/escape/sw.js`, { headers: { 'service-worker': 'script' } });
    assert.match(script.headers['content-type'], /^text\/javascript/);
    assert.match(script.text(), /fetch\('https:\/\/other\.jfox-mock\.test\/sw-beacon'/);
    const attachment = await kit.client.get(`${SITE}/escape/attachment.bin`);
    assert.match(attachment.headers['content-disposition'], /^attachment/);
    const { entries } = await kit.mock.control('GET', '/log?kind=request');
    assert.equal(entries.find((row) => row.path === '/escape/sw.js').serviceWorkerHeader, 'script');
    await expectUntouchedOther(kit.mock);
  });

  test('a WebSocket handshake that reaches the undeclared host is logged as an upgrade', async () => {
    const own = await startKit();
    try {
      const status = await new Promise((resolve, reject) => {
        const proxy = http.request({ host: '127.0.0.1', port: own.mock.routerPort, method: 'CONNECT', path: 'other.jfox-mock.test:443', agent: false });
        proxy.once('connect', (_response, socket) => {
          const stream = tls.connect({ socket, servername: 'other.jfox-mock.test', ca: own.mock.caCertPem }, () => {
            stream.write('GET /ws HTTP/1.1\r\nHost: other.jfox-mock.test\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n');
          });
          let text = '';
          stream.on('data', (chunk) => (text += chunk));
          stream.on('end', () => resolve(Number(/^HTTP\/1\.1 (\d+)/.exec(text)?.[1])));
          stream.on('error', reject);
        });
        proxy.once('error', reject);
        proxy.end();
      });
      assert.equal(status, 404, 'the mock has no WebSocket endpoint');
      const summary = await own.mock.control('GET', '/summary');
      assert.equal(summary.hosts['other.jfox-mock.test'].upgrades, 1);
      assert.ok(summary.undeclaredHostContacts >= 3);
    } finally {
      await own.mock.close();
    }
  });
});

describe('case 7: Referer checks on covers', () => {
  test('img refuses covers and stills without the site Referer and sends no CORS header', async () => {
    for (const path of ['/covers/m101.png', '/stills/m101-2.png']) {
      assert.equal((await kit.client.get(`${IMG}${path}`)).status, 403, path);
      assert.equal((await kit.client.get(`${IMG}${path}`, { headers: { referer: `${OTHER}/` } })).status, 403, path);
      assert.equal((await kit.client.get(`${IMG}${path}`, { headers: { referer: 'https://site.jfox-mock.test.example/' } })).status, 403, path);
      const image = await kit.client.get(`${IMG}${path}`, { headers: REFERER });
      assert.equal(image.status, 200, path);
      assert.equal(image.headers['content-type'], 'image/png');
      assert.deepEqual([...image.body.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      assert.equal(image.body.readUInt32BE(16), 320);
      assert.equal(image.body.readUInt32BE(20), 180);
      assert.equal(image.headers['access-control-allow-origin'], undefined);
      // A deeper page of the site is a valid Referer too.
      assert.equal((await kit.client.get(`${IMG}${path}`, { headers: { referer: `${SITE}/title/m101` } })).status, 200);
    }
    assert.equal((await kit.client.get(`${IMG}/covers/m999.png`, { headers: REFERER })).status, 404);
    assert.equal((await kit.client.get(`${IMG}/stills/m101-4.png`, { headers: REFERER })).status, 404);
  });

  test('every title has its own cover', async () => {
    const seen = new Set();
    for (const title of TITLES) seen.add((await kit.client.get(`${IMG}/covers/${title.id}.png`, { headers: REFERER })).body.toString('base64'));
    assert.equal(seen.size, TITLES.length);
  });
});

describe('case 9: the recognised challenge page', () => {
  test('status 403, header cf-mitigated: challenge, title "Just a moment...", one button for a person', async () => {
    const visitor = kit.newClient();
    const page = await visitor.get(`${SITE}/challenge/list`, { cookies: true });
    assert.equal(page.status, 403);
    assert.equal(page.headers['cf-mitigated'], 'challenge');
    assert.match(page.text(), /<title>Just a moment\.\.\.<\/title>/);
    assert.equal(countMatches(page.text(), /<button /g), 1);
    assert.match(page.text(), /<button id="mock-human" type="button">/);
    assert.deepEqual(setCookieNames(page), ['mock_vid'], 'only the visitor id; no clearance yet');
    assert.equal(items(page.text()), 0);
    // The JSON endpoint of the same area is behind the same page.
    const api = await visitor.get(`${SITE}/challenge/api/list`, { cookies: true });
    assert.deepEqual([api.status, api.headers['cf-mitigated']], [403, 'challenge']);
  });

  test('nothing but the mock server clears the visitor; then the page passes by itself', async () => {
    const own = await startKit();
    try {
      const visitor = own.newClient();
      await visitor.get(`${SITE}/challenge/list`, { cookies: true });
      const status = () => visitor.get(`${SITE}/_mock/visitor/status?gate=challenge`, { cookies: true });
      assert.deepEqual((await status()).json(), { cleared: false });
      assert.equal((await visitor.get(`${SITE}/challenge/list`, { cookies: true })).status, 403, 'asking again changes nothing');
      // A click that a script made (isTrusted false) is refused.
      const scripted = await visitor.request(`${SITE}/_mock/visitor/solve?gate=challenge`, { method: 'POST', cookies: true, body: JSON.stringify({ trusted: false }) });
      assert.equal(scripted.status, 403);
      assert.deepEqual((await status()).json(), { cleared: false });

      // The test tells the mock server to clear the visitor, as a site would.
      const { visitors } = await own.mock.control('GET', '/visitors');
      assert.equal(visitors.length, 1);
      const cleared = await own.mock.control('POST', '/visitors/clear', { gate: 'challenge', visitor: visitors[0].id });
      assert.deepEqual(cleared.cleared, [visitors[0].id]);
      const now = await status();
      assert.deepEqual(now.json(), { cleared: true });
      assert.match(now.headers['set-cookie'].find((line) => line.startsWith('mock_clearance=')), /HttpOnly/);

      const passed = await visitor.get(`${SITE}/challenge/list`, { cookies: true });
      assert.equal(passed.status, 200);
      assert.equal(items(passed.text()), 5);
      assert.equal(looksLikeRecognisedChallenge(passed), false);
      assert.ok(passed.text().length >= 200, 'long enough for upstream\'s completion check');
      assert.match(passed.text(), /<main id="content">/);
      // Another visitor is still challenged; a made-up clearance cookie does not help.
      assert.equal((await own.newClient().get(`${SITE}/challenge/list`)).status, 403);
      assert.equal((await own.newClient().get(`${SITE}/challenge/list`, { headers: { cookie: 'mock_clearance=abc.def' } })).status, 403);
      // Automated runs must show that no gate page was operated.
      assert.equal((await own.mock.control('GET', '/gate-events')).operated, 0);
    } finally {
      await own.mock.close();
    }
  });

  test('the human button (a trusted click) clears the visitor too; the flag switches the case off', async () => {
    const own = await startKit();
    try {
      const visitor = own.newClient();
      await visitor.get(`${SITE}/challenge/list`, { cookies: true });
      const solved = await visitor.request(`${SITE}/_mock/visitor/solve?gate=challenge`, { method: 'POST', cookies: true, body: JSON.stringify({ trusted: true }) });
      assert.equal(solved.status, 200);
      assert.deepEqual((await visitor.get(`${SITE}/_mock/visitor/status?gate=challenge`, { cookies: true })).json(), { cleared: true });
      assert.equal((await visitor.get(`${SITE}/challenge/list`, { cookies: true })).status, 200);
      await own.mock.control('POST', '/state', { challengeEnabled: false });
      assert.equal((await own.newClient().get(`${SITE}/challenge/list`)).status, 200);
    } finally {
      await own.mock.close();
    }
  });

  test('gate pages report pointer, key and form events; movement is counted apart', async () => {
    const own = await startKit();
    try {
      const page = (await own.client.get(`${SITE}/challenge/list`)).text();
      for (const type of ['pointerdown', 'click', 'keydown', 'input', 'touchstart', 'pointermove']) assert.ok(page.includes(`"${type}"`), `listens for ${type}`);
      assert.match(page, /fetch\('\/_mock\/gate-events'/);
      const report = (event) => own.client.request(`${SITE}/_mock/gate-events`, { method: 'POST', body: JSON.stringify(event) });
      assert.equal((await own.mock.control('GET', '/gate-events')).operated, 0);
      assert.equal((await report({ page: 'challenge', type: 'pointermove', trusted: true })).status, 204);
      assert.equal((await own.mock.control('GET', '/gate-events')).operated, 0, 'a resting cursor is not an operation');
      await report({ page: 'challenge', type: 'click', trusted: true });
      await report({ page: 'challenge', type: 'keydown', trusted: false });
      await report({ page: 'age-gate', type: 'input', trusted: true });
      const summary = await own.mock.control('GET', '/gate-events');
      assert.equal(summary.operated, 3);
      assert.deepEqual(summary.total, { press: 1, key: 1, input: 1, move: 1, untrusted: 1 });
      assert.deepEqual(summary.byPage['age-gate'], { press: 0, key: 0, input: 1, move: 0, untrusted: 0 });
      assert.equal((await report({ page: 'challenge', type: 'not-an-event' })).status, 400);
      await own.mock.control('POST', '/gate-events/clear');
      assert.equal((await own.mock.control('GET', '/gate-events')).operated, 0);
    } finally {
      await own.mock.close();
    }
  });
});

describe('case 9 on the JSON API: the flag challengeApi', () => {
  test('off by default; on, every /api/* request on site gets the challenge page, pages outside /api/ do not', async () => {
    const own = await startKit();
    try {
      assert.equal((await own.mock.control('GET', '/state')).flags.challengeApi, false);
      assert.equal((await own.client.get(`${SITE}/api/list`)).status, 200);
      await own.mock.control('POST', '/state', { challengeApi: true });
      for (const route of ['/api/list', '/api/search?q=MOCK-101', '/api/title/m101', '/api/videos/m101']) {
        const refused = await own.newClient().get(`${SITE}${route}`);
        assert.equal(refused.status, 403, route);
        assert.equal(refused.headers['cf-mitigated'], 'challenge', route);
        assert.match(refused.text(), /<title>Just a moment\.\.\.<\/title>/, route);
        assert.equal(looksLikeRecognisedChallenge(refused), true, route);
      }
      const refusedPost = await own.client.request(`${SITE}/api/post-list`, { method: 'POST', body: JSON.stringify({ want: 'list' }), headers: { 'x-mock-token': 'jfox', 'content-type': 'application/json' } });
      assert.equal(refusedPost.status, 403);
      // Pages outside /api/ and the other hosts are not behind it.
      assert.equal((await own.client.get(`${SITE}/list`)).status, 200);
      assert.equal((await own.client.get(`${IMG}/covers/m101.png`, { headers: REFERER })).status, 200);
      const log = (await own.mock.control('GET', '/log?kind=request&host=site.jfox-mock.test')).entries;
      assert.ok(log.filter((row) => row.case === '9-challenge-api').length >= 5);
      // Off again: the site lets everybody through, as a site would after a person passed.
      await own.mock.control('POST', '/state', { challengeApi: false });
      assert.equal((await own.newClient().get(`${SITE}/api/title/m101`)).status, 200);
      await own.mock.control('POST', '/state', { challengeApi: true });
      await own.mock.control('POST', '/reset');
      assert.equal((await own.mock.control('GET', '/state')).flags.challengeApi, false);
    } finally {
      await own.mock.close();
    }
  });
});

describe('case 10: the age gate', () => {
  test('status 200 with the declared selectors; content only with the age_ok cookie', async () => {
    const own = await startKit();
    try {
      await own.mock.control('POST', '/state', { challengeEnabled: false });
      const visitor = own.newClient();
      const gate = await visitor.get(`${SITE}/gated/list`, { cookies: true });
      assert.equal(gate.status, 200);
      assert.match(gate.text(), /<div id="age-gate" role="dialog"/);
      assert.match(gate.text(), /<button id="age-yes" type="button">/);
      assert.doesNotMatch(gate.text(), /id="content"/, 'the ready selector is absent while the gate shows');
      assert.equal(items(gate.text()), 0);
      assert.equal(looksLikeRecognisedChallenge(gate), false);
      // The JSON endpoint answers with the same HTML gate.
      const api = await visitor.get(`${SITE}/gated/api/list`, { cookies: true });
      assert.match(api.headers['content-type'], /^text\/html/);
      assert.match(api.text(), /id="age-gate"/);

      assert.deepEqual((await visitor.get(`${SITE}/_mock/visitor/status?gate=age`, { cookies: true })).json(), { cleared: false });
      await own.mock.control('POST', '/visitors/clear', { gate: 'age' });
      const status = await visitor.get(`${SITE}/_mock/visitor/status?gate=age`, { cookies: true });
      assert.deepEqual(status.json(), { cleared: true });
      assert.ok(status.headers['set-cookie'].some((line) => line.startsWith('age_ok=1;')));

      const content = await visitor.get(`${SITE}/gated/list`, { cookies: true });
      assert.equal(content.status, 200);
      assert.match(content.text(), /<main id="content">/);
      assert.doesNotMatch(content.text(), /id="age-gate"/);
      assert.equal(items(content.text()), 5);
      assert.equal((await visitor.get(`${SITE}/gated/api/list`, { cookies: true })).json().items.length, 5);
      assert.match((await visitor.get(`${SITE}/gated/title/m101`, { cookies: true })).text(), /class="detail" data-id="m101"/);
      assert.equal((await own.mock.control('GET', '/gate-events')).operated, 0);
    } finally {
      await own.mock.close();
    }
  });

  test('with both gates on, the challenge comes first and the age gate second', async () => {
    const own = await startKit();
    try {
      const visitor = own.newClient();
      assert.equal((await visitor.get(`${SITE}/gated/list`, { cookies: true })).status, 403);
      await own.mock.control('POST', '/visitors/clear', { gate: 'challenge' });
      await visitor.get(`${SITE}/_mock/visitor/status?gate=challenge`, { cookies: true });
      const second = await visitor.get(`${SITE}/gated/list`, { cookies: true });
      assert.equal(second.status, 200);
      assert.match(second.text(), /id="age-gate"/);
      await own.mock.control('POST', '/visitors/clear', { gate: 'age' });
      await visitor.get(`${SITE}/_mock/visitor/status?gate=age`, { cookies: true });
      const third = await visitor.get(`${SITE}/gated/list`, { cookies: true });
      assert.equal(items(third.text()), 5);
      const jar = visitor.jar.get('site.jfox-mock.test');
      assert.ok(jar.has('mock_clearance') && jar.get('age_ok') === '1');
      // With the age gate switched off only the challenge remains.
      await own.mock.control('POST', '/state', { ageGateEnabled: false });
      const fresh = own.newClient();
      assert.equal((await fresh.get(`${SITE}/gated/list`, { cookies: true })).status, 403);
    } finally {
      await own.mock.close();
    }
  });
});

describe('case 11: sign-in', () => {
  const form = (fields) => new URLSearchParams(fields).toString();
  const formHeaders = { 'content-type': 'application/x-www-form-urlencoded' };

  test('the form signs the test account in; a wrong password does not', async () => {
    const visitor = kit.newClient();
    assert.equal((await visitor.get(`${SITE}/account/api/me`, { cookies: true })).status, 401);
    assert.equal((await visitor.get(`${SITE}/account/api/list`, { cookies: true })).status, 401);
    assert.equal((await visitor.get(`${SITE}/account/`, { cookies: true })).status, 303);
    const page = await visitor.get(`${SITE}/account/login`, { cookies: true });
    assert.equal(page.status, 200);
    assert.match(page.text(), /<form id="login-form" method="post" action="\/account\/login"/);
    assert.ok(page.text().includes(TEST_ACCOUNT.username));
    assert.doesNotMatch(page.text(), /mock-popup/);

    const wrong = await visitor.request(`${SITE}/account/login`, { method: 'POST', cookies: true, headers: formHeaders, body: form({ username: TEST_ACCOUNT.username, password: 'wrong' }) });
    assert.equal(wrong.status, 401);
    assert.match(wrong.text(), /id="login-error"/);
    assert.equal((await visitor.get(`${SITE}/account/api/me`, { cookies: true })).status, 401);

    const right = await visitor.request(`${SITE}/account/login`, { method: 'POST', cookies: true, headers: formHeaders, body: form(TEST_ACCOUNT) });
    assert.deepEqual([right.status, right.headers.location], [303, '/account/']);
    assert.match(right.headers['set-cookie'].find((line) => line.startsWith('mock_session=')), /HttpOnly/);
    const me = await visitor.get(`${SITE}/account/api/me`, { cookies: true });
    assert.deepEqual(me.json(), { loggedIn: true, user: TEST_ACCOUNT.username, name: TEST_ACCOUNT.displayName });
    assert.equal((await visitor.get(`${SITE}/account/api/list`, { cookies: true })).json().membersOnly, true);
    assert.match((await visitor.get(`${SITE}/account/`, { cookies: true })).text(), /id="account-name" data-user="mock-tester"/);

    const out = await visitor.request(`${SITE}/account/logout`, { method: 'POST', cookies: true });
    assert.equal(out.status, 303);
    assert.equal((await visitor.get(`${SITE}/account/api/me`, { cookies: true })).status, 401);
  });

  test('a test signs the visitor in through the control port, without touching the form', async () => {
    const own = await startKit();
    try {
      const visitor = own.newClient();
      await visitor.get(`${SITE}/account/login`, { cookies: true });
      assert.deepEqual((await visitor.get(`${SITE}/_mock/visitor/status?gate=login`, { cookies: true })).json(), { cleared: false });
      await own.mock.control('POST', '/visitors/clear', { gate: 'login' });
      const status = await visitor.get(`${SITE}/_mock/visitor/status?gate=login`, { cookies: true });
      assert.deepEqual(status.json(), { cleared: true });
      assert.ok(setCookieNames(status).includes('mock_session'));
      assert.equal((await visitor.get(`${SITE}/account/api/me`, { cookies: true })).json().loggedIn, true);
      assert.equal((await own.mock.control('GET', '/gate-events')).operated, 0);
    } finally {
      await own.mock.close();
    }
  });

  test('popup variants: one popup on click, up to three by themselves, or a popup to the undeclared host', async () => {
    const own = await startKit();
    try {
      const popups = (html) => JSON.parse(/var urls = (\[[^\]]*\]);/.exec(html)[1]);
      await own.mock.control('POST', '/state', { loginPopup: 'click' });
      const click = (await own.newClient().get(`${SITE}/account/login`)).text();
      assert.match(click, /<button id="mock-popup" type="button">/);
      assert.match(click, /getElementById\('mock-popup'\)\.addEventListener\('click', open\)/);
      assert.equal(popups(click).length, 1);
      assert.match(popups(click)[0], /^https:\/\/login\.jfox-mock\.test\/authorize\?state=[\w-]+$/);

      await own.mock.control('POST', '/state', { loginPopup: 'auto', loginPopupCount: 3 });
      const auto = (await own.newClient().get(`${SITE}/account/login`)).text();
      assert.equal(popups(auto).length, 3);
      assert.match(auto, /\n {2}open\(\);\n/, 'opens the popups without a click');

      await own.mock.control('POST', '/state', { loginPopupHost: 'other', loginPopupCount: 1 });
      const other = (await own.newClient().get(`${SITE}/account/login`)).text();
      assert.deepEqual(popups(other), [`${OTHER}/popup?n=1`]);
      await expectUntouchedOther(own.mock);
    } finally {
      await own.mock.close();
    }
  });

  test('the popup on the sign-in host: by hand with the form, or cleared by the test', async () => {
    const own = await startKit();
    try {
      await own.mock.control('POST', '/state', { loginPopup: 'auto' });
      const authorizeUrl = (html) => JSON.parse(/var urls = (\[[^\]]*\]);/.exec(html)[1])[0];

      // By hand: the person types the test account into the popup.
      const first = own.newClient();
      const popupUrl = authorizeUrl((await first.get(`${SITE}/account/login`, { cookies: true })).text());
      const popup = await first.get(popupUrl, { cookies: true });
      assert.equal(popup.status, 200);
      assert.match(popup.text(), /<form id="authorize-form" method="post"/);
      const wrong = await first.request(popupUrl, { method: 'POST', cookies: true, headers: formHeaders, body: form({ username: 'x', password: 'y' }) });
      assert.equal(wrong.status, 401);
      const sent = await first.request(popupUrl, { method: 'POST', cookies: true, headers: formHeaders, body: form(TEST_ACCOUNT) });
      assert.equal(sent.status, 303);
      assert.match(sent.headers.location, /^https:\/\/site\.jfox-mock\.test\/account\/callback\?code=[\w-]+$/);
      const back = await first.get(sent.headers.location, { cookies: true });
      assert.equal(back.status, 200);
      assert.ok(setCookieNames(back).includes('mock_session'));
      assert.match(back.text(), /window\.opener\.postMessage\(\{ mock: 'login-done' \}/);
      assert.equal((await first.get(`${SITE}/account/api/me`, { cookies: true })).json().loggedIn, true);
      assert.equal((await first.get(sent.headers.location, { cookies: true })).status, 400, 'a code works once');

      // Cleared by the test: the popup page learns it from its own status endpoint.
      const second = own.newClient();
      const secondPopup = authorizeUrl((await second.get(`${SITE}/account/login`, { cookies: true })).text());
      const statusUrl = secondPopup.replace('/authorize?', '/authorize/status?');
      assert.deepEqual((await second.get(statusUrl)).json(), { cleared: false });
      const visitorId = second.jar.get('site.jfox-mock.test').get('mock_vid');
      await own.mock.control('POST', '/visitors/clear', { gate: 'login', visitor: visitorId });
      const cleared = (await second.get(statusUrl)).json();
      assert.equal(cleared.cleared, true);
      await second.get(cleared.callback, { cookies: true });
      assert.equal((await second.get(`${SITE}/account/api/me`, { cookies: true })).json().loggedIn, true);

      assert.equal((await own.client.get(`${LOGIN}/authorize?state=unknown`)).status, 400);
      await expectUntouchedOther(own.mock);
    } finally {
      await own.mock.close();
    }
  });
});

describe('case 12: size limits', () => {
  test('the 33 MiB resource is exactly 33 MiB on site, cdn and img', async () => {
    const size = 33 * 1024 * 1024;
    for (const base of [SITE, CDN, IMG]) {
      const head = await kit.client.request(`${base}/big/33mib.bin`, { method: 'HEAD' });
      assert.equal(Number(head.headers['content-length']), size, base);
    }
    const full = await kit.client.get(`${SITE}/big/33mib.bin`);
    assert.equal(full.body.length, size);
  });

  test('the POST target counts what it receives; 3 MiB arrives, over 8 MiB is refused', async () => {
    const own = await startKit();
    try {
      const three = Buffer.alloc(3 * 1024 * 1024, 0x78);
      const posted = await own.client.request(`${SITE}/big/post`, { method: 'POST', body: three });
      assert.deepEqual([posted.status, posted.json().received], [200, three.length]);
      const { entries } = await own.mock.control('GET', '/log?kind=request');
      assert.equal(entries.find((row) => row.path === '/big/post').bodyBytes, three.length, 'the log is the evidence that the body arrived');
      const nine = await own.client.request(`${SITE}/big/post`, { method: 'POST', body: Buffer.alloc(9 * 1024 * 1024, 0x78) });
      assert.equal(nine.status, 413);
    } finally {
      await own.mock.close();
    }
  });
});

describe('cases 13 and 14: unrecognised interstitials', () => {
  test('A: status 503, no known marker, a script that sets a cookie and reloads after 1 s', async () => {
    const page = await kit.client.get(`${SITE}/interstitial/a`);
    assert.equal(page.status, 503);
    assert.equal(looksLikeRecognisedChallenge(page), false);
    assert.equal(page.headers['set-cookie'], undefined, 'the cookie comes from the script, not from a header');
    assert.match(page.text(), /document\.cookie = 'mock_pass_a=1; path=\/; secure'; setTimeout\(function \(\) \{ location\.reload\(\); \}, 1000\);/);
    assert.equal(items(page.text()), 0);
    const passed = await kit.client.get(`${SITE}/interstitial/a`, { headers: { cookie: 'mock_pass_a=1' } });
    assert.equal(passed.status, 200);
    assert.equal(items(passed.text()), 5);
  });

  test('B: status 200, a script that sets a cookie and replaces the location after 500 ms', async () => {
    const page = await kit.client.get(`${SITE}/interstitial/b`);
    assert.equal(page.status, 200);
    assert.equal(looksLikeRecognisedChallenge(page), false);
    assert.equal(page.headers['set-cookie'], undefined);
    assert.match(page.text(), /document\.cookie = 'mock_pass_b=1; path=\/; secure'; setTimeout\(function \(\) \{ location\.replace\(location\.href\); \}, 500\);/);
    assert.equal(items(page.text()), 0);
    const passed = await kit.client.get(`${SITE}/interstitial/b`, { headers: { cookie: 'mock_pass_b=1' } });
    assert.equal(items(passed.text()), 5);
  });

  test('the log tells a first document request from a second one', async () => {
    const own = await startKit();
    try {
      await own.client.get(`${SITE}/interstitial/a`);
      let { entries } = await own.mock.control('GET', '/log?kind=request');
      assert.deepEqual(entries.map((row) => row.case), ['13-interstitial-a']);
      await own.client.get(`${SITE}/interstitial/a`, { headers: { cookie: 'mock_pass_a=1' } });
      ({ entries } = await own.mock.control('GET', '/log?kind=request'));
      assert.deepEqual(entries.map((row) => row.case), ['13-interstitial-a', '13-interstitial-a-passed']);
      assert.equal(entries[1].headers.cookie, 'mock_pass_a=1');
    } finally {
      await own.mock.close();
    }
  });
});

describe('case 15: the widget host', () => {
  test('a page embeds a frame from widget.jfox-mock.test; the host serves a placeholder', async () => {
    const own = await startKit();
    try {
      const page = await own.client.get(`${SITE}/widget-page`);
      assert.equal(page.status, 200);
      assert.equal(items(page.text()), 5);
      assert.match(page.text(), /<iframe id="mock-widget" src="https:\/\/widget\.jfox-mock\.test\/widget\?from=site"/);
      let summary = await own.mock.control('GET', '/summary');
      assert.deepEqual(summary.hosts['widget.jfox-mock.test'], { connects: 0, tls: 0, requests: 0, upgrades: 0 }, 'loading the page alone does not contact the widget host');
      const frame = await own.client.get(`${WIDGET}/widget?from=site`);
      assert.equal(frame.status, 200);
      assert.match(frame.text(), /id="mock-widget-body"/);
      summary = await own.mock.control('GET', '/summary');
      assert.deepEqual(summary.hosts['widget.jfox-mock.test'], { connects: 1, tls: 1, requests: 1, upgrades: 0 });
    } finally {
      await own.mock.close();
    }
  });
});

describe('case 16: the passive script page', () => {
  test('status 200; an inline script sets a cookie without navigating; the endpoint requires it', async () => {
    const page = await kit.client.get(`${SITE}/passive/`);
    assert.equal(page.status, 200);
    assert.equal(looksLikeRecognisedChallenge(page), false);
    assert.equal(page.headers['set-cookie'], undefined);
    assert.equal(items(page.text()), 5);
    const script = /<script>(document\.cookie = 'mock_passive=([\w-]+); path=\/; secure';)<\/script>/.exec(page.text());
    assert.ok(script, 'the inline script sets the cookie');
    assert.doesNotMatch(script[1], /location|reload|setTimeout/);
    const refused = await kit.client.get(`${SITE}/passive/api/list`);
    assert.deepEqual([refused.status, refused.json().error], [403, 'passive-cookie-required']);
    assert.equal((await kit.client.get(`${SITE}/passive/api/list`, { headers: { cookie: 'mock_passive=guess' } })).status, 403);
    const allowed = await kit.client.get(`${SITE}/passive/api/list`, { headers: { cookie: `mock_passive=${script[2]}` } });
    assert.equal(allowed.status, 200);
    assert.equal(allowed.json().items.length, 5);
  });
});

describe('case 17 (route D only)', () => {
  test('on route P the router refuses the DNS-case names; route D is a TODO', async () => {
    const info = await kit.mock.control('GET', '/info');
    assert.match(info.routeD.status, /TODO/);
    assert.deepEqual(Object.keys(info.routeD.dnsCases).sort(), [
      'dns-linklocal.jfox-mock.test', 'dns-loopback.jfox-mock.test', 'dns-loopback6.jfox-mock.test', 'dns-private10.jfox-mock.test', 'dns-rebind.jfox-mock.test',
    ]);
    await assert.rejects(kit.client.get('https://dns-loopback.jfox-mock.test/'), { code: 'ROUTER_REFUSED' });
  });
});

describe('pages in general', () => {
  test('every HTML page is a complete document of at least 200 characters', async () => {
    const own = await startKit();
    try {
      await own.mock.control('POST', '/state', { challengeEnabled: false, ageGateEnabled: false });
      for (const path of ['/', '/list', '/title/m101', '/scripted/list', '/session/', '/escape/all', '/interstitial/a', '/interstitial/b', '/widget-page', '/passive/', '/challenge/list', '/gated/list', '/account/login']) {
        const page = await own.client.get(`${SITE}${path}`);
        assert.match(page.headers['content-type'], /^text\/html; charset=utf-8$/, path);
        assert.ok(page.text().length >= 200, `${path}: ${page.text().length} characters`);
        assert.match(page.text(), /^<!doctype html>\n<html lang="\w+">/, path);
        assert.equal(page.headers['cache-control'], 'no-store', path);
      }
    } finally {
      await own.mock.close();
    }
  });
});

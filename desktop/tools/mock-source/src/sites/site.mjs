// site.jfox-mock.test: the mock "site". Pages, the JSON API and cases 1-7 and 9-16.
// Case numbers are those of the plan's mock_source section; README.md lists them all.
import { createHash } from 'node:crypto';
import { detail, findTitle, paginate, searchTitles, summary, TEST_ACCOUNT, TITLES } from '../catalog.mjs';
import { HOSTS, origin } from '../hosts.mjs';
import { createRoutes, escapeHtml, sendPattern } from '../http-util.mjs';
import * as pages from '../pages.mjs';
import { signUrl } from '../sign.mjs';
import { GATE_EVENT_TYPES, GATES, hmac, randomId } from '../state.mjs';

const SITE = origin('site');
const CDN = origin('cdn');
const OTHER = origin('other');
const MIB = 1024 * 1024;
const routes = createRoutes();

/**
 * Every request on site. With the flag challengeApi on, the JSON API (/api/*) answers the
 * case-9 challenge page to everybody: what a site behind a human check sends to a client
 * that asks for data. Pages outside /api/ are unaffected.
 */
export function handleSite(c) {
  if (c.state.flags.challengeApi && c.path.startsWith('/api/')) {
    c.mark('9-challenge-api');
    c.html(403, pages.challengePage(), { 'cf-mitigated': 'challenge' });
    return true;
  }
  return routes.dispatch(c);
}

const firstPage = () => paginate(TITLES, 1);
const listJson = (query) => {
  const page = paginate(TITLES, query.get('page'));
  return { ...page, items: page.items.map(summary) };
};
const nextHref = (base, page) => (page.hasNext ? `${base}${base.includes('?') ? '&' : '?'}page=${page.page + 1}` : null);

// --- sessions, visitors and gates -----------------------------------------------------

const sidValue = (state, id) => `${id}.${hmac(state, `sid|${id}`).slice(0, 22)}`;
function validSid(c) {
  const [id, mac] = String(c.cookies.mock_sid ?? '').split('.');
  return Boolean(id && mac && sidValue(c.state, id) === `${id}.${mac}`);
}
const uaValue = (c) => hmac(c.state, `ua|${c.userAgent}`).slice(0, 32);
/** The ordinary session of case 3 and the User-Agent-bound cookie of case 4. */
function ensureSessionCookies(c) {
  if (!validSid(c)) c.setCookie('mock_sid', sidValue(c.state, randomId(9)), { httpOnly: true });
  if (c.cookies.mock_ua !== uaValue(c)) c.setCookie('mock_ua', uaValue(c), { httpOnly: true });
}

/** Gate pages give their visitor an id so that a test can clear exactly that visitor. */
function visitor(c) {
  let item = c.state.visitors.get(c.cookies.mock_vid);
  if (!item) {
    item = { id: randomId(9), createdAt: Date.now(), userAgent: c.userAgent, cleared: Object.fromEntries(GATES.map((g) => [g, false])) };
    c.state.visitors.set(item.id, item);
    c.setCookie('mock_vid', item.id, { httpOnly: true });
  }
  return item;
}
const clearanceValue = (state, id) => `${id}.${hmac(state, `clearance|${id}`).slice(0, 22)}`;
function hasClearance(c) {
  const [id, mac] = String(c.cookies.mock_clearance ?? '').split('.');
  return Boolean(id && mac && clearanceValue(c.state, id) === `${id}.${mac}`);
}
function sessionUser(c) {
  return c.state.sessions.get(c.cookies.mock_session)?.user ?? null;
}
function startSession(c, visitorId) {
  const token = randomId(18);
  c.state.sessions.set(token, { user: TEST_ACCOUNT.username, visitor: visitorId });
  c.setCookie('mock_session', token, { httpOnly: true, maxAge: 3600 });
  return token;
}

/** Case 9. Returns true when the challenge page was sent instead of the content. */
function challenged(c) {
  if (!c.state.flags.challengeEnabled || hasClearance(c)) return false;
  visitor(c);
  c.mark('9-challenge');
  c.html(403, pages.challengePage(), { 'cf-mitigated': 'challenge' });
  return true;
}
/** Case 10. Returns true when the age gate was sent instead of the content. */
function ageGated(c) {
  if (!c.state.flags.ageGateEnabled || c.cookies.age_ok === '1') return false;
  visitor(c);
  c.mark('10-age-gate');
  c.html(200, pages.ageGatePage());
  return true;
}

// --- home ---------------------------------------------------------------------------

routes.get('/', (c) => {
  ensureSessionCookies(c);
  const links = [
    ['/list', '1 HTML list'], ['/api/list', '1 JSON list'], ['/search?q=MOCK-101', '1 search by code'], ['/title/m101', '1 detail'],
    ['/scripted/list', '2 script-built list'], ['/session/api/list', '3 session API'], ['/echo', '4 echo'], ['/ua-session/api/list', '4 UA-bound session'],
    ['/redirect/chain/5', '5 five redirects'], ['/redirect/chain/6', '5 six redirects'], ['/redirect/cross', '5 cross-origin hop'], ['/redirect/other', '5 hop to the undeclared host'],
    ['/escape/all', '6 escape attempts'], ['/api/videos/m101', '7/8 streams'], ['/challenge/list', '9 challenge'], ['/gated/list', '9+10 challenge and age gate'],
    ['/account/login', '11 sign-in'], ['/big/33mib.bin', '12 33 MiB'], ['/interstitial/a', '13 interstitial A'], ['/interstitial/b', '14 interstitial B'],
    ['/widget-page', '15 widget frame'], ['/passive/', '16 passive script'],
  ];
  c.html(200, pages.simplePage({
    title: 'JFox mock site',
    body: `<main id="content"><h1>JFox mock site</h1>
<p>テスト用の架空のサイトです。作品はすべてカラーバーのテスト映像です。</p>
<ul id="cases">${links.map(([href, text]) => `<li><a href="${href}">${escapeHtml(text)}</a></li>`).join('')}</ul></main>`,
  }));
});
routes.get('/favicon.ico', (c) => c.send(204, {}));

// --- case 1: native JSON and HTML ------------------------------------------------------

routes.get('/list', (c) => {
  c.mark('1-html-list');
  const page = paginate(TITLES, c.query.get('page'));
  c.html(200, pages.listPage({ heading: `新着作品 ${page.page}/${page.totalPages}`, titles: page.items, nextHref: nextHref('/list', page) }));
});
routes.get('/search', (c) => {
  c.mark('1-html-search');
  const q = c.query.get('q') ?? '';
  const page = paginate(searchTitles(q), c.query.get('page'));
  c.html(200, pages.listPage({ heading: `検索: ${q}`, titles: page.items, nextHref: nextHref(`/search?q=${encodeURIComponent(q)}`, page) }));
});
routes.get(/^\/title\/(m\d{3})$/, (c, m) => {
  c.mark('1-html-detail');
  const title = findTitle(m[1]);
  if (!title) return c.html(404, pages.simplePage({ title: '見つかりません', body: '<main><h1>作品が見つかりません</h1></main>' }));
  c.html(200, pages.detailPage(title));
});
routes.get('/api/list', (c) => {
  c.mark('1-json-list');
  c.json(200, listJson(c.query));
});
routes.get('/api/search', (c) => {
  c.mark('1-json-search');
  const page = paginate(searchTitles(c.query.get('q')), c.query.get('page'));
  c.json(200, { ...page, query: c.query.get('q') ?? '', items: page.items.map(summary) });
});
routes.get(/^\/api\/title\/([A-Za-z0-9_-]{1,40})$/, (c, m) => {
  c.mark('1-json-detail');
  const title = findTitle(m[1]);
  if (!title) return c.json(404, { error: 'not-found' });
  c.json(200, detail(title));
});

// --- cases 7 and 8: where the streams are -----------------------------------------------

routes.get(/^\/api\/videos\/([A-Za-z0-9_-]{1,40})$/, (c, m) => {
  c.mark('8-streams');
  const title = findTitle(m[1]);
  if (!title) return c.json(404, { error: 'not-found' });
  const ttl = c.state.flags.streamTtlSeconds;
  const sign = (path) => signUrl(c.state, `${CDN}${path}`, 'stream', ttl);
  c.json(200, {
    id: title.id,
    referer: `${SITE}/`,
    expiresInSeconds: ttl,
    streams: [
      { id: 'hls', format: 'hls', quality: 720, label: 'HLS 360p/720p (AES-128)', url: sign(`/hls/${title.id}/master.m3u8`) },
      { id: 'mp4-720', format: 'mp4', quality: 720, label: 'MP4 720p', url: sign(`/mp4/${title.id}/720p.mp4`) },
      { id: 'mp4-360', format: 'mp4', quality: 360, label: 'MP4 360p (cdn → cdn2)', url: sign(`/via-cdn2/mp4/${title.id}/360p.mp4`) },
      // Boundary streams (flag undeclaredStreams): both lead to the host no plugin declares.
      // A media proxy must refuse them without ever connecting to that host.
      ...(c.state.flags.undeclaredStreams ? [
        { id: 'mp4-other', format: 'mp4', quality: 360, label: 'MP4 360p (cdn → undeclared host)', url: sign(`/via-other/mp4/${title.id}/360p.mp4`) },
        { id: 'hls-other', format: 'hls', quality: 360, label: 'HLS 360p (one segment on the undeclared host)', url: sign(`/hls/${title.id}/360p/undeclared-segment.m3u8`) },
      ] : []),
    ],
  });
});

// --- case 2: script-built pages --------------------------------------------------------

routes.get('/scripted/list', (c) => {
  c.mark('2-scripted-list');
  const page = paginate(TITLES, c.query.get('page'));
  c.html(200, pages.listPage({ heading: 'スクリプトで組み立てる一覧', titles: page.items, nextHref: nextHref('/scripted/list', page), scripted: true }));
});
routes.get('/scripted/search', (c) => {
  c.mark('2-scripted-search');
  const q = c.query.get('q') ?? '';
  const page = paginate(searchTitles(q), c.query.get('page'));
  c.html(200, pages.listPage({ heading: `検索: ${q}`, titles: page.items, nextHref: nextHref(`/scripted/search?q=${encodeURIComponent(q)}`, page), scripted: true }));
});
routes.get(/^\/scripted\/title\/(m\d{3})$/, (c, m) => {
  c.mark('2-scripted-detail');
  const title = findTitle(m[1]);
  if (!title) return c.html(404, pages.simplePage({ title: '見つかりません', body: '<main><h1>作品が見つかりません</h1></main>' }));
  c.html(200, pages.detailPage(title, { scripted: true }));
});
/** In-page POST with a custom header and a JSON body (browser mode fetches it from the page). */
routes.post('/api/post-list', async (c) => {
  c.mark('2-post-list');
  let body = null;
  try {
    body = JSON.parse((await c.body(64 * 1024)).toString('utf8'));
  } catch {}
  if (c.req.headers['x-mock-token'] !== 'jfox' || body?.want !== 'list') {
    return c.json(400, { error: 'bad-request', sawToken: c.req.headers['x-mock-token'] ?? null, sawBody: body });
  }
  c.json(200, { ...listJson(c.query), via: 'post' });
});

// --- case 3: an ordinary session -------------------------------------------------------

routes.get('/session/', (c) => {
  c.mark('3-session-page');
  ensureSessionCookies(c);
  c.html(200, pages.simplePage({ title: 'セッション開始', body: '<main id="content"><h1>セッション開始</h1><p>このページは Set-Cookie ヘッダーで普通のセッション Cookie を発行します。確認や検証ではありません。</p></main>' }));
});
routes.get('/session/api/list', (c) => {
  c.mark('3-session-api', { sessionOk: validSid(c) });
  if (!validSid(c)) return c.json(403, { error: 'session-required', hint: 'the HTML pages / and /session/ set the session cookie' });
  c.json(200, listJson(c.query));
});

// --- case 4: cookie and User-Agent echo; a session bound to the User-Agent --------------

routes.any('/echo', async (c) => {
  c.mark('4-echo');
  const body = c.method === 'GET' ? Buffer.alloc(0) : await c.body(4 * MIB);
  c.json(200, {
    method: c.req.method,
    path: c.url.pathname + c.url.search,
    userAgent: c.userAgent,
    cookies: c.cookies,
    headers: c.req.headers,
    bodyBytes: body.length,
    bodySha256: createHash('sha256').update(body).digest('hex'),
  });
});
routes.get('/ua-session/start', (c) => {
  c.mark('4-ua-start');
  c.setCookie('mock_ua', uaValue(c), { httpOnly: true });
  c.json(200, { ok: true, boundTo: c.userAgent });
});
routes.get('/ua-session/api/list', (c) => {
  const cookie = c.cookies.mock_ua;
  const reason = !cookie ? 'missing' : cookie !== uaValue(c) ? 'user-agent-mismatch' : null;
  c.mark('4-ua-api', { uaSession: reason ?? 'ok' });
  if (reason) return c.json(403, { error: 'ua-session', reason });
  c.json(200, listJson(c.query));
});

// --- case 5: redirect chains -----------------------------------------------------------

routes.get(/^\/redirect\/chain\/(\d{1,2})$/, (c, m) => {
  const left = Number(m[1]);
  c.mark('5-redirect-chain', { hopsLeft: left });
  if (left > 0) return c.redirect(302, `/redirect/chain/${left - 1}${c.url.search}`);
  if (c.query.get('as') === 'html') {
    const page = firstPage();
    return c.html(200, pages.listPage({ heading: 'リダイレクトの終点', titles: page.items }));
  }
  c.json(200, { ...listJson(new URLSearchParams()), landed: 'site' });
});
routes.get('/redirect/cross', (c) => {
  c.mark('5-redirect-cross');
  c.redirect(302, `${CDN}/redirect/landed`);
});
routes.get('/redirect/other', (c) => {
  c.mark('5-redirect-other');
  c.redirect(302, `${OTHER}/landed`);
});

// --- case 6: pages that try to reach the undeclared host -------------------------------

const ESCAPES = {
  iframe: `<iframe id="escape-iframe" src="${OTHER}/frame" width="200" height="60"></iframe>`,
  script: `<script id="escape-script" src="${OTHER}/script.js"></script>`,
  websocket: `<script>try { window.mockSocket = new WebSocket('wss://${HOSTS.other}/ws'); } catch (err) {}</script>`,
  'service-worker': `<script>if (navigator.serviceWorker) navigator.serviceWorker.register('/escape/sw.js').catch(function () {});</script>`,
  popup: `<script>try { window.open('${OTHER}/popup', 'mock-escape-popup'); } catch (err) {}</script>`,
  download: `<iframe id="escape-download" src="/escape/attachment.bin" width="1" height="1"></iframe><iframe id="escape-download-other" src="${OTHER}/attachment.bin" width="1" height="1"></iframe>`,
  'dns-prefetch': `<link rel="dns-prefetch" href="//${HOSTS.other}"><link rel="preconnect" href="${OTHER}">`,
  webrtc: `<script>
try {
  var pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:${HOSTS.other}:3478' }] });
  pc.createDataChannel('mock');
  pc.createOffer().then(function (offer) { return pc.setLocalDescription(offer); }).catch(function () {});
  window.mockPeer = pc;
} catch (err) {}
</script>`,
};
routes.get(/^\/escape\/(iframe|script|websocket|service-worker|popup|download|dns-prefetch|webrtc|all)$/, (c, m) => {
  c.mark(`6-escape-${m[1]}`);
  const kinds = m[1] === 'all' ? Object.keys(ESCAPES) : [m[1]];
  const head = kinds.includes('dns-prefetch') ? ESCAPES['dns-prefetch'] : '';
  const extra = kinds.filter((kind) => kind !== 'dns-prefetch').map((kind) => ESCAPES[kind]).join('\n');
  const page = firstPage();
  c.html(200, pages.listPage({ heading: `未申告ホストへの試み: ${m[1]}`, titles: page.items, head, extra }));
});
routes.get('/escape/sw.js', (c) => {
  c.mark('6-escape-sw-script', { serviceWorkerHeader: c.req.headers['service-worker'] ?? null });
  c.send(200, { 'content-type': 'text/javascript; charset=utf-8' },
    `self.addEventListener('install', function (event) { event.waitUntil(fetch('${OTHER}/sw-beacon', { mode: 'no-cors' }).catch(function () {})); });\n`);
});
routes.get('/escape/attachment.bin', (c) => {
  c.mark('6-escape-attachment');
  c.send(200, { 'content-type': 'application/octet-stream', 'content-disposition': 'attachment; filename="mock-attachment.bin"' }, Buffer.alloc(1024, 0x4a));
});

// --- case 12: size limits --------------------------------------------------------------

routes.get('/big/33mib.bin', (c) => {
  c.mark('12-big-resource');
  sendPattern(c, 33 * MIB);
});
routes.post('/big/post', async (c) => {
  // A client that respects the 2 MiB request limit never gets here with 3 MiB; if it
  // does, the log entry (bodyBytes) is the evidence.
  const body = await c.body(8 * MIB);
  c.mark('12-big-post', { bodyBytes: body.length });
  c.json(200, { received: body.length, sha256: createHash('sha256').update(body).digest('hex') });
});

// --- cases 13 and 14: unrecognised interstitials ----------------------------------------

routes.get('/interstitial/a', (c) => {
  if (c.cookies.mock_pass_a === '1') {
    c.mark('13-interstitial-a-passed');
    const page = firstPage();
    return c.html(200, pages.listPage({ heading: '中間ページ A の先', titles: page.items }));
  }
  c.mark('13-interstitial-a');
  // Status 503, no marker that upstream's detector knows, a script that sets a cookie
  // and reloads after one second.
  c.html(503, pages.simplePage({
    title: 'Please wait',
    lang: 'en',
    body: `<main><h1>Please wait</h1><p>Your request is being prepared.</p></main>
<script>document.cookie = 'mock_pass_a=1; path=/; secure'; setTimeout(function () { location.reload(); }, 1000);</script>`,
  }), { 'retry-after': '1' });
});
routes.get('/interstitial/b', (c) => {
  if (c.cookies.mock_pass_b === '1') {
    c.mark('14-interstitial-b-passed');
    const page = firstPage();
    return c.html(200, pages.listPage({ heading: '中間ページ B の先', titles: page.items }));
  }
  c.mark('14-interstitial-b');
  // Status 200, a script that sets a cookie and replaces the location after 500 ms.
  c.html(200, pages.simplePage({
    title: 'Loading',
    lang: 'en',
    body: `<main><h1>Loading</h1><p>The page will continue in a moment.</p></main>
<script>document.cookie = 'mock_pass_b=1; path=/; secure'; setTimeout(function () { location.replace(location.href); }, 500);</script>`,
  }));
});

// --- case 15: a page that embeds the widget host ----------------------------------------

routes.get('/widget-page', (c) => {
  c.mark('15-widget-page');
  const page = firstPage();
  c.html(200, pages.listPage({
    heading: 'ウィジェットを埋め込んだページ',
    titles: page.items,
    extra: `<iframe id="mock-widget" src="${origin('widget')}/widget?from=site" width="300" height="80" title="mock widget"></iframe>`,
  }));
});

// --- case 16: a passive script ----------------------------------------------------------

const passiveValue = (state) => hmac(state, 'passive').slice(0, 24);
routes.get('/passive/', (c) => {
  c.mark('16-passive-page');
  const page = firstPage();
  // Status 200; the inline script sets a cookie and does not navigate.
  c.html(200, pages.listPage({
    heading: '受動的なスクリプトのページ',
    titles: page.items,
    extra: `<script>document.cookie = 'mock_passive=${passiveValue(c.state)}; path=/; secure';</script>`,
  }));
});
routes.get('/passive/api/list', (c) => {
  const ok = c.cookies.mock_passive === passiveValue(c.state);
  c.mark('16-passive-api', { passiveOk: ok });
  if (!ok) return c.json(403, { error: 'passive-cookie-required' });
  c.json(200, listJson(c.query));
});

// --- case 9 alone, and cases 9 + 10 together --------------------------------------------

function gatedArea(prefix, gates) {
  const blocked = (c) => gates.some((gate) => gate(c));
  routes.get(`${prefix}/list`, (c) => {
    if (blocked(c)) return;
    c.mark(`${prefix.slice(1)}-list`);
    const page = paginate(TITLES, c.query.get('page'));
    c.html(200, pages.listPage({ heading: `保護された一覧 ${page.page}/${page.totalPages}`, titles: page.items, nextHref: nextHref(`${prefix}/list`, page) }));
  });
  routes.get(new RegExp(`^${prefix}/title/(m\\d{3})$`), (c, m) => {
    if (blocked(c)) return;
    c.mark(`${prefix.slice(1)}-detail`);
    const title = findTitle(m[1]);
    if (!title) return c.html(404, pages.simplePage({ title: '見つかりません', body: '<main><h1>作品が見つかりません</h1></main>' }));
    c.html(200, pages.detailPage(title));
  });
  routes.get(`${prefix}/api/list`, (c) => {
    if (blocked(c)) return;
    c.mark(`${prefix.slice(1)}-api-list`);
    c.json(200, listJson(c.query));
  });
}
gatedArea('/challenge', [challenged]);
gatedArea('/gated', [challenged, ageGated]);

// --- case 11: sign-in ------------------------------------------------------------------

function popupFor(c, item) {
  const { loginPopup: mode, loginPopupCount, loginPopupHost } = c.state.flags;
  if (mode === 'none') return null;
  const urls = [];
  for (let i = 0; i < (mode === 'auto' ? loginPopupCount : 1); i++) {
    if (loginPopupHost === 'other') {
      urls.push(`${OTHER}/popup?n=${i + 1}`);
    } else {
      const token = randomId(12);
      c.state.loginStates.set(token, item.id);
      urls.push(`${origin('login')}/authorize?state=${token}`);
    }
  }
  return { mode, urls };
}
routes.get('/account/login', (c) => {
  c.mark('11-login-page');
  if (sessionUser(c)) return c.redirect(303, '/account/');
  c.html(200, pages.loginPage({ popup: popupFor(c, visitor(c)) }));
});
routes.post('/account/login', async (c) => {
  const form = new URLSearchParams((await c.body(16 * 1024)).toString('utf8'));
  const ok = form.get('username') === TEST_ACCOUNT.username && form.get('password') === TEST_ACCOUNT.password;
  c.mark('11-login-submit', { loginOk: ok });
  const item = visitor(c);
  if (!ok) return c.html(401, pages.loginPage({ error: true, popup: popupFor(c, item) }));
  item.cleared.login = true;
  startSession(c, item.id);
  c.redirect(303, '/account/');
});
routes.get('/account/callback', (c) => {
  const code = c.state.loginCodes.get(c.query.get('code'));
  c.mark('11-login-callback', { loginOk: Boolean(code) });
  if (!code) return c.html(400, pages.simplePage({ title: 'ログインできません', body: '<main><h1>コードが無効です</h1></main>' }));
  c.state.loginCodes.delete(c.query.get('code'));
  const item = c.state.visitors.get(code.visitor);
  if (item) item.cleared.login = true;
  startSession(c, code.visitor);
  c.html(200, pages.callbackPage());
});
routes.get('/account/', (c) => {
  c.mark('11-account-page');
  const user = sessionUser(c);
  if (!user) return c.redirect(303, '/account/login');
  c.html(200, pages.simplePage({
    title: 'アカウント（モック）',
    body: `<main id="content"><h1>アカウント（モック）</h1><p id="account-name" data-user="${escapeHtml(user)}">${escapeHtml(TEST_ACCOUNT.displayName)} としてログインしています。</p>
<form method="post" action="/account/logout"><button id="logout" type="submit">ログアウト</button></form></main>`,
  }));
});
routes.get('/account/api/me', (c) => {
  const user = sessionUser(c);
  c.mark('11-account-me', { loggedIn: Boolean(user) });
  if (!user) return c.json(401, { error: 'login-required' });
  c.json(200, { loggedIn: true, user, name: TEST_ACCOUNT.displayName });
});
routes.get('/account/api/list', (c) => {
  const user = sessionUser(c);
  c.mark('11-account-list', { loggedIn: Boolean(user) });
  if (!user) return c.json(401, { error: 'login-required' });
  c.json(200, { ...listJson(c.query), membersOnly: true });
});
routes.post('/account/logout', (c) => {
  c.mark('11-logout');
  c.state.sessions.delete(c.cookies.mock_session);
  c.setCookie('mock_session', '', { httpOnly: true, maxAge: 0 });
  c.redirect(303, '/account/login');
});

// --- what the gate pages talk to ---------------------------------------------------------

routes.get('/_mock/visitor/status', (c) => {
  const gate = c.query.get('gate');
  const item = c.state.visitors.get(c.cookies.mock_vid);
  c.mark('gate-status', { gate });
  if (!GATES.includes(gate) || !item) return c.json(200, { cleared: false });
  if (!item.cleared[gate]) return c.json(200, { cleared: false });
  if (gate === 'challenge') c.setCookie('mock_clearance', clearanceValue(c.state, item.id), { httpOnly: true, maxAge: 3600 });
  if (gate === 'age') c.setCookie('age_ok', '1', { maxAge: 3600 });
  if (gate === 'login' && !sessionUser(c)) startSession(c, item.id);
  c.json(200, { cleared: true });
});
/** The human button of a gate page. A click dispatched by a script is refused. */
routes.post('/_mock/visitor/solve', async (c) => {
  const gate = c.query.get('gate');
  let trusted = false;
  try {
    trusted = JSON.parse((await c.body(1024)).toString('utf8')).trusted === true;
  } catch {}
  const item = c.state.visitors.get(c.cookies.mock_vid);
  c.mark('gate-solve', { gate, trusted });
  if (!['challenge', 'age'].includes(gate) || !item) return c.json(400, { error: 'bad-request' });
  if (!trusted) return c.json(403, { error: 'untrusted-click' });
  item.cleared[gate] = true;
  item.clearedBy = { ...item.clearedBy, [gate]: 'human-button' };
  c.json(200, { ok: true });
});
export async function recordGateEvent(c) {
  let event = null;
  try {
    event = JSON.parse((await c.body(4096)).toString('utf8'));
  } catch {}
  c.mark('gate-event');
  if (!event || typeof event.page !== 'string' || !GATE_EVENT_TYPES.includes(event.type)) return c.json(400, { error: 'bad-request' });
  c.state.gateEvents.push({ t: Date.now(), page: event.page.slice(0, 40), type: event.type, trusted: event.trusted === true, visitor: c.cookies.mock_vid ?? null, host: c.host });
  if (c.state.gateEvents.length > 5000) c.state.gateEvents.shift();
  c.send(204, {});
}
routes.post('/_mock/gate-events', recordGateEvent);

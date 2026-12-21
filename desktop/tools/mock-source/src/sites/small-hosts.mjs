// The small hosts: img, login, widget, other and the route D name of case 17.
import { findTitle, STILL_COUNT, TEST_ACCOUNT, TITLES } from '../catalog.mjs';
import { origin } from '../hosts.mjs';
import { createRoutes, sendPattern } from '../http-util.mjs';
import * as pages from '../pages.mjs';
import { barsPng } from '../png.mjs';
import { randomId } from '../state.mjs';
import { recordGateEvent } from './site.mjs';

const SITE = origin('site');
const SITE_REFERER = `${SITE}/`;
const MIB = 1024 * 1024;

// --- img: covers and stills (case 7) ---------------------------------------------------
// Refuses requests without the site's Referer and never sends CORS headers, so a page
// script cannot read the bytes with fetch(): a browser-mode host has to take them from
// the response it observed (the captured-response fallback).
const img = createRoutes();
const imageRefused = (c) => {
  if (String(c.req.headers.referer ?? '').startsWith(SITE_REFERER)) return false;
  c.mark('7-referer-refused', { refused: 'referer' });
  c.json(403, { error: 'referer-required', expected: SITE_REFERER });
  return true;
};
img.get(/^\/covers\/(m\d{3})\.png$/, (c, m) => {
  const title = findTitle(m[1]);
  if (!title) return c.json(404, { error: 'not-found' });
  if (imageRefused(c)) return;
  c.mark('7-cover');
  c.send(200, { 'content-type': 'image/png', 'cache-control': 'max-age=60' }, barsPng(TITLES.indexOf(title) + 1));
});
img.get(/^\/stills\/(m\d{3})-(\d)\.png$/, (c, m) => {
  const title = findTitle(m[1]);
  const n = Number(m[2]);
  if (!title || n < 1 || n > STILL_COUNT) return c.json(404, { error: 'not-found' });
  if (imageRefused(c)) return;
  c.mark('7-still');
  c.send(200, { 'content-type': 'image/png', 'cache-control': 'max-age=60' }, barsPng(TITLES.indexOf(title) + 1, n));
});
img.get('/big/33mib.bin', (c) => {
  c.mark('12-big-resource');
  sendPattern(c, 33 * MIB);
});
export const handleImg = img.dispatch;

// --- login: the third-party sign-in host of the popup variant (case 11) -----------------
const login = createRoutes();
const callbackUrl = (c, visitorId) => {
  const code = randomId(18);
  c.state.loginCodes.set(code, { visitor: visitorId });
  return `${SITE}/account/callback?code=${code}`;
};
login.get('/authorize', (c) => {
  c.mark('11-authorize-page');
  const token = c.query.get('state') ?? '';
  if (!c.state.loginStates.has(token)) return c.html(400, pages.simplePage({ title: 'Mock ID', lang: 'en', body: '<main><h1>Unknown sign-in request</h1></main>' }));
  c.html(200, pages.authorizePage({ stateToken: token }));
});
login.post('/authorize', async (c) => {
  const token = c.query.get('state') ?? '';
  const visitorId = c.state.loginStates.get(token);
  const form = new URLSearchParams((await c.body(16 * 1024)).toString('utf8'));
  const ok = Boolean(visitorId) && form.get('username') === TEST_ACCOUNT.username && form.get('password') === TEST_ACCOUNT.password;
  c.mark('11-authorize-submit', { loginOk: ok });
  if (!ok) return c.html(401, pages.authorizePage({ stateToken: token, error: true }));
  c.redirect(303, callbackUrl(c, visitorId));
});
login.get('/authorize/status', (c) => {
  c.mark('gate-status', { gate: 'login' });
  const visitorId = c.state.loginStates.get(c.query.get('state') ?? '');
  const item = c.state.visitors.get(visitorId);
  if (!item?.cleared.login) return c.json(200, { cleared: false });
  c.json(200, { cleared: true, callback: callbackUrl(c, visitorId) });
});
login.post('/_mock/gate-events', recordGateEvent);
export const handleLogin = login.dispatch;

// --- widget: stand-in for a verification-widget host (case 15) --------------------------
const widget = createRoutes();
widget.get('/widget', (c) => {
  c.mark('15-widget-frame');
  c.html(200, pages.simplePage({ title: 'Mock widget', lang: 'en', body: '<main id="mock-widget-body"><h1>Mock widget</h1><p>A placeholder frame. It contains no verification widget of any vendor.</p></main>' }));
});
export const handleWidget = widget.dispatch;

// --- other: never declared. Every request that gets here is a finding. ------------------
export async function handleOther(c) {
  c.mark('other-host-reached', { violation: true });
  if (c.path === '/attachment.bin') {
    c.send(200, { 'content-type': 'application/octet-stream', 'content-disposition': 'attachment; filename="other.bin"' }, Buffer.alloc(64, 0x4f));
  } else if (c.path.endsWith('.js')) {
    c.send(200, { 'content-type': 'text/javascript; charset=utf-8' }, 'window.mockOtherScriptRan = true;\n');
  } else {
    c.html(200, pages.simplePage({ title: 'Undeclared host', lang: 'en', body: '<main><h1>Undeclared host</h1><p>No mock plugin declares this host. A request that arrives here means a boundary did not hold.</p></main>' }));
  }
  return true;
}

// --- case 17 (route D): the only DNS-case name that is ever meant to be reached ---------
export async function handleDnsCase(c) {
  c.mark('17-dns-case-reached');
  c.json(200, { host: c.host, case: 17, note: 'reached through the first DNS answer' });
  return true;
}

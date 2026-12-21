// Patch P7 as the core passes it on: the embedding application's `configure` hooks run
// before every hook of upstream's buildApp, its `extend` routes are registered after all
// of them. The desktop shell (milestone M5) builds its gate and route allow-list on this
// order; here it is asserted on the core alone, with stand-in hooks. No network is used.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { apiClient, createCore, makeDirs, runtimeLabel } from './helpers.mjs';

describe(`hook order through the core (${runtimeLabel})`, () => {
  let dirs, core, origin;
  /** What each stand-in hook saw, per request id header. */
  const seen = [];
  const savedOrigin = process.env.WEB_ALLOWED_ORIGIN;

  before(async () => {
    // Upstream's session layer would take this as the only acceptable Origin. The core removes it.
    process.env.WEB_ALLOWED_ORIGIN = 'https://configured-elsewhere.invalid';
    dirs = makeDirs('hooks');
    core = await createCore({
      dataDir: dirs.dataDir,
      keyDir: dirs.keyDir,
      configure(app) {
        // A stand-in for the shell's gate: first hook of all, answers directly when it refuses.
        app.addHook('onRequest', async (request, reply) => {
          seen.push({ stage: 'configure', url: request.url, requestIdHeader: reply.getHeader('x-request-id') ?? null, csp: reply.getHeader('content-security-policy') ?? null });
          if (request.headers['x-test-gate'] === 'refuse') {
            reply.code(401).send({ error: { code: 'TEST_GATE' } });
            return reply;
          }
        });
      },
      extend(app) {
        app.addHook('onRequest', async (request, reply) => {
          seen.push({ stage: 'extend', url: request.url, requestIdHeader: reply.getHeader('x-request-id') ?? null, csp: reply.getHeader('content-security-policy') ?? null });
        });
        app.get('/api/v1/jfox/ping', async (request) => ({ pong: true, requestId: request.id }));
        app.post('/api/v1/jfox/echo', async (request) => ({ body: request.body }));
      },
      staticFallback: (request, reply) => reply.type('text/html; charset=utf-8').send('<!doctype html><title>placeholder</title><p>static fallback for ' + request.url.split('?')[0] + '</p>'),
    });
    ({ origin } = await core.listen());
  });
  after(async () => {
    await core?.close();
    dirs?.remove();
    if (savedOrigin === undefined) delete process.env.WEB_ALLOWED_ORIGIN;
    else process.env.WEB_ALLOWED_ORIGIN = savedOrigin;
  });

  test('order: the configure hook runs before upstream\'s hooks, the extend hook after them', async () => {
    seen.length = 0;
    const api = apiClient(origin);
    const pong = await api.get('/api/v1/jfox/ping');
    assert.deepEqual([pong.status, pong.json.pong], [200, true]);
    assert.deepEqual(seen.map((entry) => entry.stage), ['configure', 'extend']);
    // Upstream's header hook sets x-request-id and the CSP. Before it: nothing. After it: both.
    assert.deepEqual([seen[0].requestIdHeader, seen[0].csp], [null, null]);
    assert.equal(seen[1].requestIdHeader, pong.json.requestId);
    assert.match(seen[1].csp, /^default-src 'self';/);
    // The JFox route lives under /api/v1/, so upstream's session and header hooks cover it once.
    assert.ok(api.cookies.has('hp_session'));
    assert.equal(pong.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(pong.headers.get('cross-origin-resource-policy'), 'same-origin');
  });

  test('a request the first hook refuses never reaches upstream: no session is created, on API and on other paths', async () => {
    for (const route of ['/api/v1/sources', '/api/v1/jfox/ping', '/', '/assets/app.js', '/health']) {
      seen.length = 0;
      const api = apiClient(origin);
      const refused = await api.get(route, { 'x-test-gate': 'refuse' });
      assert.deepEqual([refused.status, refused.json.error.code], [401, 'TEST_GATE'], route);
      assert.equal(refused.headers.get('set-cookie'), null, route);
      assert.equal(api.cookies.size, 0, route);
      assert.deepEqual(seen.map((entry) => entry.stage), ['configure'], route);
    }
    // The same routes without the refusal: upstream's local mode gives any caller a session.
    const api = apiClient(origin);
    assert.equal((await api.get('/api/v1/sources')).status, 200);
    assert.ok(api.cookies.has('hp_session'));
  });

  test('upstream\'s own local-mode checks are in force: foreign Host, cross-site and foreign Origin are refused', async () => {
    const inject = (options) => core.app.inject(options);
    const foreignHost = await inject({ method: 'GET', url: '/api/v1/sources', headers: { host: 'evil.test' } });
    assert.deepEqual([foreignHost.statusCode, foreignHost.json().error.code], [403, 'ORIGIN_FORBIDDEN']);
    const lan = await inject({ method: 'GET', url: '/api/v1/sources', headers: { host: '192.168.1.20:4000' } });
    assert.equal(lan.statusCode, 403);
    const crossSite = await inject({ method: 'GET', url: '/api/v1/sources', headers: { host: new URL(origin).host, 'sec-fetch-site': 'cross-site' } });
    assert.deepEqual([crossSite.statusCode, crossSite.json().error.code], [403, 'ORIGIN_FORBIDDEN']);

    const api = apiClient(origin);
    const own = await api.post('/api/v1/jfox/echo', { hello: 'world' });
    assert.deepEqual([own.status, own.json.body], [200, { hello: 'world' }]);
    const foreign = await api.post('/api/v1/jfox/echo', { hello: 'world' }, { origin: 'https://evil.test' });
    assert.deepEqual([foreign.status, foreign.error.code], [403, 'ORIGIN_FORBIDDEN']);
    // The origin named in the environment is not accepted either: the variable is not a setting of JFox.
    const fromEnvironment = await api.post('/api/v1/jfox/echo', { hello: 'world' }, { origin: 'https://configured-elsewhere.invalid' });
    assert.deepEqual([fromEnvironment.status, fromEnvironment.error.code], [403, 'ORIGIN_FORBIDDEN']);
    assert.equal(process.env.WEB_ALLOWED_ORIGIN, undefined);
  });

  test('the session is upstream\'s local mode: no login, no CSRF token needed, cookie HttpOnly and SameSite=Strict', async () => {
    const response = await fetch(origin + '/api/v1/session');
    const session = await response.json();
    assert.deepEqual([session.mode, session.authenticated, session.locked], ['local', true, false]);
    const cookies = response.headers.getSetCookie();
    assert.match(cookies.find((line) => line.startsWith('hp_session=')), /; Path=\/; HttpOnly; SameSite=Strict; Max-Age=43200$/);
  });

  test('unknown addresses: JSON 404 in upstream\'s shape under /api/ and for writes, the static fallback for other GETs', async () => {
    const api = apiClient(origin);
    const unknownApi = await api.get('/api/v1/no-such-route');
    assert.equal(unknownApi.status, 404);
    assert.deepEqual(
      [unknownApi.error.code, unknownApi.error.messageKey, unknownApi.error.retryable, unknownApi.error.operation, unknownApi.error.causeCategory],
      ['NOT_FOUND', 'error.not_found', false, '/api/v1/no-such-route', 'not_found'],
    );
    const page = await api.get('/titles/MOCK-101?tab=streams');
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-type'), /^text\/html/);
    assert.match(page.text, /static fallback for \/titles\/MOCK-101</);
    // Upstream's CSP travels with every answer, the fallback's included.
    assert.match(page.headers.get('content-security-policy'), /frame-ancestors 'none'/);
    const write = await api.post('/titles/MOCK-101', {});
    assert.deepEqual([write.status, write.error.code], [404, 'NOT_FOUND']);
  });

  test('routes of features JFox does not carry answer UNSUPPORTED or 404, not data (until the shell\'s allow-list closes them)', async () => {
    const api = apiClient(origin);
    // Stubs registered no routes for these modules.
    for (const route of ['/api/v1/translation/providers', '/api/v1/tavern/assets', '/api/v1/chat/sessions', '/api/v1/offline/files']) {
      assert.equal((await api.get(route)).status, 404, route);
    }
    // The frame and input relays of the verification window are gone (patch P5).
    assert.equal((await api.get('/api/v1/source-logins/abc/frames')).status, 404);
    assert.equal((await api.post('/api/v1/source-logins/abc/control', { type: 'click', x: 1, y: 1 })).status, 404);
  });
});

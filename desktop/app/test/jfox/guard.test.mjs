// The shell's side of the JFox routes (spec M8 2.1, 2.5): request bodies, the inner-call
// budget, the cost of each route in inner calls, and the double pass through upstream's
// rate limiter.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { createShellHooks, GATE_COOKIE } from '../../dist/shell-hooks.js';
import { installFromMock, jfoxClient, lastSeq, mockRequests, refused } from './client.mjs';
import { startTestBackend } from './harness.mjs';

describe('bodies, budgets and the rate limiter', () => {
  let t, api;
  const inner = () => t.backend.hooks.innerCalls();
  before(async () => {
    t = await startTestBackend();
    api = jfoxClient(t.origin, t.gate);
    await installFromMock(api, t.mock, ['jfoxmock', 'jfoxmock-meta']);
  });
  after(() => t?.stop());

  test('a body over 1 MiB is refused (BAD_REQUEST, status 413 from the body limit); a body that is not JSON with 400; R16 takes none', async () => {
    // In-process, so that the whole body is delivered (over a socket the server may stop
    // reading at the limit, and the client then sees a broken pipe instead of the answer).
    await api.get('/api/v1/jfox/catalog');
    const injected = await t.backend.core.app.inject({
      method: 'POST',
      url: '/api/v1/jfox/titles/summaries',
      headers: { host: new URL(t.origin).host, origin: t.origin, cookie: [...api.cookies].map(([name, value]) => name + '=' + value).join('; '), 'content-type': 'application/json' },
      payload: JSON.stringify({ ids: ['x'.repeat(2 * 1024 * 1024)] }),
    });
    const answer = { status: injected.statusCode, json: JSON.parse(injected.payload), error: JSON.parse(injected.payload).error };
    // Fastify's body limit refuses with 413; upstream's error handler names it BAD_REQUEST.
    refused(answer, 413, 'BAD_REQUEST');
    // Upstream's own limit is 16 MiB, so the 1 MiB is JFox's own.
    assert.ok(answer.json.error.operation.startsWith('/api/v1/jfox/'));
    assert.equal((await api.post('/api/v1/jfox/titles/summaries', { ids: ['x'.repeat(900 * 1024)] })).status, 400, 'under 1 MiB the route itself judges the id');
    refused(await api.request('POST', '/api/v1/jfox/titles/summaries', { body: 'not json', raw: true, headers: { 'content-type': 'application/json' } }), 400, 'BAD_REQUEST');
    refused(await api.post('/api/v1/jfox/lock/lock', []), 400, 'BAD_REQUEST');
    const removed = await api.send('DELETE', '/api/v1/jfox/sources/jfoxmock-meta');
    assert.equal(removed.status, 204);
  });

  test('the budget: the call beyond it is not made and the route answers 500 INTERNAL inner-call-budget', async () => {
    const hooks = createShellHooks({ port: 50000, gateSecret: 'g'.repeat(43), internalSecret: 'i'.repeat(43), debug: false });
    const app = { inject: async () => ({ statusCode: 200, payload: '{}' }) };
    const call = hooks.inner(app, { headers: { cookie: GATE_COOKIE + '=x; hp_session=s' } }, { getHeader: () => undefined }, { budget: 2 });
    await call('GET', '/api/v1/sources');
    await call('DELETE', '/api/v1/sources/x', { requestKey: 'k' });
    await assert.rejects(call('GET', '/api/v1/sources'), (error) => error.statusCode === 500 && error.code === 'INTERNAL' && error.details.reason === 'inner-call-budget' && error.publicError === true);
    assert.equal(hooks.innerCalls(), 2);
  });

  test('the routes without plugin work make the inner calls of the budget table and no plugin request', async () => {
    const since = await lastSeq(t.mock);
    const cost = async (send) => {
      const before = inner();
      const answer = await send();
      assert.ok(answer.status < 500, JSON.stringify(answer.json));
      return inner() - before;
    };
    assert.equal(await cost(() => api.get('/api/v1/jfox/catalog')), 0);
    assert.equal(await cost(() => api.get('/api/v1/jfox/catalog/features?kind=live-action')), 0);
    assert.equal(await cost(() => api.get('/api/v1/jfox/catalog/vocabulary?kind=live-action')), 0);
    assert.equal(await cost(() => api.post('/api/v1/jfox/titles/summaries', { ids: ['MOCK-101'] })), 0);
    assert.equal(await cost(() => api.get('/api/v1/jfox/lock')), 0);
    assert.equal(await cost(() => api.post('/api/v1/jfox/sources/jfoxmock/verify', {})), 0);
    assert.equal(await cost(() => api.get('/api/v1/jfox/sources')), 1);
    assert.equal(await cost(() => api.post('/api/v1/jfox/sources/jfoxmock/enabled', { enabled: true })), 2);
    assert.deepEqual(await mockRequests(t.mock, since), []);
    // R14 probes once: one feed page of one item.
    const probe = await lastSeq(t.mock);
    assert.equal(await cost(() => api.post('/api/v1/jfox/sources/jfoxmock/check', {})), 2);
    assert.equal((await mockRequests(t.mock, probe, 'site.jfox-mock.test')).length, 1);
    // R4 with upstream's discovery cache warm: one inner call, no plugin request.
    await api.get('/api/v1/jfox/home?kind=live-action');
    const warm = await lastSeq(t.mock);
    assert.equal(await cost(() => api.get('/api/v1/jfox/home?kind=live-action')), 1);
    assert.deepEqual(await mockRequests(t.mock, warm), []);
  });

  test('the double pass: 2,400 GET /api/v1/jfox/sources from one caller in a minute all answer 200, the 2,401st 429; no inner call was refused', async () => {
    const app = t.backend.core.app;
    const host = new URL(t.origin).host;
    // The session comes from another address, so that the caller's bucket holds only the 2,400.
    const address = '127.0.0.' + (80 + Math.floor(Math.random() * 100));
    const session = await app.inject({ method: 'GET', url: '/api/v1/session', remoteAddress: '127.0.0.79', headers: { host, cookie: t.gate } });
    const pair = [session.headers['set-cookie']].flat().find((line) => String(line).startsWith('hp_session='));
    const cookie = t.gate + '; ' + String(pair).split(';')[0];
    const before = inner();
    const started = Date.now();
    const statuses = new Map();
    let next = 0;
    const lane = async () => {
      while (next < 2400) {
        next++;
        const response = await app.inject({ method: 'GET', url: '/api/v1/jfox/sources', remoteAddress: address, headers: { host, cookie, accept: 'application/json' } });
        statuses.set(response.statusCode, (statuses.get(response.statusCode) ?? 0) + 1);
      }
    };
    await Promise.all(Array.from({ length: 12 }, lane));
    const elapsed = Date.now() - started;
    assert.ok(elapsed < 55_000, 'within one rate-limit minute (took ' + elapsed + ' ms)');
    assert.deepEqual([...statuses], [[200, 2400]]);
    assert.equal(inner() - before, 2400, 'one inner call each, every one answered');
    const refusedAnswer = await app.inject({ method: 'GET', url: '/api/v1/jfox/sources', remoteAddress: address, headers: { host, cookie, accept: 'application/json' } });
    assert.equal(refusedAnswer.statusCode, 429);
    assert.equal(JSON.parse(refusedAnswer.payload).error.code, 'RATE_LIMITED');
    assert.equal(inner() - before, 2400, 'the refused request made no inner call');
    console.log('# 2,400 R12 requests with 2,400 inner calls in ' + elapsed + ' ms; request 2,401 answered 429');
  });
});

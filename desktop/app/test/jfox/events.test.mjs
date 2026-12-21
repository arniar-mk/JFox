// R24, the change events (spec M8 2.3): one stream, `retry`, a change per topic, the
// keep-alive comment, the JFox policy on a hijacked reply, allowed while locked, and
// ended when the backend stops.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { JFOX_CSP } from '../../dist/shell-hooks.js';
import { installFromMock, jfoxClient } from './client.mjs';
import { startTestBackend } from './harness.mjs';

/** Reads a server-sent event stream: what arrived so far, and waiting for more. */
function reader(response) {
  const decoder = new TextDecoder();
  const stream = response.body.getReader();
  let text = '';
  let done = false;
  const pump = (async () => {
    for (;;) {
      const next = await stream.read();
      if (next.done) break;
      text += decoder.decode(next.value, { stream: true });
    }
    done = true;
  })();
  return {
    text: () => text,
    done: () => done,
    ended: pump,
    async until(check, timeoutMs = 5000) {
      const started = Date.now();
      while (!check(text)) {
        if (Date.now() - started > timeoutMs) throw new Error('timed out; got ' + JSON.stringify(text));
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
    },
  };
}

describe('R24: change events', () => {
  let t, api;
  before(async () => {
    t = await startTestBackend({ jfox: { keepAliveMs: 100 } });
    api = jfoxClient(t.origin, t.gate);
  });
  after(() => t?.stop());

  let events;
  test('the stream: text/event-stream, no-store, the JFox policy, `retry: 2000` first', async () => {
    const response = await api.send('GET', '/api/v1/jfox/events');
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'text/event-stream; charset=utf-8');
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(response.headers.get('content-security-policy'), JFOX_CSP);
    events = reader(response);
    await events.until((text) => text.length > 0);
    assert.ok(events.text().startsWith('retry: 2000\n\n'));
    assert.equal(t.backend.jfox.events.open, 1);
  });

  test('a keep-alive comment comes on its interval', async () => {
    await events.until((text) => text.includes(': keep-alive\n\n'));
  });

  test('sources and app-lock arrive as change events', async () => {
    await installFromMock(api, t.mock, ['jfoxmock']);
    await events.until((text) => text.includes('event: change\ndata: {"topic":"sources"}\n\n'));
    await api.post('/api/v1/jfox/lock/passcode', { passcode: '1234' });
    await events.until((text) => text.includes('event: change\ndata: {"topic":"app-lock"}\n\n'));
  });

  test('allowed while the app is locked', async () => {
    await api.post('/api/v1/jfox/lock/lock', {});
    const second = await api.send('GET', '/api/v1/jfox/events');
    assert.equal(second.status, 200);
    const more = reader(second);
    await more.until((text) => text.startsWith('retry: 2000'));
    await api.post('/api/v1/jfox/lock/unlock', { passcode: '1234' });
    await more.until((text) => text.includes('"topic":"app-lock"'));
    assert.equal(t.backend.jfox.events.open, 2);
  });

  test('HEAD is no event stream: it answers 404 at once and opens nothing (a hijacked HEAD would never be answered)', async () => {
    const response = await fetch(t.origin + '/api/v1/jfox/events', { method: 'HEAD', headers: { cookie: t.gate }, signal: AbortSignal.timeout(3000) });
    assert.equal(response.status, 404);
    assert.equal(t.backend.jfox.events.open, 2);
    assert.equal(t.backend.hooks.table.classify('HEAD', '/api/v1/jfox/events'), 'closed');
  });

  test('every open stream is ended when the backend stops, and the stop does not wait for them', async () => {
    const started = Date.now();
    await t.backend.stop();
    assert.ok(Date.now() - started < 5000);
    await events.ended;
    assert.equal(events.done(), true);
    assert.equal(t.backend.jfox.events.open, 0);
  });
});

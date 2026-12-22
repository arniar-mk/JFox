// R24, the change events (spec M8 2.3): one stream, `retry`, a change per topic, one
// `names` for many names, the keep-alive comment, the JFox policy on a hijacked reply,
// allowed while locked, and ended when the backend stops.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { NAMES_QUIET_MS } from '../../dist/jfox/service.js';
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

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

describe('R24: change events', () => {
  let t, api;
  /** A source shows somebody's page under a name. */
  const learn = (page, label) => t.backend.jfox.entities.recordTaxonomyBatch([{ kind: 'person', label, source: 'jfoxmock', category: '/actresses/' + page }]);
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

  test('names that turn out to belong together arrive as one change event for all of them', async () => {
    const told = () => events.text().split('data: {"topic":"names"}').length - 1;
    for (let page = 1; page <= 5; page++) learn(page, '演员' + page);
    await wait(NAMES_QUIET_MS * 2);
    assert.equal(told(), 0, 'a name on its own says nothing new about any other');
    for (let page = 1; page <= 5; page++) {
      learn(page, 'Performer ' + 'ABCDE'[page - 1]);
      await wait(NAMES_QUIET_MS / 10);
    }
    await events.until(() => told() > 0);
    await wait(NAMES_QUIET_MS * 2);
    assert.equal(told(), 1);
    learn(1, 'Performer F');
    await events.until(() => told() === 2);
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
    const late = [];
    learn(2, 'Performer G');
    t.backend.jfox.events.listen((topic) => late.push(topic));
    const started = Date.now();
    await t.backend.stop();
    assert.ok(Date.now() - started < 5000);
    await events.ended;
    assert.equal(events.done(), true);
    assert.equal(t.backend.jfox.events.open, 0);
    await wait(NAMES_QUIET_MS * 2);
    assert.ok(!late.includes('names'), 'nothing is told about names once it has stopped');
  });
});

// R25-R27 (network proxy & restart) and jfox:// deep-link parsing.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { extractDeepLinkFromArgv, parseDeepLink } from '../../dist/deep-link.js';
import { jfoxClient, refused } from './client.mjs';
import { startTestBackend } from './harness.mjs';

describe('network proxy routes R25-R27 and deep links', () => {
  let t;
  let api;
  before(async () => {
    t = await startTestBackend();
    api = jfoxClient(t.origin, t.gate);
  });
  after(() => t?.stop());

  test('R25-R27: reads default config, validates and saves proxy URL, clears back to direct, restart is false in tests', async () => {
    const initial = await api.get('/api/v1/jfox/network');
    assert.equal(initial.status, 200);
    assert.deepEqual(initial.json, {
      proxyUrl: null,
      activeProxyUrl: null,
      restartRequired: false,
      canRestart: false,
    });

    for (const bad of ['socks5://127.0.0.1:1080', 'ftp://proxy.example', 'not-a-url', 'http://127.0.0.1:7890 bad', 123]) {
      refused(await api.post('/api/v1/jfox/network', { proxyUrl: bad }), 400, 'BAD_REQUEST');
    }

    const saved = await api.post('/api/v1/jfox/network', { proxyUrl: 'http://127.0.0.1:7890' });
    assert.equal(saved.status, 200);
    assert.deepEqual(saved.json, {
      proxyUrl: 'http://127.0.0.1:7890',
      activeProxyUrl: null,
      restartRequired: true,
      canRestart: false,
    });

    const cleared = await api.post('/api/v1/jfox/network', { proxyUrl: null });
    assert.equal(cleared.status, 200);
    assert.deepEqual(cleared.json, {
      proxyUrl: null,
      activeProxyUrl: null,
      restartRequired: false,
      canRestart: false,
    });

    const restart = await api.post('/api/v1/jfox/app/restart', {});
    assert.equal(restart.status, 200);
    assert.deepEqual(restart.json, { restarting: false });
  });

  test('parseDeepLink accepts valid https add-repo links and rejects unsafe ones', () => {
    assert.deepEqual(parseDeepLink('jfox://add-repo?url=' + encodeURIComponent('https://plugins.example/index.json')), {
      kind: 'add-repo',
      url: 'https://plugins.example/index.json',
    });
    assert.equal(parseDeepLink('jfox://add-repo?url=http%3A%2F%2Fplugins.example%2Findex.json'), null);
    assert.equal(parseDeepLink('jfox://add-repo?url=https%3A%2F%2Fplugins.example%3A8443%2Findex.json'), null);
    assert.equal(parseDeepLink('jfox://add-repo?url=https%3A%2F%2Fuser%3Apass%40plugins.example%2Findex.json'), null);
    assert.equal(parseDeepLink('jfox://add-repo?url=https%3A%2F%2Fplugins.example%2Findex.json%23frag'), null);
    assert.equal(parseDeepLink('jfox://unknown?url=https%3A%2F%2Fplugins.example%2Findex.json'), null);
    assert.equal(parseDeepLink('https://plugins.example/index.json'), null);
  });

  test('extractDeepLinkFromArgv finds the first jfox:// argument', () => {
    assert.equal(extractDeepLinkFromArgv(['/Applications/JFox.app', '--flag']), null);
    assert.equal(
      extractDeepLinkFromArgv(['/Applications/JFox.app', 'JFOX://add-repo?url=https%3A%2F%2Fplugins.example%2Findex.json']),
      'JFOX://add-repo?url=https%3A%2F%2Fplugins.example%2Findex.json',
    );
  });
});

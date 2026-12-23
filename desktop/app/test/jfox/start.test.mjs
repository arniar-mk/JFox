// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// Starts that find something in the way: a source's file that is gone, the kept port taken,
// a damaged file of JFox's own, a small screen. The shell itself needs Electron; what it
// does then is in modules without it, called here as the shell calls them.
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { after, before, beforeEach, describe, test } from 'node:test';
import { startMockSource } from '../../../tools/mock-source/src/index.mjs';
import { choosePort, loadSettings, moveToFreePort, saveSettings } from '../../dist/settings.js';
import { StartupError, startupError } from '../../dist/startup-error.js';
import { restoreWindowState } from '../../dist/window-state.js';
import { installFromMock, jfoxClient } from './client.mjs';
import { removeFolder } from './files.mjs';
import { startTestBackend } from './harness.mjs';

const LIBRARY = {
  version: 1,
  favourites: [{ titleId: 'JFX-204', kind: 'live-action', addedAt: 1 }],
  follows: [{ kind: 'actress', name: '山田花子' }],
  progress: { 'JFX-204': { position: 600, duration: 7200, updatedAt: 2 } },
  history: ['JFX-204'],
  preferences: { locale: 'zh-CN' },
};

describe('a start that finds something in the way', () => {
  let mock, folder, installed, userData, running, api;
  const start = async (options = {}) => {
    running = await startTestBackend({ mock, userData, jfox: { phone: { addresses: () => ['127.0.0.1'], ports: [0], lookEveryMs: 3_600_000, peer: () => '192.168.7.1' } }, ...options });
    api = jfoxClient(running.origin, running.gate);
  };
  const stop = async () => {
    await running?.stop();
    running = undefined;
  };

  // One user's data with a source; every test works on a copy.
  before(async () => {
    mock = await startMockSource();
    folder = realpathSync(mkdtempSync(join(tmpdir(), 'jfox-start-')));
    installed = userData = join(folder, 'installed');
    await start();
    await installFromMock(api, mock, ['jfoxmock']);
    await stop();
  });
  beforeEach(async () => {
    await stop();
    userData = mkdtempSync(join(folder, 'copy-'));
    cpSync(installed, userData, { recursive: true });
  });
  after(async () => {
    await stop();
    await mock?.close();
    await removeFolder(folder);
  });

  test('a source whose file is gone is shown as broken, and looking for updates brings it back', async () => {
    const plugins = join(userData, 'data', 'plugins');
    for (const name of readdirSync(plugins)) rmSync(join(plugins, name));
    await start();
    const shown = async () => (await api.get('/api/v1/jfox/sources')).json.sources.map(({ id, version, enabled, health, problem }) => [id, version, enabled, health, problem]);
    assert.deepEqual(await shown(), [['jfoxmock', '0.0.1', true, 'error', 'outdated']]);
    assert.equal((await api.get('/api/v1/jfox/home?kind=live-action')).status, 200);

    const { inspected } = await installFromMock(api, mock, ['jfoxmock']);
    assert.equal(inspected.repository.plugins.find(({ id }) => id === 'jfoxmock').state, 'update');
    assert.deepEqual(await shown(), [['jfoxmock', '0.0.1', true, 'ok', null]]);
    assert.ok((await api.get('/api/v1/jfox/home?kind=live-action')).json.latest.length > 0);
  });

  describe('the kept port is taken', () => {
    const config = () => join(userData, 'config.json');
    const network = { proxyUrl: 'http://127.0.0.1:9' };
    let port, other;
    const startAsTheShell = async () => start({ port: (await loadSettings(config())).settings.port, newPort: async () => (await moveToFreePort(config())).port });
    beforeEach(async () => {
      port = await choosePort();
      await saveSettings(config(), { port, network });
    });
    const take = () =>
      new Promise((resolve) => {
        other = createServer().listen(port, '127.0.0.1', resolve);
      });
    const giveBack = () => new Promise((resolve) => other.close(resolve));

    test('JFox moves to another one and keeps it; library, sources, settings and the phone are as before', async () => {
      await startAsTheShell();
      assert.equal(running.backend.port, port);
      assert.equal((await api.post('/api/v1/jfox/user-state', { base: 0, state: LIBRARY })).json.saved, true);
      const { address } = (await api.post('/api/v1/jfox/phone-access/enabled', { enabled: true })).json;
      const phone = jfoxClient(new URL(address).origin, 'none=0');
      await phone.post('/__jfox/pair/ask', { code: new URL(address).pathname.slice(1) });
      const [device] = (await api.get('/api/v1/jfox/phone-access')).json.devices;
      await api.post('/api/v1/jfox/phone-access/devices/' + device.id + '/approve');
      const kept = (await phone.get('/api/v1/jfox/user-state')).json;
      assert.deepEqual(kept.state, LIBRARY);
      await stop();

      await take();
      try {
        await startAsTheShell();
      } finally {
        await giveBack();
      }
      const moved = running.backend.port;
      assert.notEqual(moved, port);
      assert.equal(running.origin, 'http://127.0.0.1:' + moved);
      assert.deepEqual((await loadSettings(config())).settings, { port: moved, network });
      assert.deepEqual((await api.get('/api/v1/jfox/user-state')).json, kept);
      assert.deepEqual((await api.get('/api/v1/jfox/sources')).json.sources.map(({ id }) => id), ['jfoxmock']);
      // The phone has an address of its own, and is still allowed there.
      assert.deepEqual((await phone.get('/api/v1/jfox/user-state')).json, kept);
      await stop();

      await startAsTheShell();
      assert.equal(running.backend.port, moved);
    });

    test('before the library is in jfox.sqlite the start stops, and says why', async () => {
      await take();
      try {
        await assert.rejects(startAsTheShell(), (error) => {
          const told = startupError(error, { userData, config: config(), jfoxDatabase: join(userData, 'jfox.sqlite') });
          assert.equal(told.code, 'PORT_IN_USE');
          assert.match(told.message, new RegExp(port + '.*Close the other program or restart the computer'));
          return true;
        });
      } finally {
        await giveBack();
      }
      assert.deepEqual((await loadSettings(config())).settings, { port, network });
    });
  });

  describe('a damaged file of JFox is named with its folder, stays as it is, and JFox starts once what the box names is moved away', () => {
    const half = (file) => truncateSync(file, Math.floor(readFileSync(file).length / 2));
    for (const [name, damage, code, away] of [
      ['jfox.sqlite', half, 'FILE_DAMAGED', ['jfox.sqlite']],
      ['data/web.sqlite', half, 'FILE_DAMAGED', ['data', 'keys']],
      ['data/web.sqlite', (file) => truncateSync(file), 'missing_web_database', ['data', 'keys']],
      ['data/source-registry.json', half, 'FILE_DAMAGED', ['data', 'keys']],
      ['data/source-installations.json', half, 'FILE_DAMAGED', ['data', 'keys']],
      ['data/instance.key', (file) => truncateSync(file), 'INSTANCE_KEY_DAMAGED', ['data', 'keys']],
      ['keys/instance.key', half, 'WEB_DATA_KEY_INVALID', ['data', 'keys']],
      ['config.json', half, 'CONFIG_INVALID', ['config.json']],
    ]) {
      test(name + ', ' + code, async () => {
        const file = join(userData, ...name.split('/'));
        const config = join(userData, 'config.json');
        await saveSettings(config, { port: await choosePort() });
        damage(file);
        const damaged = readFileSync(file);
        const startAsTheShell = async () => start({ port: (await loadSettings(config)).settings.port });
        await assert.rejects(startAsTheShell(), (error) => {
          const told = startupError(error, { userData, config, jfoxDatabase: join(userData, 'jfox.sqlite') });
          assert.ok(told instanceof StartupError, String(error));
          assert.equal(told.code, code);
          for (const words of [basename(file), dirname(file)]) assert.ok(told.message.includes(words), told.message);
          return true;
        });
        assert.deepEqual(readFileSync(file), damaged);

        for (const one of away) renameSync(join(userData, one), join(userData, one + '.away'));
        await startAsTheShell();
        assert.equal((await api.get('/api/v1/jfox/sources')).status, 200);
      });
    }
  });
});

test('the first window is no larger than the screen', () => {
  const limits = { defaultWidth: 1440, defaultHeight: 900, minWidth: 960, minHeight: 600 };
  const first = (width, height, file) => {
    const state = restoreWindowState(file, limits, [{ x: 0, y: 0, width, height }]);
    return [state.width, state.height];
  };
  assert.deepEqual(first(1920, 1040), [1440, 900]);
  assert.deepEqual(first(1536, 816), [1440, 816]);
  assert.deepEqual(first(1366, 728, 'nonsense'), [1366, 728]);
  // Below the smallest size the interface is made for, the window keeps that one.
  assert.deepEqual(first(800, 500), [960, 600]);
});

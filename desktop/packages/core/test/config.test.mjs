// The core's configuration: what it accepts, what it refuses before writing anything,
// and that it takes nothing from the environment. No mock source is needed here; the
// only network address used is a closed loopback port.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, afterEach, describe, test } from 'node:test';
import { apiClient, CoreConfigError, CoreVolumeError, createCore, desktopRoot, makeDirs, PLUGIN_COMPATIBILITY_VERSION, RESERVED_PORT, resolvePaths, runtimeLabel } from './helpers.mjs';

/** Nothing listens on the discard port of the loopback address; a connection is refused at once. */
const CLOSED_LOOPBACK_PROXY = 'http://127.0.0.1:9';

describe(`core configuration (${runtimeLabel})`, () => {
  const cleanup = [];
  let core;
  const dirsFor = (label) => {
    const dirs = makeDirs(label);
    cleanup.push(dirs);
    return dirs;
  };
  afterEach(async () => {
    await core?.close();
    core = undefined;
  });
  after(() => {
    for (const dirs of cleanup) dirs.remove();
  });

  test('the compatibility version is the one recorded in UPSTREAM.lock.json', () => {
    const lock = JSON.parse(fs.readFileSync(path.join(desktopRoot, 'UPSTREAM.lock.json'), 'utf8'));
    assert.equal(PLUGIN_COMPATIBILITY_VERSION, lock.pluginCompatibility.appVersion);
    assert.equal(lock.pluginCompatibility.apiVersion, 2);
    assert.equal(lock.upstream.commit, '5b382d354ecf5914ed7a91d0aef20a9273cc027d');
  });

  test('the built core imports neither Electron nor a browser-automation library', () => {
    const dist = path.join(desktopRoot, 'packages/core/dist');
    const imports = [];
    for (const name of fs.readdirSync(dist)) {
      if (name.startsWith('.') || !name.endsWith('.js')) continue;
      for (const match of fs.readFileSync(path.join(dist, name), 'utf8').matchAll(/\bfrom\s+'([^']+)'|\bimport\s*\(\s*'([^']+)'/g)) imports.push(match[1] ?? match[2]);
    }
    assert.ok(imports.length > 10);
    const allowed = /^(?:node:[\w/]+|\.\/[\w-]+\.js|@hentai-park\/(?:api(?:\/[\w-]+)?|source-contract|source-host|browser-worker))$/;
    assert.deepEqual(imports.filter((name) => !allowed.test(name)), []);
  });

  test('configuration mistakes are refused before anything is written', async () => {
    const dirs = dirsFor('config');
    const refused = async (config, code) => {
      await assert.rejects(createCore(config), (error) => error instanceof CoreConfigError && error.code === code, code);
    };
    await refused({ keyDir: dirs.keyDir }, 'DATA_DIR_REQUIRED');
    await refused({ dataDir: dirs.dataDir }, 'KEY_DIR_REQUIRED');
    await refused({ dataDir: dirs.dataDir, keyDir: path.join(dirs.dataDir, 'keys') }, 'KEY_DIR_INSIDE_DATA');
    await refused({ dataDir: dirs.dataDir, keyDir: dirs.dataDir }, 'KEY_DIR_INSIDE_DATA');
    await refused({ dataDir: dirs.dataDir, keyDir: dirs.keyDir, backendRoot: dirs.root }, 'BACKEND_NOT_BUILT');
    assert.deepEqual(fs.readdirSync(dirs.root), [], 'nothing was created');
    await refused({ dataDir: dirs.dataDir, keyDir: dirs.keyDir, network: { proxyUrl: 'socks5://127.0.0.1:1080' } }, 'INVALID_PROXY');
    await refused({ dataDir: dirs.dataDir, keyDir: dirs.keyDir, network: { proxyUrl: 'not an address' } }, 'INVALID_PROXY');
    await refused({ dataDir: dirs.dataDir, keyDir: dirs.keyDir, userAgent: 'line\nbreak' }, 'INVALID_USER_AGENT');
    assert.deepEqual(fs.readdirSync(dirs.root), [], 'nothing was created');
    // A refused start leaves no half-open core behind: the next one starts.
    core = await createCore({ dataDir: dirs.dataDir, keyDir: dirs.keyDir });
    assert.equal(core.compatibilityVersion, PLUGIN_COMPATIBILITY_VERSION);
  });

  test('paths follow upstream\'s data layout; the development backend is found next to the package', () => {
    const dirs = dirsFor('paths');
    const paths = resolvePaths({ dataDir: dirs.dataDir, keyDir: dirs.keyDir });
    assert.equal(paths.backendRoot, path.join(desktopRoot, 'backend'));
    assert.equal(paths.runner, path.join(desktopRoot, 'backend/apps/source-runner/dist/index.js'));
    assert.equal(paths.runtime, path.join(desktopRoot, 'backend/assets/runtime/park_runtime.js'));
    assert.deepEqual(
      [paths.database, paths.plugins, paths.privateState, paths.registry, paths.journal, paths.instanceKey, paths.imageCache].map((value) => path.relative(dirs.dataDir, value)),
      ['web.sqlite', 'plugins', 'private', 'source-registry.json', 'source-installations.json', 'instance.key', path.join('cache', 'images')],
    );
  });

  test('one core per process; it listens on 127.0.0.1 only, never on the reserved port; close is repeatable', async () => {
    const dirs = dirsFor('single');
    core = await createCore({ dataDir: dirs.dataDir, keyDir: dirs.keyDir });
    const other = dirsFor('second');
    await assert.rejects(createCore({ dataDir: other.dataDir, keyDir: other.keyDir }), (error) => error instanceof CoreConfigError && error.code === 'ALREADY_RUNNING');
    assert.deepEqual(fs.readdirSync(other.root), []);
    assert.equal(RESERVED_PORT, 8787);
    await assert.rejects(core.listen(RESERVED_PORT), (error) => error instanceof CoreConfigError && error.code === 'PORT_RESERVED');
    for (const port of [-1, 65536, 1.5, Number.NaN, '4000']) await assert.rejects(core.listen(port), (error) => error instanceof CoreConfigError && error.code === 'INVALID_PORT');
    const { port, origin } = await core.listen();
    assert.notEqual(port, RESERVED_PORT);
    assert.equal(origin, 'http://127.0.0.1:' + port);
    assert.deepEqual([core.app.server.address().address, core.app.server.address().family], ['127.0.0.1', 'IPv4']);
    assert.equal((await apiClient(origin).get('/health')).json.ok, true);
    await core.close();
    await core.close();
    await assert.rejects(fetch(origin + '/health'), 'the port is closed');
    // After close another core may start in the same process.
    core = await createCore({ dataDir: other.dataDir, keyDir: other.keyDir });
  });

  test('a configured proxy is the only way out: with it unreachable nothing is fetched, and nothing goes direct', async () => {
    const dirs = dirsFor('proxy');
    core = await createCore({ dataDir: dirs.dataDir, keyDir: dirs.keyDir, network: { proxyUrl: CLOSED_LOOPBACK_PROXY } });
    const api = apiClient((await core.listen()).origin);
    // The name is never resolved here: with a proxy, upstream leaves resolution to the proxy.
    const listing = await api.post('/api/v1/source-packages/repository', { url: 'https://repo.jfox-mock.test/index.json' });
    assert.deepEqual([listing.status, listing.error.code], [502, 'NETWORK']);
  });

  test('a loopback proxy is refused when the setting says so (upstream\'s server-mode rule, kept available)', async () => {
    const dirs = dirsFor('proxy-local');
    core = await createCore({ dataDir: dirs.dataDir, keyDir: dirs.keyDir, network: { proxyUrl: CLOSED_LOOPBACK_PROXY, allowLocalProxy: false } });
    const api = apiClient((await core.listen()).origin);
    const listing = await api.post('/api/v1/source-packages/repository', { url: 'https://repo.jfox-mock.test/index.json' });
    assert.deepEqual([listing.status, listing.error.code], [403, 'BLOCKED']);
  });

  test('addresses upstream never fetches are refused before any connection: http, ports, credentials, localhost', async () => {
    const dirs = dirsFor('urls');
    core = await createCore({ dataDir: dirs.dataDir, keyDir: dirs.keyDir, network: { proxyUrl: CLOSED_LOOPBACK_PROXY } });
    const api = apiClient((await core.listen()).origin);
    const status = async (url) => {
      const response = await api.post('/api/v1/source-packages/repository', { url });
      return [response.status, response.error?.code];
    };
    assert.deepEqual(await status('http://repo.jfox-mock.test/index.json'), [403, 'BLOCKED']);
    assert.deepEqual(await status('https://repo.jfox-mock.test:8443/index.json'), [403, 'BLOCKED']);
    assert.deepEqual(await status('https://user:secret@repo.jfox-mock.test/index.json'), [403, 'BLOCKED']);
    assert.deepEqual(await status('https://localhost/index.json'), [403, 'BLOCKED']);
    assert.deepEqual(await status('https://127.0.0.1/index.json'), [403, 'BLOCKED']);
    assert.deepEqual(await status('https://10.0.0.5/index.json'), [403, 'BLOCKED']);
    assert.deepEqual(await status('https://[::1]/index.json'), [403, 'BLOCKED']);
    assert.deepEqual(await status('file:///etc/hosts'), [403, 'BLOCKED']);
  });

  // Review of 2026-12-14: runner.env replaced the defaults instead of adding to them, so inside
  // Electron any custom env made the runner child start a second application instead of Node.
  test('runner.env is added to the defaults: with a custom env the plugin runner still starts and inspects a plugin', async () => {
    const dirs = dirsFor('runner-env');
    core = await createCore({ dataDir: dirs.dataDir, keyDir: dirs.keyDir, runner: { env: { JFOX_RUNNER_NOTE: 'custom' } } });
    const manifest = await core.host.inspect(path.join(desktopRoot, 'test/fixtures/trivial-plugin.js'), { timeoutMs: 30_000 });
    assert.equal(manifest.apiVersion, 2);
  });

  // Review of 2026-12-14: when closing the half-built application failed, the rest of the
  // cleanup was skipped and every later createCore in the process failed with ALREADY_RUNNING.
  test('a startup that fails, and whose application then fails to close, still releases the process', async () => {
    const dirs = dirsFor('failed-start');
    const failing = createCore({
      dataDir: dirs.dataDir,
      keyDir: dirs.keyDir,
      extend: (app) => {
        // The core sets its own not-found handler after extend: a second one makes startup fail.
        app.setNotFoundHandler(async () => 'taken');
        app.addHook('onClose', async () => {
          throw new Error('close failed on purpose');
        });
      },
    });
    await assert.rejects(failing, (error) => error instanceof AggregateError && /close failed on purpose/.test(String(error.errors[1]?.message)));
    const next = dirsFor('after-failed-start');
    core = await createCore({ dataDir: next.dataDir, keyDir: next.keyDir });
    assert.equal(core.host.registry.list().length, 0);
  });

  // Review of 2026-12-14: instance.key was created empty and then written, so a crash in
  // between left a file that stopped every later start with an untyped error.
  test('instance.key is written whole or not at all; a damaged one is a typed volume error', async () => {
    const dirs = dirsFor('instance-key');
    core = await createCore({ dataDir: dirs.dataDir, keyDir: dirs.keyDir });
    const file = path.join(dirs.dataDir, 'instance.key');
    const first = fs.readFileSync(file, 'utf8');
    assert.match(first, /^[A-Za-z0-9_-]{43}$/);
    if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    assert.deepEqual(fs.readdirSync(dirs.dataDir).filter((name) => name.includes('.tmp-')), [], 'no temporary file is left');
    await core.close();
    // A second start keeps the key.
    core = await createCore({ dataDir: dirs.dataDir, keyDir: dirs.keyDir });
    assert.equal(fs.readFileSync(file, 'utf8'), first);
    await core.close();
    core = undefined;
    // What the old code left after a crash between creating and writing the file.
    fs.writeFileSync(file, '');
    await assert.rejects(createCore({ dataDir: dirs.dataDir, keyDir: dirs.keyDir }), (error) => error instanceof CoreVolumeError && error.code === 'INSTANCE_KEY_DAMAGED');
    assert.equal(fs.readFileSync(file, 'utf8'), '', 'an existing key file is never replaced');
    // The refusal leaves the process clean.
    const other = dirsFor('instance-key-next');
    core = await createCore({ dataDir: other.dataDir, keyDir: other.keyDir });
  });

  test('the user agent can be set by the application; by default it is upstream\'s format', async () => {
    const dirs = dirsFor('ua');
    core = await createCore({ dataDir: dirs.dataDir, keyDir: dirs.keyDir, userAgent: 'JFoxTest/1.0 (unit test)' });
    assert.equal(core.userAgent, 'JFoxTest/1.0 (unit test)');
    await core.close();
    core = await createCore({ dataDir: dirs.dataDir, keyDir: dirs.keyDir, userAgent: undefined });
    if (process.versions.chrome) {
      const system = process.platform === 'win32' ? 'Windows NT 10.0; Win64; x64' : process.platform === 'darwin' ? 'Macintosh; Intel Mac OS X 10_15_7' : 'X11; Linux x86_64';
      assert.equal(core.userAgent, `Mozilla/5.0 (${system}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${process.versions.chrome} Safari/537.36`);
    } else {
      // Plain Node has no Chromium version: upstream's built-in string, not the previous core's.
      assert.match(core.userAgent, /^Mozilla\/5\.0 \(.+\) AppleWebKit\/537\.36 \(KHTML, like Gecko\) Chrome\/133\.0\.0\.0 Safari\/537\.36$/);
    }
  });
});

// Manifest inspection in upstream's real plugin runner (QuickJS sandbox, started by
// upstream's SourceHost with its permission flags), using the vendored backend of the
// desktop workspace. Skipped when that build is not there; README.md says how to get it.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { defaultWorkDir, exportRepository, PACKAGE_ROOT } from '../../src/index.mjs';
import { APP_VERSION, configureRunnerForThisProcess } from './upstream.mjs';

const desktop = path.resolve(PACKAGE_ROOT, '..', '..');
const runnerPath = path.join(desktop, 'backend', 'apps', 'source-runner', 'dist', 'index.js');
const runtimePath = path.join(desktop, 'backend', 'assets', 'runtime', 'park_runtime.js');
const missing = [runnerPath, runtimePath, path.join(path.dirname(runtimePath), 'polyfills.js')].filter((file) => !fs.existsSync(file));
let SourceHost = null;
if (!missing.length) {
  try {
    const sourceHost = await import('@hentai-park/source-host');
    ({ SourceHost } = sourceHost);
    // Under Electron-as-Node the runner child is started as Node as well (patch P1).
    configureRunnerForThisProcess(sourceHost);
  } catch {}
}
const skip = missing.length
  ? `the vendored backend is not built (missing ${path.relative(desktop, missing[0])}; run "pnpm build:backend" in desktop/)`
  : SourceHost ? false : '@hentai-park/source-host cannot be resolved (run "pnpm install" and "pnpm build:backend" in desktop/)';

describe(`inspect in upstream's runner (${process.versions.electron ? `Electron ${process.versions.electron} as Node ${process.versions.node}` : `Node ${process.versions.node}`})`, { skip }, () => {
  const out = path.join(defaultWorkDir(), `inspect-${process.pid}`);
  let repository;
  const hosts = [];
  const hostFor = (appVersion) => {
    const host = new SourceHost(runnerPath, appVersion, { runtimePath });
    hosts.push(host);
    return host;
  };
  const file = (plugin) => path.join(out, 'plugins', plugin.file);
  before(() => {
    repository = exportRepository(path.join(PACKAGE_ROOT, 'plugins'), out);
  });
  after(async () => {
    for (const host of hosts) await host.dispose();
    fs.rmSync(out, { recursive: true, force: true });
  });

  test(`the four plugins, the 0.0.2 update and the 0.15.0 plugin pass with app version ${APP_VERSION}`, async () => {
    const host = hostFor(APP_VERSION);
    const { v1, v2, browser, gate, meta, min015, badsha } = repository.plugins;
    for (const plugin of [v1, v2, browser, gate, meta, min015, badsha]) {
      const manifest = await host.inspect(file(plugin), { timeoutMs: 30000 });
      assert.deepEqual([manifest.key, manifest.version, manifest.minAppVersion, manifest.apiVersion], [plugin.key, plugin.version, plugin.minAppVersion, 2], plugin.file);
      assert.equal(Boolean(manifest.metadataOnly), plugin.metadataOnly, plugin.file);
    }
    const capabilities = async (plugin) => Object.entries((await host.inspect(file(plugin))).capabilities ?? {}).filter(([, on]) => on === true).map(([name]) => name).sort();
    assert.deepEqual(await capabilities(v1), ['detail', 'feed', 'search', 'videos']);
    assert.deepEqual(await capabilities(browser), ['detail', 'feed', 'search']);
    assert.deepEqual(await capabilities(gate), ['detail', 'feed']);
    assert.deepEqual(await capabilities(meta), ['metadataDetail', 'metadataSearch']);
  });

  test('minAppVersion 99.0.0 is refused; 0.15.0 is refused only by a host left at its built-in default', async () => {
    const { future, min015, v1 } = repository.plugins;
    await assert.rejects(hostFor(APP_VERSION).inspect(file(future)), { code: 'INCOMPATIBLE' });
    const defaultHost = hostFor(undefined);
    await assert.rejects(defaultHost.inspect(file(min015)), { code: 'INCOMPATIBLE' });
    assert.equal((await defaultHost.inspect(file(v1))).key, 'jfoxmock');
  });
});

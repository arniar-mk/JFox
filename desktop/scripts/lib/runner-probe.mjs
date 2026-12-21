// Runs INSIDE the binary under test (Electron started with ELECTRON_RUN_AS_NODE=1, or
// plain Node). Builds upstream's SourceHost, lets it start the plugin runner as a child
// process with upstream's permission flags, and asks the runner for the manifest of one
// plugin file. Prints one JSON line. Started by scripts/check-runner.mjs.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SourceHost, configureRunnerProcess } from '@hentai-park/source-host';

const desktop = fileURLToPath(new URL('../../', import.meta.url));
const [pluginPath, mode] = process.argv.slice(2);
const lock = JSON.parse(readFileSync(join(desktop, 'UPSTREAM.lock.json'), 'utf8'));
const runnerPath = join(desktop, 'backend/apps/source-runner/dist/index.js');
const runtimePath = join(desktop, 'backend/assets/runtime/park_runtime.js');

const result = {
  node: process.versions.node,
  electron: process.versions.electron ?? null,
  chrome: process.versions.chrome ?? null,
  execPath: process.execPath,
  appVersion: lock.pluginCompatibility.appVersion,
};

// Patch P1. Inside Electron the runner child must be told to behave as Node, otherwise
// the same binary would start a second application. Under plain Node nothing is configured.
if (process.versions.electron) {
  configureRunnerProcess({
    env: { ELECTRON_RUN_AS_NODE: '1', ...(process.platform === 'win32' && process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}) },
  });
}

const started = Date.now();
const host = new SourceHost(runnerPath, mode === 'default-version' ? undefined : result.appVersion, { runtimePath });
try {
  const manifest = await host.inspect(pluginPath, { timeoutMs: 30000 });
  result.ok = true;
  result.manifest = {
    key: manifest.key,
    name: manifest.name,
    version: manifest.version,
    apiVersion: manifest.apiVersion,
    minAppVersion: manifest.minAppVersion,
    type: manifest.type,
    domains: manifest.domains,
    capabilities: Object.entries(manifest.capabilities ?? {}).filter(([, value]) => value === true).map(([name]) => name),
  };
} catch (error) {
  result.ok = false;
  result.error = { code: error?.code ?? null, message: String(error?.message ?? error) };
}
result.ms = Date.now() - started;
// SourceHost has no close(): dispose() without a source stops runner children and the idle timer.
await host.dispose();
console.log(JSON.stringify(result));
process.exit(0);

#!/usr/bin/env node
// Starts upstream's plugin runner the way the packaged app will: from the Electron binary
// running as Node (ELECTRON_RUN_AS_NODE=1), through upstream's own SourceHost, with
// upstream's permission flags, and asks it for the manifest of a trivial self-written plugin.
//
// No window is opened and no network request is made. Every child process is waited for.
//
//   node scripts/check-runner.mjs
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { electronBinary } from './electron-node.mjs';
import { desktopRoot } from './lib/fsx.mjs';

const plugin = join(desktopRoot, 'test/fixtures/trivial-plugin.js');
const probe = join(desktopRoot, 'scripts/lib/runner-probe.mjs');
const lock = JSON.parse(readFileSync(join(desktopRoot, 'UPSTREAM.lock.json'), 'utf8'));
const pinnedElectron = JSON.parse(readFileSync(join(desktopRoot, 'package.json'), 'utf8')).devDependencies.electron;

const results = [];
const record = (name, pass, detail) => {
  results.push({ name, pass });
  console.log((pass === null ? 'INFO' : pass ? 'PASS' : 'FAIL') + '  ' + name + (detail ? '\n      ' + detail : ''));
};

function runAsNode(binary, parameters, extraEnvironment = {}) {
  const environment = { ...process.env, ...extraEnvironment };
  if (binary !== process.execPath) environment.ELECTRON_RUN_AS_NODE = '1';
  const child = spawnSync(binary, parameters, { cwd: desktopRoot, env: environment, encoding: 'utf8', timeout: 90000, windowsHide: true });
  return { status: child.status, stdout: child.stdout ?? '', stderr: child.stderr ?? '', error: child.error };
}

const lastJson = (text) => {
  const line = text.trim().split('\n').filter(Boolean).pop();
  try {
    return JSON.parse(line);
  } catch {
    return undefined;
  }
};

for (const required of ['backend/apps/source-runner/dist/index.js', 'backend/assets/runtime/polyfills.js', 'node_modules/@hentai-park/source-host/index.js']) {
  if (!existsSync(join(desktopRoot, required))) {
    console.error('missing ' + required + '; run `pnpm build:backend` first');
    process.exit(1);
  }
}

const electron = electronBinary();
if (!electron) {
  console.error('The Electron binary is not installed. Run: node node_modules/electron/install.js');
  process.exit(1);
}

// 1. The binary is the pinned Electron and runs as Node.
{
  const child = runAsNode(electron, ['-e', 'console.log(JSON.stringify({node:process.versions.node,electron:process.versions.electron,chrome:process.versions.chrome}))']);
  const versions = lastJson(child.stdout);
  record(
    'Electron binary runs as Node and is the pinned version',
    versions?.electron === pinnedElectron,
    versions ? 'electron ' + versions.electron + ' (pinned ' + pinnedElectron + '), node ' + versions.node + ', chromium ' + versions.chrome : 'no output: ' + (child.error?.message ?? child.stderr.trim()),
  );
}

// 2. Node's permission model is really enforced by that binary: a read outside the
//    allow-list must fail. Upstream's runner sandbox rests on this.
{
  const allowed = join(desktopRoot, 'test/fixtures');
  const script =
    "const fs=require('node:fs');const out={active:typeof process.permission?.has==='function'};" +
    'try{fs.readFileSync(process.argv[1]);out.inside=true}catch(e){out.inside=e.code}' +
    'try{fs.readFileSync(process.argv[2]);out.outside=true}catch(e){out.outside=e.code}' +
    'console.log(JSON.stringify(out))';
  const child = runAsNode(electron, ['--permission', '--allow-fs-read=' + allowed, '-e', script, plugin, join(desktopRoot, 'package.json')]);
  const out = lastJson(child.stdout);
  record(
    'Electron-as-Node enforces --permission (read inside the allow-list works, outside is refused)',
    Boolean(out && out.active && out.inside === true && out.outside === 'ERR_ACCESS_DENIED'),
    out ? JSON.stringify(out) : 'no output: ' + (child.error?.message ?? child.stderr.trim().slice(0, 300)),
  );
}

// 3. The runner starts under Electron-as-Node and inspects the trivial plugin.
{
  const child = runAsNode(electron, [probe, plugin]);
  const out = lastJson(child.stdout);
  const manifest = out?.manifest;
  record(
    'runner starts under Electron-as-Node and inspects the trivial plugin',
    Boolean(out?.ok && out.electron === pinnedElectron && manifest?.key === 'jfoxtrivial' && manifest.apiVersion === lock.pluginCompatibility.apiVersion && manifest.version === '0.0.1'),
    out ? (out.ok ? 'manifest ' + JSON.stringify(manifest) + ' in ' + out.ms + ' ms (node ' + out.node + ', compatibility ' + out.appVersion + ')' : 'error ' + JSON.stringify(out.error)) : 'no output: ' + (child.error?.message ?? child.stderr.trim().slice(0, 300)),
  );
}

// 4. The same plugin (minAppVersion 0.15.0) is refused when the host is NOT given the
//    pinned compatibility version: SourceHost's own default is older.
{
  const child = runAsNode(electron, [probe, plugin, 'default-version']);
  const out = lastJson(child.stdout);
  record(
    'without the pinned compatibility version the same plugin is refused (INCOMPATIBLE)',
    Boolean(out && out.ok === false && out.error?.code === 'INCOMPATIBLE'),
    out ? JSON.stringify(out.ok ? out.manifest : out.error) : 'no output: ' + (child.error?.message ?? child.stderr.trim().slice(0, 300)),
  );
}

// 5. Patch P1 leaves plain Node alone: no configuration, same result.
{
  const child = runAsNode(process.execPath, [probe, plugin]);
  const out = lastJson(child.stdout);
  record(
    'runner also starts under plain Node without any runner configuration (patch P1 unset)',
    Boolean(out?.ok && out.electron === null && out.manifest?.key === 'jfoxtrivial'),
    out ? (out.ok ? 'node ' + out.node + ', ' + out.ms + ' ms' : 'error ' + JSON.stringify(out.error)) : 'no output: ' + (child.error?.message ?? child.stderr.trim().slice(0, 300)),
  );
}

// 6. Nothing is left running.
if (process.platform !== 'win32') {
  const listing = spawnSync('ps', ['-axo', 'pid=,command='], { encoding: 'utf8' }).stdout ?? '';
  const left = listing
    .split('\n')
    .filter((line) => line.includes(join(desktopRoot, 'backend/apps/source-runner/dist/index.js')) || line.includes(probe));
  record('no runner or probe process is left running', left.length === 0, left.length ? left.join('\n      ') : undefined);
}

const failed = results.filter((result) => result.pass === false);
console.log('');
console.log(failed.length ? 'check:runner FAILED (' + failed.length + ' of ' + results.length + ')' : 'check:runner PASS (' + results.length + ' checks)');
process.exit(failed.length ? 1 : 0);

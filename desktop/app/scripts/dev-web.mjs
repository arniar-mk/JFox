#!/usr/bin/env node
// pnpm dev:live [--user-data <dir>] [--proxy <url>] [--port <n>] [--no-build]
//
// Starts the real JFox desktop backend (Electron main process without opening its own
// UI window) alongside Vite's HMR dev server so apps/ui runs live in any browser at
// http://127.0.0.1:<port>/ with real Jable/source requests and M7 verification windows.
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { prepare, repositoryRoot, startApp } from './lib.mjs';

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const value = (name) => {
  const at = args.indexOf(name);
  const inline = args.find((item) => item.startsWith(name + '='));
  if (inline) return inline.slice(name.length + 1);
  return at >= 0 ? args[at + 1] : undefined;
};

if (flag('--help') || flag('-h')) {
  console.log('usage: pnpm dev:live [--user-data <dir>] [--proxy <url>] [--port <n>] [--no-build]');
  process.exit(0);
}

const port = value('--port') || '5173';
const userData = value('--user-data');
const proxy = value('--proxy');

try {
  prepare({ build: !flag('--no-build'), uiBuild: false });
} catch (error) {
  console.error('[jfox] ' + error.message);
  process.exit(1);
}

const proxyFile = join(tmpdir(), `jfox-dev-proxy-${process.pid}.json`);
rmSync(proxyFile, { force: true });
console.log('[jfox] dev user data: ' + (userData ?? '<appData>/JFox-dev (default)'));

const appArgs = ['--jfox-no-ui', '--jfox-dev-proxy-file=' + proxyFile];
if (userData) appArgs.push('--jfox-user-data=' + userData);
if (proxy) appArgs.push('--jfox-proxy=' + proxy);

const { child: backendChild, exited: backendExited } = startApp(appArgs);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function waitForProxyFile(timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (backendChild.exitCode !== null || backendChild.signalCode !== null) {
      throw new Error('backend exited before writing dev proxy info');
    }
    if (existsSync(proxyFile)) {
      try {
        const parsed = JSON.parse(readFileSync(proxyFile, 'utf8'));
        if (typeof parsed?.origin === 'string' && typeof parsed?.gateSecret === 'string') {
          return parsed;
        }
      } catch {}
    }
    await sleep(100);
  }
  throw new Error('timed out waiting for JFox backend dev proxy file');
}

let viteChild;
const cleanup = () => {
  rmSync(proxyFile, { force: true });
};
const stopAll = (signal = 'SIGTERM') => {
  if (viteChild && viteChild.exitCode === null && viteChild.signalCode === null) {
    viteChild.kill(signal);
  }
  if (backendChild.exitCode === null && backendChild.signalCode === null) {
    backendChild.kill(signal);
  }
};

process.once('exit', cleanup);
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    stopAll(sig);
  });
}

try {
  const info = await waitForProxyFile();
  console.log(`[jfox] backend ready at ${info.origin}; starting Vite HMR at http://127.0.0.1:${port}/`);

  const pnpmCmd = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm';
  viteChild = spawn(pnpmCmd, ['--filter', '@jfox/ui', 'dev', '--host', '127.0.0.1', '--port', port, '--strictPort'], {
    cwd: repositoryRoot,
    env: {
      ...process.env,
      JFOX_DEV_BACKEND_ORIGIN: info.origin,
      JFOX_DEV_GATE_SECRET: info.gateSecret,
    },
    stdio: 'inherit',
  });

  const viteExited = new Promise((resolve) => {
    viteChild.once('exit', (code, signal) => resolve({ who: 'vite', code, signal }));
  });
  const first = await Promise.race([
    backendExited.then((res) => ({ who: 'backend', ...res })),
    viteExited,
  ]);
  stopAll('SIGTERM');
  await Promise.allSettled([backendExited, viteExited]);
  cleanup();
  if (first.code && first.code !== 0) process.exit(first.code);
  process.exit(0);
} catch (error) {
  console.error('[jfox] ' + (error instanceof Error ? error.message : String(error)));
  stopAll('SIGTERM');
  await backendExited.catch(() => {});
  cleanup();
  process.exit(1);
}

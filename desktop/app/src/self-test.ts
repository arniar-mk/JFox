// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// Startup self-tests. Each one checks something the app cannot work without, on the
// binary and the files it was really started with, before any user data is touched or
// any plugin runs:
//
//   runner-lock  the runner closure on disk is the one RUNNER.lock.json describes
//   sqlite       node:sqlite of this binary opens a file database in WAL mode
//   runner       this binary runs as Node with the permission model enforced, and
//                upstream's sandboxed plugin runner starts from it and reads a manifest
//   key          the volume key is where it belongs and opens the volume's marker
//                (run after the core has opened the volume)
//
// A failed test stops startup (main.ts). No test sends a network request, and the
// self-test plugin is only inspected, never installed: a fresh install lists zero sources.
//
// This module does not import 'electron'.
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, isAbsolute, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { VolumeKey } from '@hentai-park/api/data-key';
import { configureRunnerProcess, SourceHost } from '@hentai-park/source-host';
import { PLUGIN_COMPATIBILITY_VERSION } from '../../packages/core/dist/index.js';
import { readRunnerLock, verifyRunnerLock } from '../lib/runner-lock.mjs';

export interface SelfTestResult {
  name: 'runner-lock' | 'sqlite' | 'runner' | 'key';
  ok: boolean;
  ms: number;
  /** One line for the log and the debug page. Never contains a secret. */
  detail: string;
  /** Machine-readable reason of a failure. */
  code?: string;
}

async function timed(name: SelfTestResult['name'], body: () => Promise<string> | string): Promise<SelfTestResult> {
  const started = performance.now();
  try {
    const detail = await body();
    return { name, ok: true, ms: Math.round(performance.now() - started), detail };
  } catch (error) {
    const code = typeof (error as { code?: unknown }).code === 'string' ? (error as { code: string }).code : undefined;
    return { name, ok: false, ms: Math.round(performance.now() - started), detail: error instanceof Error ? error.message : String(error), ...(code ? { code } : {}) };
  }
}

const fail = (code: string, message: string) => Object.assign(new Error(message), { code });

/** The runner closure equals RUNNER.lock.json: nothing changed, missing or added. */
export function runnerLockSelfTest(backendRoot: string, lockPath: string): Promise<SelfTestResult> {
  return timed('runner-lock', () => {
    const verdict = verifyRunnerLock(backendRoot, readRunnerLock(lockPath));
    if (!verdict.ok) {
      const first = verdict.modified[0] ?? verdict.missing[0] ?? verdict.unexpected[0] ?? '';
      const kind = verdict.modified.length ? 'modified' : verdict.missing.length ? 'missing' : 'not in the lock';
      const total = verdict.modified.length + verdict.missing.length + verdict.unexpected.length;
      throw fail('RUNNER_LOCK_MISMATCH', 'the plugin runner files differ from RUNNER.lock.json: ' + kind + ' ' + first + (total > 1 ? ' (and ' + (total - 1) + ' more)' : ''));
    }
    return verdict.checked + ' files match RUNNER.lock.json';
  });
}

/** node:sqlite: a file database in WAL mode, a write, a read. FTS5 with the trigram tokenizer is reported, not required yet. */
export function sqliteSelfTest(scratchDirectory: string): Promise<SelfTestResult> {
  return timed('sqlite', () => {
    mkdirSync(scratchDirectory, { recursive: true });
    const file = join(scratchDirectory, 'self-test-' + process.pid + '.sqlite');
    const database = new DatabaseSync(file);
    try {
      const mode = database.prepare('PRAGMA journal_mode=WAL').get()?.journal_mode;
      if (mode !== 'wal') throw fail('SQLITE_NO_WAL', 'node:sqlite did not switch to WAL (journal_mode=' + String(mode) + ')');
      database.exec('CREATE TABLE probe (id INTEGER PRIMARY KEY, value TEXT NOT NULL)');
      database.prepare('INSERT INTO probe (value) VALUES (?)').run('日本語 ok');
      const row = database.prepare('SELECT value FROM probe WHERE id=1').get();
      if (row?.value !== '日本語 ok') throw fail('SQLITE_READBACK', 'node:sqlite did not return what was written');
      const version = String(database.prepare('SELECT sqlite_version() AS v').get()?.v);
      let trigram = 'available';
      try {
        database.exec("CREATE VIRTUAL TABLE probe_fts USING fts5(value, tokenize='trigram')");
      } catch {
        trigram = 'NOT available';
      }
      return 'SQLite ' + version + ', WAL, FTS5 trigram ' + trigram;
    } finally {
      database.close();
      for (const suffix of ['', '-wal', '-shm']) rmSync(file + suffix, { force: true });
    }
  });
}

/** Runs this binary as Node with a script and collects what it prints. */
function runAsNode(parameters: string[], environment: Record<string, string>, timeoutMs: number): Promise<{ code: number | null; stdout: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, parameters, { env: environment, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
    let stdout = '';
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => (stdout += chunk));
    child.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once('exit', (code) => {
      clearTimeout(timer);
      resolve({ code, stdout });
    });
  });
}

/** The environment upstream's runner gets, plus what makes the Electron binary behave as Node (patch P1). */
export function runnerEnvironment(): Record<string, string> {
  if (!process.versions.electron) return {};
  return { ELECTRON_RUN_AS_NODE: '1', ...(process.platform === 'win32' && process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}) };
}

/**
 * The plugin sandbox rests on two things, both checked on this very binary:
 *  1. started as Node with --permission, a read outside the allow-list is refused;
 *  2. upstream's SourceHost starts the runner from it and gets a manifest back.
 *
 * The runner is given a real file: `bundledPlugin` is copied into `scratchDirectory`
 * first and removed afterwards. In the packaged app the bundled copy lives inside
 * app.asar (covered by ASAR integrity), and the sandboxed child's --allow-fs-read list,
 * like every plugin's, must name real paths.
 */
export function runnerSelfTest(backendRoot: string, bundledPlugin: string, scratchDirectory: string): Promise<SelfTestResult> {
  return timed('runner', async () => {
    mkdirSync(scratchDirectory, { recursive: true });
    const pluginPath = join(scratchDirectory, 'selftest-plugin-' + process.pid + '.js');
    writeFileSync(pluginPath, readFileSync(bundledPlugin));
    try {
      return await checkRunner(backendRoot, pluginPath);
    } finally {
      rmSync(pluginPath, { force: true });
    }
  });
}

async function checkRunner(backendRoot: string, pluginPath: string): Promise<string> {
  const environment = runnerEnvironment();
  const allowed = dirname(pluginPath);
  const outside = join(backendRoot, 'apps/source-runner/package.json');
  const script =
    "const fs=require('node:fs');const out={active:typeof process.permission?.has==='function'};" +
    'try{fs.readFileSync(process.argv[1]);out.inside=true}catch(e){out.inside=e.code}' +
    'try{fs.readFileSync(process.argv[2]);out.outside=true}catch(e){out.outside=e.code}' +
    'console.log(JSON.stringify(out))';
  const probe = await runAsNode(['--permission', '--allow-fs-read=' + allowed, '-e', script, pluginPath, outside], { ...environment, NODE_ENV: 'production' }, 20_000);
  let verdict: { active?: boolean; inside?: unknown; outside?: unknown } = {};
  try {
    verdict = JSON.parse(probe.stdout.trim().split('\n').pop() ?? '');
  } catch {
    throw fail('RUNNER_NOT_NODE', 'this binary did not run as Node (exit ' + String(probe.code) + ')');
  }
  if (verdict.active !== true || verdict.inside !== true || verdict.outside !== 'ERR_ACCESS_DENIED') {
    throw fail('RUNNER_PERMISSION_NOT_ENFORCED', 'the permission model is not enforced by this binary: ' + JSON.stringify(verdict));
  }

  configureRunnerProcess({ env: environment });
  const host = new SourceHost(join(backendRoot, 'apps/source-runner/dist/index.js'), PLUGIN_COMPATIBILITY_VERSION, {
    runtimePath: join(backendRoot, 'assets/runtime/park_runtime.js'),
  });
  try {
    const manifest = await host.inspect(pluginPath, { timeoutMs: 30_000 });
    if (manifest.key !== 'jfoxselftest') throw fail('RUNNER_WRONG_ANSWER', 'the runner returned another manifest');
    return 'permission model enforced; runner inspected the self-test plugin (apiVersion ' + String(manifest.apiVersion) + ', compatibility ' + PLUGIN_COMPATIBILITY_VERSION + ')';
  } finally {
    // SourceHost has dispose(), not close(): it stops the runner child and the idle timer.
    await host.dispose();
  }
}

const inside = (parent: string, child: string) => {
  const path = relative(parent, child);
  return path === '' || (!isAbsolute(path) && path !== '..' && !path.startsWith('..' + sep));
};

/**
 * The volume key: 32 bytes, outside the data directory, and the key that sealed this
 * volume's marker. On POSIX the file should be readable by its owner only; a looser
 * mode is reported in the detail (some file systems have no modes).
 */
export function keySelfTest(dataDir: string, keyDir: string): Promise<SelfTestResult> {
  return timed('key', () => {
    const file = join(keyDir, 'instance.key');
    if (inside(dataDir, file)) throw fail('KEY_INSIDE_DATA', 'the volume key is inside the data directory');
    const bytes = readFileSync(file);
    if (bytes.length !== 32) throw fail('KEY_SIZE', 'the volume key is not 32 bytes');
    const key = new VolumeKey(bytes);
    let proof: string;
    try {
      proof = key.open('volume', readFileSync(join(dataDir, '.park-key-check'), 'utf8'));
    } catch {
      throw fail('KEY_MISMATCH', 'the volume key does not open this data volume');
    }
    if (proof !== 'park-web') throw fail('KEY_MARKER', 'the data volume is in an unfinished migration');
    if (key.open('self-test', key.seal('self-test', 'round trip')) !== 'round trip') throw fail('KEY_ROUND_TRIP', 'sealing with the volume key does not round-trip');
    let modes = '';
    if (process.platform !== 'win32') {
      const fileMode = statSync(file).mode & 0o777;
      const directoryMode = statSync(keyDir).mode & 0o777;
      modes = (fileMode & 0o077) === 0 ? ', file mode ' + fileMode.toString(8) : ', WARNING: file mode ' + fileMode.toString(8) + ' lets others read the key';
      modes += ', directory mode ' + directoryMode.toString(8);
    }
    return '32-byte key outside the data directory opens the volume marker' + modes;
  });
}

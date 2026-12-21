#!/usr/bin/env node
// pnpm test:app [--soak <seconds>] [--only <suite,...>] [--no-launch-checks] [--no-build]
//
// The milestone M5 checks, in the real Electron app (not in a browser, not in Electron
// run as Node):
//
//  1. In-app suites. The app starts with --jfox-mock on a fresh data directory, with
//     hidden windows that never take focus, and runs node:test files inside its own main
//     process (app/src/harness.ts):
//       shell        gate, Host check, allow-list, CSP, hook order, the double pass
//                    through upstream's rate limiter, preload bridge, static files, self-tests
//       debug        the developer debug page against the mock: every button's function
//       window       window buttons inside the reserved corner, drag regions, screenshots
//                    (capturePage) of #/, #/title/MOCK-101, #/play/MOCK-101, #/play/local
//                    into desktop/.tmp/shots (after installing the mock sources through
//                    JFox's routes), minimum size, remembered size and place
//       m8           milestone M8 end to end: the mock repository through JFox's routes,
//                    the sources, find, title and player screens on the real backend, HLS
//                    and MP4 with seeking, a source switched off, recovery after the signed
//                    addresses expire, a browser-mode source, needs-verification to the
//                    Sources screen and back, and the demo data; the window captured at
//                    every step into desktop/.tmp/shots/m8 (the UI is always rebuilt first
//                    for this suite)
//       soak         <seconds> (default 120) of the mock HLS stream in the window with the
//                    main process's event-loop delay recorded (desktop/.tmp/m5/soak.json)
//  2. Launch checks, each in a separate app process:
//       two launches on one data directory keep the port and change the gate secret;
//       a runner closure with one changed file, or one added file, stops startup with
//       RUNNER_LOCK_MISMATCH, while the untouched copy of the same closure starts.
//  3. Nothing is left running: no process mentions a data directory of this run.
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { appRoot, desktopRoot, freshDirectory, prepare, processesMentioning, removeDirectory, runnerLockFile, startApp } from './lib.mjs';

const args = process.argv.slice(2);
const value = (name) => {
  const inline = args.find((item) => item.startsWith(name + '='));
  if (inline) return inline.slice(name.length + 1);
  const at = args.indexOf(name);
  return at >= 0 ? args[at + 1] : undefined;
};
const SUITES = { shell: 'shell.test.mjs', debug: 'debug-page.test.mjs', 'debug-page': 'debug-page.test.mjs', window: 'window.test.mjs', browser: 'browser.test.mjs', soak: 'soak.test.mjs', m8: 'm8.test.mjs' };
const only = [...new Set((value('--only') ?? ['shell', 'debug', 'window', 'browser', 'soak', 'm8'].join(',')).split(',').filter(Boolean))];
for (const name of only) {
  if (!SUITES[name]) {
    console.error('unknown suite "' + name + '"; known: ' + Object.keys(SUITES).join(', '));
    process.exit(1);
  }
}
const soakSeconds = Number(value('--soak') ?? 120);
const outputDir = join(desktopRoot, '.tmp', 'm5');
const shotsDir = join(desktopRoot, '.tmp', 'shots');
mkdirSync(outputDir, { recursive: true });
const logFile = join(outputDir, 'test-app.log');
writeFileSync(logFile, '');
const results = [];
const created = [];
const appPids = [];
const record = (name, ok, detail) => {
  results.push({ name, ok, detail });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? ': ' + detail : ''));
};

try {
  // The end-to-end suite checks the UI against the backend: it always gets a fresh UI build.
  prepare({ build: !args.includes('--no-build'), uiBuild: true, rebuildUi: only.includes('m8') });
} catch (error) {
  console.error('[jfox] ' + error.message);
  process.exit(1);
}

/** Runs the app once and collects its output; with `echo` the output is also shown. */
async function launch(appArgs, env, { echo = false, timeoutMs = 120_000 } = {}) {
  const { child, exited } = startApp(appArgs, { env, stdio: ['ignore', 'pipe', 'pipe'], timeoutMs });
  let output = '';
  const take = (stream, target) =>
    stream.on('data', (chunk) => {
      const text = chunk.toString('utf8');
      output += text;
      appendFileSync(logFile, text);
      if (echo) target.write(text);
    });
  take(child.stdout, process.stdout);
  take(child.stderr, process.stderr);
  const { code, signal } = await exited;
  return { code, signal, output, pid: child.pid };
}

const lineOf = (output, marker) => {
  const line = output.split('\n').find((item) => item.startsWith(marker + ' '));
  return line ? line.slice(marker.length + 1) : undefined;
};

// ---------------------------------------------------------------- 1. in-app suites
if (only.length) {
  const userData = freshDirectory('app-test');
  created.push(userData);
  const files = [...new Set(only.map((name) => join(appRoot, 'test', 'in-app', SUITES[name])))];
  const config = { mode: 'suites', files, parameters: { soakSeconds, shotsDir, outputDir } };
  console.log('[jfox] in-app suites: ' + only.join(', ') + (only.includes('soak') ? ' (soak ' + soakSeconds + ' s)' : '') + '; log: ' + logFile);
  const run = await launch(['--jfox-user-data=' + userData, '--jfox-mock', '--jfox-background'], { JFOX_APP_TEST: JSON.stringify(config) }, { echo: true, timeoutMs: (soakSeconds + 900) * 1000 });
  appPids.push(run.pid);
  const tally = lineOf(run.output, 'JFOX_APP_SUITES');
  record('in-app suites (' + only.join(', ') + ')', run.code === 0, tally ?? 'no result line; exit ' + run.code + (run.signal ? ' ' + run.signal : ''));
  removeDirectory(userData);
}

// ---------------------------------------------------------------- 2. launch checks
if (!args.includes('--no-launch-checks')) {
  // Two launches on one data directory.
  const userData = freshDirectory('app-launch');
  created.push(userData);
  const boots = [];
  for (let attempt = 0; attempt < 2; attempt++) {
    const run = await launch(['--jfox-user-data=' + userData, '--jfox-background'], { JFOX_APP_TEST: JSON.stringify({ mode: 'boot' }) });
    const result = lineOf(run.output, 'JFOX_APP_RESULT');
    boots.push(result ? JSON.parse(result) : { failed: run.code, output: run.output.slice(-2000) });
  }
  const [first, second] = boots;
  const samePort = first.port && first.port === second.port;
  record(
    'the port chosen at the first launch is kept; the gate secret is new at every launch',
    Boolean(samePort && first.portChosenNow === true && second.portChosenNow === false && first.gateFingerprint !== second.gateFingerprint && first.gateCookie?.[0]?.matches && second.gateCookie?.[0]?.matches),
    'port ' + first.port + ' then ' + second.port + ', gate ' + first.gateFingerprint + ' then ' + second.gateFingerprint,
  );
  record(
    'a launch on an empty data directory: zero sources, the UI build in the window, the bridge with three strings',
    Boolean(first.sources === 0 && first.uiWindow?.url?.startsWith(first.origin) && first.ui === 'ui-build' && JSON.stringify(first.uiWindow?.bridge?.keys) === '["platform","shell","version"]' && first.uiWindow?.bridge?.frozen === true && first.network === 'direct'),
    'sources ' + first.sources + ', ui ' + first.ui + ', network ' + first.network + ', bridge ' + JSON.stringify(first.uiWindow?.bridge),
  );
  writeFileSync(join(outputDir, 'launches.json'), JSON.stringify(boots, null, 2) + '\n');
  removeDirectory(userData);

  // The runner lock: a copy of the closure that starts, then one changed and one added file.
  const lock = JSON.parse(readFileSync(runnerLockFile, 'utf8'));
  const copyRoot = freshDirectory('runner-copy');
  created.push(copyRoot);
  for (const relative of Object.keys(lock.files)) {
    const target = join(copyRoot, ...relative.split('/'));
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(join(desktopRoot, 'backend', ...relative.split('/')), target);
  }
  const bootWith = async (label) => {
    const data = freshDirectory('app-lock');
    created.push(data);
    const run = await launch(['--jfox-user-data=' + data, '--jfox-background'], { JFOX_APP_TEST: JSON.stringify({ mode: 'boot', backendRoot: copyRoot, runnerLock: runnerLockFile }) });
    removeDirectory(data);
    return { label, code: run.code, ready: run.output.includes('JFOX_APP_READY'), failure: lineOf(run.output, 'JFOX_STARTUP_FAILED') };
  };
  const intact = await bootWith('intact copy');
  record('an intact copy of the runner closure passes the lock and starts', intact.code === 0 && intact.ready, JSON.stringify(intact));
  const changedFile = join(copyRoot, 'apps/source-runner/dist/index.js');
  const original = readFileSync(changedFile);
  appendFileSync(changedFile, '\n// changed\n');
  const changed = await bootWith('changed file');
  record('one changed file in the runner closure stops startup', changed.code === 1 && !changed.ready && /^RUNNER_LOCK_MISMATCH: .*modified apps\/source-runner\/dist\/index\.js/.test(changed.failure ?? ''), JSON.stringify(changed));
  writeFileSync(changedFile, original);
  writeFileSync(join(copyRoot, 'apps/source-runner/dist/extra.js'), 'export {};\n');
  const added = await bootWith('added file');
  record('one added file in the runner closure stops startup', added.code === 1 && !added.ready && /^RUNNER_LOCK_MISMATCH: .*not in the lock apps\/source-runner\/dist\/extra\.js/.test(added.failure ?? ''), JSON.stringify(added));
  removeDirectory(copyRoot);
}

// ---------------------------------------------------------------- 3. nothing left behind
await new Promise((resolve) => setTimeout(resolve, 1500));
const left = created.flatMap((directory) => processesMentioning(directory));
record('no process of this run is left', left.length === 0, left.join(' | ').slice(0, 400));
const workDir = join(desktopRoot, 'tools', 'mock-source', '.work');
const runFolders = existsSync(workDir) ? readdirSync(workDir).filter((name) => appPids.some((pid) => name.startsWith('run-' + pid + '-'))) : [];
if (appPids.length) record("the app closed its mock source (no run folder of the app's process is left)", runFolders.length === 0, runFolders.join(', '));
for (const directory of created) if (existsSync(directory)) removeDirectory(directory);

const failed = results.filter((result) => !result.ok);
console.log('\n' + (failed.length ? 'FAILED: ' + failed.length + ' of ' + results.length : 'all ' + results.length + ' checks passed') + '. Output: ' + outputDir + ', screenshots: ' + shotsDir);
process.exit(failed.length ? 1 : 0);

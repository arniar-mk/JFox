// scripts/electron-node.mjs passes stop signals on and leaves nothing running: not the
// Electron child, not what that child started (in its own group or in a group of its own).
// Regression test for the review finding that a SIGTERM to the wrapper's pid orphaned
// Electron, its plugin runner and the mock.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { electronBinary } from '../scripts/electron-node.mjs';
import { isAlive, processTable } from '../scripts/lib/process-tree.mjs';

const wrapper = fileURLToPath(new URL('../scripts/electron-node.mjs', import.meta.url));
const fixture = fileURLToPath(new URL('./fixtures/process-tree.mjs', import.meta.url));
const directory = mkdtempSync(join(tmpdir(), 'jfox-electron-node-'));
const started = [];
const skip = process.platform === 'win32' ? 'process groups are POSIX' : electronBinary() ? false : 'the Electron binary is not installed';

after(() => {
  // Whatever an assertion left behind - only processes that are still this test's own
  // (a pid that has ended may already belong to another program).
  const table = new Map(processTable().map((row) => [row.pid, row.command]));
  for (const pid of started) {
    const command = table.get(pid) ?? '';
    if (command.includes('process-tree.mjs') || command.includes('electron-node.mjs') || command.includes('setInterval(() => {}, 1000)')) {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {}
    }
  }
  rmSync(directory, { recursive: true, force: true });
});

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(check, label, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = check();
    if (value) return value;
    if (Date.now() > deadline) throw new Error('timed out waiting for ' + label);
    await sleep(50);
  }
}

/** Starts the wrapper with the fixture; resolves once the fixture has written its pids. */
async function start(mode, name, env = {}) {
  const pidFile = join(directory, name + '.json');
  const child = spawn(process.execPath, [wrapper, fixture, pidFile, mode], { stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env, ...env } });
  started.push(child.pid);
  let stderr = '';
  child.stderr.on('data', (chunk) => (stderr += chunk));
  const exited = new Promise((resolve) => child.once('exit', (code, signal) => resolve({ code, signal, stderr })));
  const pids = await until(() => existsSync(pidFile) && readFileSync(pidFile, 'utf8').length > 0 && JSON.parse(readFileSync(pidFile, 'utf8')), 'the fixture to start');
  started.push(pids.script, pids.sameGroup, pids.ownGroup);
  return { wrapper: child, pids, exited };
}

const allGone = (pids) => Object.values(pids).every((pid) => !isAlive(pid));

test('SIGTERM to the wrapper reaches the script; the wrapper waits for it, stops what it started and exits 143', { skip }, async () => {
  const run = await start('wait', 'term');
  // Give the wrapper a moment to record the tree, as a harness would not wait either.
  run.wrapper.kill('SIGTERM');
  const result = await run.exited;
  assert.deepEqual([result.code, result.signal], [143, null], result.stderr || undefined);
  await until(() => allGone(run.pids), 'every process of the run to end', 5000);
});

test('a script that ignores SIGTERM is killed after the grace period, with what it started', { skip }, async () => {
  const run = await start('ignore-term', 'ignore', { JFOX_STOP_GRACE_MS: '800' });
  run.wrapper.kill('SIGTERM');
  const result = await run.exited;
  assert.equal(result.code, 137, result.stderr);
  assert.match(result.stderr, /still running 1 s after SIGTERM/);
  await until(() => allGone(run.pids), 'every process of the run to end', 5000);
});

test('SIGINT is passed on once, as from a terminal', { skip }, async () => {
  const run = await start('wait', 'int');
  run.wrapper.kill('SIGINT');
  run.wrapper.kill('SIGINT');
  const result = await run.exited;
  assert.equal(result.code, 130, result.stderr);
  await until(() => allGone(run.pids), 'every process of the run to end', 5000);
});

test('when the script exits on its own, processes it left in its group are stopped and named; its exit code is kept', { skip }, async () => {
  const run = await start('exit', 'exit');
  const result = await run.exited;
  assert.equal(result.code, 3, result.stderr);
  assert.match(result.stderr, /stopped \d+ process\(es\) that were still running/);
  await until(() => !isAlive(run.pids.sameGroup), 'the child in the script\'s group to end', 5000);
  // The child in a group of its own is stopped too if the wrapper saw it in time (it records the
  // tree every 3 s); a script that exits at once may not give it that chance, so it is only cleaned up here.
});

test('a script that ends cleanly exits 0 and nothing is reported', { skip }, async () => {
  const run = await start('clean', 'clean');
  const result = await run.exited;
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stderr, '');
  assert.ok(allGone(run.pids));
});

test('a run that exits 0 but leaves a process behind fails', { skip }, async () => {
  const run = await start('exit0', 'zero');
  const result = await run.exited;
  assert.equal(result.code, 1, result.stderr);
  assert.match(result.stderr, /stopped \d+ process\(es\) that were still running/);
  await until(() => !isAlive(run.pids.sameGroup), 'the child in the script\'s group to end', 5000);
});

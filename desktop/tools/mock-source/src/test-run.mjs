// Runs a test command so that its "nothing left behind" check sees only this run.
//
//   const run = await runTestsScoped(process.execPath, ['--test', ...files], { timeoutMs });
//   run.leftProcesses   processes of this run still running after the command ended (stopped by then)
//   run.leftFolders     entries left in this run's work directory (removed by then)
//
// - The run gets a work directory of its own, `<kit>/.work/scope-<pid>-<id>/`, passed to
//   every mock started under it through $JFOX_MOCK_WORK_DIR. Another mock on the same
//   machine (`pnpm core:dev --mock`, the app, a second test run) writes elsewhere.
//   Scope folders of runs whose process no longer exists are removed first.
// - On POSIX the command runs as the leader of a process group of its own. Test files,
//   plugin runners and Electron children inherit that group, so whatever is still in it
//   after the command has ended belongs to this run, whatever else runs on the machine.
//   It is stopped (SIGTERM, then SIGKILL) and reported.
// - The time limit kills the whole group, not only the direct child, and stop signals
//   that reach this process (Ctrl-C) are passed on to the group once.
//
// Standard library only.
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { removeStaleFolders } from './work-dir.mjs';

const KIT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const isWindows = process.platform === 'win32';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** `ps` lines (pid, command) of the members of process group `group`; empty on Windows. */
export function processGroupMembers(group) {
  if (isWindows) return [];
  const listing = spawnSync('ps', ['-axo', 'pid=,pgid=,command='], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).stdout ?? '';
  const members = [];
  for (const line of listing.split('\n')) {
    const match = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line);
    if (match && Number(match[2]) === group && Number(match[1]) !== process.pid) members.push({ pid: Number(match[1]), command: match[3] });
  }
  return members;
}

const signalGroup = (group, signal) => {
  try {
    process.kill(-group, signal);
  } catch {}
};

export async function runTestsScoped(command, args, { timeoutMs = 10 * 60 * 1000, env = process.env, label = 'tests' } = {}) {
  const base = path.join(KIT_ROOT, '.work');
  fs.mkdirSync(base, { recursive: true });
  removeStaleFolders(base, 'scope');
  const scope = path.join(base, `scope-${process.pid}-${randomBytes(4).toString('hex')}`);
  fs.mkdirSync(scope);

  const child = spawn(command, args, { stdio: 'inherit', env: { ...env, JFOX_MOCK_WORK_DIR: scope }, detached: !isWindows, windowsHide: true });
  const group = child.pid;
  let forwarded = false;
  const forward = (signal) => {
    if (forwarded) return;
    forwarded = true;
    if (isWindows) child.kill(signal);
    else signalGroup(group, signal);
  };
  const handlers = ['SIGINT', 'SIGTERM', 'SIGHUP'].map((signal) => [signal, () => forward(signal)]);
  for (const [signal, handler] of handlers) process.on(signal, handler);
  const onExit = () => (isWindows ? child.kill('SIGKILL') : signalGroup(group, 'SIGKILL'));
  process.on('exit', onExit);
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    process.stderr.write(`[${label}] the run did not finish within ${Math.round(timeoutMs / 1000)} s; killing it and everything it started\n`);
    if (isWindows) spawnSync('taskkill', ['/pid', String(group), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    else signalGroup(group, 'SIGKILL');
  }, timeoutMs);

  const { code, signal } = await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', (exitCode, exitSignal) => resolve({ code: exitCode, signal: exitSignal }));
  });
  clearTimeout(timer);

  // What is still in the run's group belongs to this run: stop it, and say so. A process
  // that is already exiting gets one second first.
  for (let waited = 0; waited < 1000 && !isWindows && processGroupMembers(group).length; waited += 100) await sleep(100);
  const leftProcesses = processGroupMembers(group);
  if (leftProcesses.length) {
    signalGroup(group, 'SIGTERM');
    for (let waited = 0; waited < 3000 && processGroupMembers(group).length; waited += 100) await sleep(100);
    signalGroup(group, 'SIGKILL');
  }
  for (const [name, handler] of handlers) process.off(name, handler);
  process.off('exit', onExit);

  const leftFolders = fs.readdirSync(scope).filter((name) => !name.startsWith('._') && name !== '.DS_Store');
  fs.rmSync(scope, { recursive: true, force: true, maxRetries: 3 });
  return { code, signal, timedOut, leftProcesses, leftFolders, scope, group };
}

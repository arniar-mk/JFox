// Runs a child so that nothing it starts can outlive it (hard rule 8: leave no process
// running).
//
// The child becomes the leader of a process group of its own (POSIX: a new session, the
// `detached` option). Everything it starts stays in that group unless it creates a group
// of its own, so the group can be signalled as one, and its members can still be found
// after the child itself has gone and they have been handed to launchd/init.
//
//   - Stop signals (SIGINT, SIGTERM, SIGHUP) that reach this process are passed on to the
//     child's group exactly once. Ctrl-C in a terminal reaches pnpm and this process at
//     the same moment, and pnpm may pass it on a second time; a second signal is not
//     forwarded. Whatever is still running `graceMs` later is killed.
//   - Before the signal goes out, and every few seconds while the child runs, the tree
//     below the child is recorded (pid, command, group). A descendant that moved into a
//     group of its own (for example a test runner that supervises its own children the
//     same way) is therefore still found later.
//   - When the child has exited, every process left in a recorded group, and every
//     recorded descendant that is still the same program, is stopped: SIGTERM, then
//     SIGKILL. Those still there one second after the child's exit are reported as
//     `leftovers` (processes already exiting are given that second).
//   - If this process exits first (an exception, process.exit elsewhere), the group is
//     killed synchronously from the 'exit' handler.
//
// Limit: a descendant that moves into a group of its own and whose parent then exits is
// found only if it was recorded first (before a stop signal, or by the 3-second record).
// Windows has no process groups; there the tree is ended with `taskkill /T /F`.
// Standard library only.
import { spawn, spawnSync } from 'node:child_process';
import { constants } from 'node:os';

const isWindows = process.platform === 'win32';
const STOP_SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'];

/** Every process of this machine as { pid, ppid, pgid, command } (POSIX; empty on Windows). */
export function processTable() {
  if (isWindows) return [];
  const listing = spawnSync('ps', ['-axo', 'pid=,ppid=,pgid=,command='], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).stdout ?? '';
  const table = [];
  for (const line of listing.split('\n')) {
    const match = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/.exec(line);
    if (match) table.push({ pid: Number(match[1]), ppid: Number(match[2]), pgid: Number(match[3]), command: match[4] });
  }
  return table;
}

/** The processes below `rootPid` (children, grandchildren, ...), from one snapshot. */
export function descendantsOf(rootPid, table = processTable()) {
  const children = new Map();
  for (const row of table) {
    if (!children.has(row.ppid)) children.set(row.ppid, []);
    children.get(row.ppid).push(row);
  }
  const found = [];
  const queue = [...(children.get(rootPid) ?? [])];
  while (queue.length) {
    const row = queue.shift();
    found.push(row);
    queue.push(...(children.get(row.pid) ?? []));
  }
  return found;
}

/** Members of the given process groups, from one snapshot. */
export const groupMembers = (groups, table = processTable()) => table.filter((row) => groups.has(row.pgid));

export function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

const send = (target, signal) => {
  try {
    process.kill(target, signal);
    return true;
  } catch {
    return false;
  }
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Exit code for a child that ended with `code` or by `signal` (128 + signal number, as a shell reports it). */
export const exitCodeOf = (code, signal) => (code ?? (signal ? 128 + (constants.signals[signal] ?? 0) : 1));

/**
 * Starts `command args` under supervision (see the top of this file).
 *
 * Options: env, cwd, stdio (default 'inherit'), graceMs (default 10 s, or
 * $JFOX_STOP_GRACE_MS), timeoutMs (kill the whole tree after this long), label (for messages).
 * Returns { child, done }; `done` resolves to { code, signal, timedOut, leftovers }, where
 * `leftovers` lists the processes that were still running after the child had exited
 * (they have been stopped by then).
 */
export function runSupervised(command, args, { env = process.env, cwd, stdio = 'inherit', graceMs, timeoutMs, label = 'child' } = {}) {
  const grace = graceMs ?? (Number(process.env.JFOX_STOP_GRACE_MS) || 10_000);
  // Before the child starts: a signal in between would end this process alone and leave the child running.
  const handlers = STOP_SIGNALS.map((signal) => [signal, () => stop(signal)]);
  for (const [signal, handler] of handlers) process.on(signal, handler);
  const child = spawn(command, args, { env, cwd, stdio, windowsHide: true, detached: !isWindows });
  const leader = child.pid;
  /** pid -> command of every descendant seen so far; groups seen so far. */
  const seen = new Map();
  const groups = new Set(leader ? [leader] : []);
  let ownGroup;
  const record = () => {
    if (isWindows || !leader) return;
    const table = processTable();
    ownGroup ??= table.find((row) => row.pid === process.pid)?.pgid;
    for (const row of descendantsOf(leader, table)) {
      seen.set(row.pid, row.command);
      if (row.pgid !== ownGroup && row.pgid > 1) groups.add(row.pgid);
    }
  };
  /** Processes of this run that are still running: members of its groups, and descendants that are still the same program. */
  const remaining = () => {
    const table = processTable();
    return table.filter((row) => row.pid !== process.pid && row.pid !== leader && (groups.has(row.pgid) || seen.get(row.pid) === row.command));
  };
  const killTree = (signal) => {
    if (isWindows) {
      if (leader) spawnSync('taskkill', ['/pid', String(leader), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
      return;
    }
    for (const group of groups) send(-group, signal);
    for (const pid of seen.keys()) send(pid, signal);
  };

  const alive = () => child.exitCode === null && child.signalCode === null;
  let forwarded = false;
  let killTimer;
  const stop = (signal) => {
    if (forwarded || !alive()) return;
    forwarded = true;
    record();
    if (isWindows) child.kill(signal);
    else send(-leader, signal);
    killTimer = setTimeout(() => {
      if (!alive()) return;
      console.error(`[${label}] still running ${Math.round(grace / 1000)} s after ${signal}; killing it and everything it started`);
      record();
      killTree('SIGKILL');
    }, grace);
    killTimer.unref();
  };
  const onExit = () => {
    // This process is going away first: nothing it started may stay.
    killTree('SIGKILL');
  };
  process.on('exit', onExit);
  const watcher = setInterval(record, 3000);
  watcher.unref();
  let timedOut = false;
  let deadline;
  if (timeoutMs) {
    deadline = setTimeout(() => {
      timedOut = true;
      console.error(`[${label}] did not finish within ${Math.round(timeoutMs / 1000)} s; killing it and everything it started`);
      record();
      killTree('SIGKILL');
    }, timeoutMs);
    deadline.unref();
  }

  const done = new Promise((resolve, reject) => {
    child.once('error', (error) => {
      cleanup();
      reject(error);
    });
    child.once('exit', async (code, signal) => {
      clearInterval(watcher);
      clearTimeout(killTimer);
      clearTimeout(deadline);
      let leftovers = [];
      if (!isWindows) {
        // Members that are already on their way out (they got the same stop signal, or
        // their parent has just closed them) get a moment before they count as left behind.
        for (let waited = 0; waited < 1000 && remaining().length; waited += 100) await sleep(100);
        leftovers = remaining();
        if (leftovers.length) {
          for (const row of leftovers) send(row.pid, 'SIGTERM');
          for (let waited = 0; waited < 2000 && remaining().length; waited += 100) await sleep(100);
          for (const row of remaining()) send(row.pid, 'SIGKILL');
        }
      } else {
        killTree('SIGKILL');
      }
      cleanup();
      resolve({ code, signal, timedOut, leftovers });
    });
  });
  function cleanup() {
    for (const [signal, handler] of handlers) process.off(signal, handler);
    process.off('exit', onExit);
  }
  return { child, done };
}

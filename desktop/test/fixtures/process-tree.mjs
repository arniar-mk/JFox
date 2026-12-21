// Fixture for test/electron-node.test.mjs, run through scripts/electron-node.mjs.
//
//   node scripts/electron-node.mjs test/fixtures/process-tree.mjs <pid file> <mode>
//
// It starts two idle children: one in its own process group (as a script supervising its
// own children does) and one that simply inherits this group. It writes the pids to
// <pid file> and then, by mode:
//   wait         stays alive until a signal ends it
//   ignore-term  stays alive and ignores SIGTERM (only SIGKILL ends it)
//   exit         exits at once with code 3, leaving both children behind
//   exit0        the same with code 0
//   clean        stops its children itself and exits with code 0
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const [pidFile, mode] = process.argv.slice(2);
const idle = ['-e', 'setInterval(() => {}, 1000)'];
const sameGroup = spawn(process.execPath, idle, { stdio: 'ignore' });
const ownGroup = spawn(process.execPath, idle, { stdio: 'ignore', detached: true });
writeFileSync(pidFile, JSON.stringify({ script: process.pid, sameGroup: sameGroup.pid, ownGroup: ownGroup.pid }));

if (mode === 'exit') process.exit(3);
if (mode === 'exit0') process.exit(0);
if (mode === 'clean') {
  sameGroup.kill('SIGKILL');
  ownGroup.kill('SIGKILL');
  await Promise.all([sameGroup, ownGroup].map((child) => new Promise((resolve) => child.once('exit', resolve))));
  process.exit(0);
}
if (mode === 'ignore-term') process.on('SIGTERM', () => {});
setInterval(() => {}, 1000);

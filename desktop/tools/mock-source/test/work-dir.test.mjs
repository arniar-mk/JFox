// Leftover checks see only their own run (review findings of 2026-12-14): a mock or a
// core running elsewhere on the machine must neither fail a test run nor hide its
// leftovers, and the folder of a mock that was killed must not fail every later run.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { defaultWorkDir, removeStaleFolders, startMockSource } from '../src/index.mjs';
import { processGroupMembers, runTestsScoped } from '../src/test-run.mjs';

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'jfox-mock-workdir-'));
const started = [];
after(() => {
  // Only processes that are still this test's own idle children (an ended pid may belong to another program by now).
  const listing = spawnSync('ps', ['-axo', 'pid=,command='], { encoding: 'utf8' }).stdout ?? '';
  const ours = new Set(listing.split('\n').filter((line) => line.includes('setInterval(() => {}, 1000)')).map((line) => Number(line.trim().split(/\s+/)[0])));
  for (const pid of started) {
    if (!ours.has(pid)) continue;
    try {
      process.kill(pid, 'SIGKILL');
    } catch {}
  }
  fs.rmSync(scratch, { recursive: true, force: true });
});

/** Resolves once `pid` no longer exists; fails after 3 s. */
async function gone(pid) {
  for (let waited = 0; waited < 3000; waited += 100) {
    try {
      process.kill(pid, 0);
    } catch {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.fail('process ' + pid + ' is still running');
}

/** The pid of a process that has already exited. */
function deadPid() {
  const result = spawnSync(process.execPath, ['-e', 'console.log(process.pid)'], { encoding: 'utf8' });
  return Number(result.stdout.trim());
}

describe('work folders of processes that no longer exist', () => {
  test('removeStaleFolders removes only <prefix>-<pid> entries whose process is gone', () => {
    const dir = fs.mkdtempSync(path.join(scratch, 'stale-'));
    const dead = deadPid();
    const names = [`run-${dead}-aa`, `run-${dead}`, `run-${process.pid}-own`, `run-${process.ppid}-parent`, `scope-${dead}-bb`, 'export-test-1', 'notes'];
    for (const name of names) fs.mkdirSync(path.join(dir, name));
    assert.deepEqual(removeStaleFolders(dir, 'run').sort(), [`run-${dead}`, `run-${dead}-aa`].sort());
    assert.deepEqual(fs.readdirSync(dir).sort(), [`run-${process.pid}-own`, `run-${process.ppid}-parent`, `scope-${dead}-bb`, 'export-test-1', 'notes'].sort());
    assert.deepEqual(removeStaleFolders(path.join(dir, 'missing'), 'run'), []);
  });

  test('a new mock removes the run folder that a killed mock left behind', async () => {
    const dir = fs.mkdtempSync(path.join(scratch, 'mock-'));
    const stale = path.join(dir, `run-${deadPid()}-killed`);
    fs.mkdirSync(stale);
    fs.writeFileSync(path.join(stale, 'ca-cert.pem'), 'old');
    const mock = await startMockSource({ workDir: dir });
    try {
      assert.equal(fs.existsSync(stale), false);
      assert.ok(mock.caCertPath.startsWith(dir + path.sep));
    } finally {
      await mock.close();
    }
    assert.deepEqual(fs.readdirSync(dir), []);
  });

  test('without an explicit workDir a mock uses $JFOX_MOCK_WORK_DIR (a test run\'s own folder)', async () => {
    const dir = fs.mkdtempSync(path.join(scratch, 'env-'));
    const before = process.env.JFOX_MOCK_WORK_DIR;
    process.env.JFOX_MOCK_WORK_DIR = dir;
    try {
      assert.equal(defaultWorkDir(), dir);
      const mock = await startMockSource();
      assert.ok(mock.caCertPath.startsWith(dir + path.sep), mock.caCertPath);
      await mock.close();
    } finally {
      if (before === undefined) delete process.env.JFOX_MOCK_WORK_DIR;
      else process.env.JFOX_MOCK_WORK_DIR = before;
    }
  });
});

describe('a scoped test run', { skip: process.platform === 'win32' ? 'process groups are POSIX' : false }, () => {
  test('reports only its own leftovers: a foreign mock folder and a foreign process are not counted', async () => {
    // Somebody else's mock: a run folder of a living process and a process outside the run.
    const foreignFolder = path.join(defaultWorkDir(), `run-${process.pid}-foreign-${Date.now()}`);
    fs.mkdirSync(foreignFolder, { recursive: true });
    const foreign = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
    started.push(foreign.pid);
    try {
      const clean = await runTestsScoped(process.execPath, ['-e', 'process.exit(0)'], { timeoutMs: 30_000 });
      assert.deepEqual([clean.code, clean.leftFolders, clean.leftProcesses], [0, [], []]);
      assert.equal(fs.existsSync(clean.scope), false, 'the scope folder is removed');
      assert.equal(fs.existsSync(foreignFolder), true, 'another mock\'s folder is left alone');
      assert.ok(foreign.exitCode === null, 'another process is left alone');
    } finally {
      foreign.kill('SIGKILL');
      fs.rmSync(foreignFolder, { recursive: true, force: true });
    }
  });

  test('a run that leaves a process and a folder is told so, and the process is stopped', async () => {
    const script = [
      "const fs = require('node:fs'); const path = require('node:path'); const { spawn } = require('node:child_process');",
      "fs.mkdirSync(path.join(process.env.JFOX_MOCK_WORK_DIR, 'run-' + process.pid + '-forgotten'));",
      "const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });",
      "console.log('LEFT ' + child.pid); process.exit(0);",
    ].join('\n');
    const run = await runTestsScoped(process.execPath, ['-e', script], { timeoutMs: 30_000 });
    assert.equal(run.code, 0);
    assert.equal(run.leftFolders.length, 1);
    assert.match(run.leftFolders[0], /-forgotten$/);
    assert.equal(run.leftProcesses.length, 1);
    started.push(run.leftProcesses[0].pid);
    assert.match(run.leftProcesses[0].command, /setInterval/);
    await gone(run.leftProcesses[0].pid);
  });

  test('the time limit ends the whole group, not only the direct child', async () => {
    const script = "require('node:child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' }); setInterval(() => {}, 1000);";
    const run = await runTestsScoped(process.execPath, ['-e', script], { timeoutMs: 1500, label: 'time-limit test' });
    assert.equal(run.timedOut, true);
    assert.equal(run.signal, 'SIGKILL');
    for (const row of run.leftProcesses) started.push(row.pid);
    for (const row of run.leftProcesses) await gone(row.pid);
    assert.deepEqual(processGroupMembers(run.group), []);
  });
});

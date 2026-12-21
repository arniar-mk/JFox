// `pnpm core:dev --mock` (scripts/electron-node.mjs around bin/dev.mjs) stops completely
// when its wrapper alone is sent SIGTERM, as a process manager, CI job or harness does.
// Regression test for the review finding of 2026-12-14: the Electron child, its plugin
// runner, the mock's ports and its run folder outlived the wrapper.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { after, describe, test } from 'node:test';
import { desktopRoot, makeDirs, processesMentioning, runtimeLabel } from './helpers.mjs';
import { descendantsOf, isAlive } from '../../../scripts/lib/process-tree.mjs';
import { electronBinary } from '../../../scripts/electron-node.mjs';

const skip = process.platform === 'win32' ? 'process groups are POSIX' : electronBinary() ? false : 'the Electron binary is not installed';

describe(`core:dev under the Electron-as-Node wrapper (${runtimeLabel})`, { skip }, () => {
  const dirs = makeDirs('core-dev');
  let wrapper;
  after(() => {
    if (wrapper && wrapper.exitCode === null) wrapper.kill('SIGKILL');
    dirs.remove();
  });

  test('SIGTERM to the wrapper stops the core, the mock and every process they started; exit code 0', async () => {
    wrapper = spawn(process.execPath, ['scripts/electron-node.mjs', 'packages/core/bin/dev.mjs', '--mock', '--data', dirs.root], { cwd: desktopRoot, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    wrapper.stdout.on('data', (chunk) => (output += chunk));
    wrapper.stderr.on('data', (chunk) => (output += chunk));
    const exited = new Promise((resolve) => wrapper.once('exit', (code, signal) => resolve({ code, signal })));
    const deadline = Date.now() + 60_000;
    while (!output.includes('Ctrl-C stops it.')) {
      if (Date.now() > deadline || wrapper.exitCode !== null) assert.fail('core:dev did not start:\n' + output);
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    const origin = /JFox core listening on (http:\/\/127\.0\.0\.1:\d+)/.exec(output)?.[1];
    assert.ok(origin, output);
    assert.match(output, /WARNING\s+development tool: no gate cookie/);
    assert.equal((await (await fetch(origin + '/health')).json()).ok, true);
    // The tree below the wrapper: the Electron child running dev.mjs (the mock runs inside it).
    const tree = descendantsOf(wrapper.pid);
    assert.ok(tree.some((row) => row.command.includes('packages/core/bin/dev.mjs')), JSON.stringify(tree));

    wrapper.kill('SIGTERM');
    const { code, signal } = await exited;
    assert.deepEqual({ code, signal }, { code: 0, signal: null }, output);
    for (const row of tree) assert.equal(isAlive(row.pid), false, 'still running: ' + row.pid + ' ' + row.command);
    await assert.rejects(fetch(origin + '/health'), 'the port is closed');
    assert.deepEqual(processesMentioning(dirs.root), []);
    assert.doesNotMatch(output, /stopped \d+ process\(es\)/, 'dev.mjs stopped everything itself; the wrapper had nothing to clean up');
  });
});

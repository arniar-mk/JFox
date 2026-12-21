// A core that is killed without warning (the app crashes, the user force-quits): no
// plugin runner may stay behind, and the next start must find the volume intact.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { VolumeKey } from '@hentai-park/api/data-key';
import { apiClient, createCore, makeDirs, mockRequests, processesMentioning, routeP, runtimeLabel, sleep, startMock } from './helpers.mjs';

describe(`a core killed without warning (${runtimeLabel})`, { skip: process.platform === 'win32' ? 'uses SIGKILL and ps' : false }, () => {
  let mock, dirs, child, core;
  let output = '';

  before(async () => {
    mock = await startMock();
    dirs = makeDirs('crash');
  });
  after(async () => {
    child?.kill('SIGKILL');
    await core?.close();
    await mock?.close();
    // Whatever the outcome of the tests, nothing of this test stays running.
    for (const line of processesMentioning(dirs.root)) process.kill(Number(line.trim().split(/\s+/)[0]), 'SIGKILL');
    dirs.remove();
  });

  test('the killed process leaves no plugin runner behind', async () => {
    const config = { dataDir: dirs.dataDir, keyDir: dirs.keyDir, proxyUrl: mock.proxyUrl, caCertPem: mock.caCertPem, repositoryUrl: mock.repositoryUrl };
    // The same binary as this process: under Electron-as-Node, ELECTRON_RUN_AS_NODE is inherited.
    child = spawn(process.execPath, [fileURLToPath(new URL('./fixtures/crash-child.mjs', import.meta.url))], {
      env: { ...process.env, JFOX_CRASH_CHILD: JSON.stringify(config) },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    child.stdout.on('data', (chunk) => (output += chunk));
    child.stderr.on('data', (chunk) => (output += chunk));
    const exited = new Promise((resolve) => child.once('exit', (code, signal) => resolve({ code, signal })));
    const deadline = Date.now() + 30_000;
    while (!output.includes('READY ') && child.exitCode === null && Date.now() < deadline) await sleep(50);
    assert.match(output, /READY \{"items":5,"challenge":409\}/, output.slice(-2000));
    const runners = processesMentioning(dirs.root);
    assert.ok(runners.length >= 1, 'a plugin runner is alive while the core runs');

    child.kill('SIGKILL');
    assert.deepEqual(await exited, { code: null, signal: 'SIGKILL' });
    // The runner reads its orders from a pipe; when the other end is gone it exits by itself.
    const gone = Date.now() + 5_000;
    while (processesMentioning(dirs.root).length && Date.now() < gone) await sleep(50);
    assert.deepEqual(processesMentioning(dirs.root), [], 'a plugin runner outlived the core');
  });

  test('the next start finds the volume intact: registry, installed script, sealed cookie; and the source works', async () => {
    assert.ok(fs.existsSync(path.join(dirs.dataDir, 'web.sqlite-wal')), 'the database was not closed cleanly');
    core = await createCore({ dataDir: dirs.dataDir, keyDir: dirs.keyDir, network: routeP(mock) });
    const api = apiClient((await core.listen()).origin);
    const list = (await api.get('/api/v1/sources')).json.items;
    assert.deepEqual(list.map((item) => [item.source, item.version, item.enabled]), [['jfoxmock', '0.0.1', true]]);
    assert.deepEqual(core.host.journal.pending(), [], 'no installation is left half-done');
    const repositoryRequests = (await mockRequests(mock, '&host=repo.jfox-mock.test')).length;
    const feed = await api.get('/api/v1/works?source=jfoxmock&feed=latest');
    assert.deepEqual(feed.json.items.map((item) => item.workCode), ['MOCK-101', 'MOCK-102', 'MOCK-103', 'MOCK-104', 'MOCK-105']);
    assert.equal((await mockRequests(mock, '&host=repo.jfox-mock.test')).length, repositoryRequests, 'nothing is downloaded again');
    const key = new VolumeKey(fs.readFileSync(path.join(dirs.keyDir, 'instance.key')));
    const state = JSON.parse(key.open('host:jfoxmock', fs.readFileSync(path.join(core.paths.privateState, 'jfoxmock.json'), 'utf8')));
    assert.ok(state.cookies.cookies.some((entry) => entry.key === 'mock_vid'), 'the cookie the site set before the kill is still there');
    assert.deepEqual((await mock.control('GET', '/summary')).refusedByRouter, []);
  });
});

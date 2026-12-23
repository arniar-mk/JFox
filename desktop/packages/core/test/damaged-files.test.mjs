// Files of the data directory that are missing, altered or cut short. What belongs to one
// source costs that source and nothing else (src/plugin-files.ts, src/prepare-volume.ts);
// what the core cannot do without is named and left as it is.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { after, afterEach, before, describe, test } from 'node:test';
import { apiClient, CoreVolumeError, createCore, installFromRepository, makeDirs, routeP, runtimeLabel, startMock } from './helpers.mjs';

const VIDEO = 'jfoxmock';
const METADATA = 'jfoxmock-meta';

describe(`damaged files (${runtimeLabel})`, () => {
  let mock, installed, dirs, core, api;
  const start = async () => {
    core = await createCore({ dataDir: dirs.dataDir, keyDir: dirs.keyDir, network: routeP(mock) });
    // The volume remembers the request keys of its installations, so a restart needs new ones.
    api = { ...apiClient((await core.listen()).origin), key: () => randomUUID() };
  };
  const stop = async () => {
    await core?.close();
    core = undefined;
  };
  const inData = (...names) => path.join(dirs.dataDir, ...names);
  const read = (...names) => JSON.parse(fs.readFileSync(inData(...names), 'utf8'));
  const pluginOf = (source) => inData('plugins', read('source-registry.json').records.find((record) => record.source === source).packagePath);
  const list = () => api.get(`/api/v1/works?source=${VIDEO}&feed=latest&limit=3`);
  const cutShort = (file) => fs.truncateSync(file, Math.floor(fs.statSync(file).size / 2));

  // One volume with two installed sources; every test damages a copy of it.
  before(async () => {
    mock = await startMock();
    installed = dirs = makeDirs('installed');
    await start();
    for (const source of [VIDEO, METADATA]) await installFromRepository(api, mock, source);
    assert.equal((await list()).status, 200);
    await stop();
  });
  after(async () => {
    installed?.remove();
    await mock?.close();
  });
  afterEach(async () => {
    await stop();
    if (dirs !== installed) dirs.remove();
  });
  const copy = () => {
    dirs = makeDirs('damaged');
    fs.cpSync(installed.root, dirs.root, { recursive: true });
  };

  for (const [what, damage] of [
    ['missing', (file) => fs.rmSync(file)],
    ['cut short', cutShort],
  ]) {
    test(`a source whose file is ${what} is listed, fails alone, and works once it is installed again`, async () => {
      copy();
      damage(pluginOf(VIDEO));
      await start();
      assert.deepEqual(core.sourcesWithoutFile, [VIDEO]);
      assert.deepEqual(core.host.registry.list().map(({ source, version, enabled }) => [source, version, enabled]), [[VIDEO, '0.0.1', true], [METADATA, '0.0.1', true]]);
      assert.notEqual((await list()).status, 200);
      const search = await api.post('/api/v1/search', { query: 'MOCK-101', source: METADATA, scope: 'metadata', limit: 3 });
      assert.equal(search.status, 200, search.text);

      await installFromRepository(api, mock, VIDEO);
      assert.equal((await list()).status, 200);
      await stop();
      await start();
      assert.deepEqual(core.sourcesWithoutFile, []);
      assert.equal((await list()).status, 200);
    });
  }

  test('an altered file never runs, is kept, and the right one is used again when it is back', async () => {
    copy();
    const file = pluginOf(VIDEO);
    const right = fs.readFileSync(file, 'utf8');
    const altered = right.replaceAll('row.title', '"Altered"');
    assert.notEqual(altered, right);
    fs.writeFileSync(file, altered);
    await start();
    assert.notEqual((await list()).status, 200);
    assert.equal(fs.readFileSync(file + '.damaged', 'utf8'), altered);
    await stop();

    fs.writeFileSync(file, right);
    await start();
    assert.deepEqual(core.sourcesWithoutFile, []);
    const again = await list();
    assert.equal(again.status, 200, again.text);
    assert.ok(again.json.items.every(({ title }) => title !== 'Altered'), again.text);
  });

  test('neither a removed source, an earlier version nor an interrupted installation needs its file', async () => {
    copy();
    const registry = read('source-registry.json');
    const [record] = registry.records.splice(0, 1);
    registry.history = [[METADATA, [registry.records[0]]]];
    fs.writeFileSync(inData('source-registry.json'), JSON.stringify(registry));
    const journal = read('source-installations.json');
    journal.push({ ...journal[0], id: 'interrupted', status: 'prepared', from: record.version, previous: record });
    fs.writeFileSync(inData('source-installations.json'), JSON.stringify(journal));
    fs.rmSync(inData('plugins'), { recursive: true });
    await start();
    // The interrupted installation is rolled back to the version before it.
    assert.deepEqual([...core.sourcesWithoutFile].sort(), [VIDEO, METADATA]);
  });

  test('a source whose cookies and settings cannot be read starts afresh', async () => {
    copy();
    const file = inData('private', VIDEO + '.json');
    cutShort(file);
    const damaged = fs.readFileSync(file, 'utf8');
    await start();
    assert.equal((await list()).status, 200);
    assert.equal(fs.readFileSync(file + '.damaged', 'utf8'), damaged);
  });

  for (const name of ['web.sqlite', 'source-registry.json', 'source-installations.json']) {
    test(`${name} cut short stops the start, is named and stays as it is`, async () => {
      copy();
      cutShort(inData(name));
      const damaged = fs.readFileSync(inData(name));
      await assert.rejects(start(), (error) => error instanceof CoreVolumeError && error.code === 'FILE_DAMAGED' && error.file === inData(name));
      assert.deepEqual(fs.readFileSync(inData(name)), damaged);
    });
  }
});

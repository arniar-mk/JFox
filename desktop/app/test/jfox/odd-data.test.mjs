// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// One entry of a source that upstream's catalogue would refuse: Home and Find show the
// others, and Sources says of the source what is true. Every kind of odd value is tried in
// packages/core/test/answers.test.mjs.
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { startMockSource } from '../../../tools/mock-source/src/index.mjs';
import { installFromMock, jfoxClient, refused } from './client.mjs';
import { removeFolder } from './files.mjs';
import { desktopRoot, startTestBackend } from './harness.mjs';

describe('one entry of a source that cannot be read as it is', () => {
  let folder, mock, running, api;
  before(async () => {
    folder = mkdtempSync(join(tmpdir(), 'jfox-odd-'));
    const pluginDir = join(folder, 'plugins');
    cpSync(join(desktopRoot, 'tools/mock-source/plugins'), pluginDir, { recursive: true });
    const file = join(pluginDir, 'jfoxmock.js');
    const plugin = readFileSync(file, 'utf8')
      // A broken line, no title (called by its code) and no id (left out).
      .replace('      title: row.title,\n', "      title: row.id === 'm102' ? 'One\\n\\t two' : row.id === 'm103' ? '' : row.title,\n")
      .replace('      id: row.id,\n', "      id: row.id === 'm104' ? null : row.id,\n")
      // After a search for "Nothing" no entry can be read any more.
      .replace("    if (!keyword) return", "    this.nothing = keyword === 'Nothing';\n    if (!keyword) return")
      .replace('data.items.map((row) => this.item(row))', "this.nothing ? [{id: 'm101', title: ''}, null] : data.items.map((row) => this.item(row))");
    writeFileSync(file, plugin);
    mock = await startMockSource({ pluginDir });
    running = await startTestBackend({ mock });
    api = jfoxClient(running.origin, running.gate);
    await installFromMock(api, mock, ['jfoxmock']);
  });
  after(async () => {
    await running?.stop();
    await mock?.close();
    await removeFolder(folder);
  });
  const find = (value) => api.post('/api/v1/jfox/titles/search', { tokens: [{ type: 'keyword', value }], kind: 'live-action', limit: 40 });
  const health = async () => {
    const [{ health: state, problem }] = (await api.get('/api/v1/jfox/sources')).json.sources;
    return [state, problem];
  };
  const names = (titles) => titles.map(({ name }) => Object.values(name)[0]);

  test('Home and Find show the others, and the entry by what can be read of it', async () => {
    const home = await api.get('/api/v1/jfox/home?kind=live-action');
    assert.equal(home.status, 200, home.text);
    const found = await find('MOCK');
    assert.equal(found.status, 200, found.text);
    for (const titles of [home.json.latest, found.json.titles]) {
      assert.deepEqual(names(titles).filter((name) => ['One two', 'MOCK-103', 'ビープ音は十秒ごとに'].includes(name)).sort(), ['MOCK-103', 'One two']);
      assert.ok(titles.length > 3, JSON.stringify(names(titles)));
    }
    assert.deepEqual(await health(), ['ok', null]);
  });

  test('an answer of which nothing can be read is a fault of the source', async () => {
    refused(await find('Nothing'), 503, 'UNAVAILABLE');
    await api.post('/api/v1/jfox/sources/jfoxmock/check');
    assert.deepEqual(await health(), ['error', 'outdated']);
  });
});

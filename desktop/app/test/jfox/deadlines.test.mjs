// Route deadlines (spec M8 2.1, 2.3): a route stops waiting for its inner calls at its
// deadline and answers with what it has; the calls still running finish in the background
// and their results are still absorbed, never added to the answer already sent. Here every
// deadline is 1 ms, so nothing is back in time. The sources are installed first by a
// backend with the usual deadlines on the same data, which is then restarted.
//
// R18's deadline (it never installs after answering) is tested on answers of the test's
// own in sources.test.mjs.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { installFromMock, jfoxClient, refused, sleep } from './client.mjs';
import { startTestBackend } from './harness.mjs';

describe('route deadlines', () => {
  let setup, t, api, jfox;
  before(async () => {
    setup = await startTestBackend();
    await installFromMock(jfoxClient(setup.origin, setup.gate), setup.mock, ['jfoxmock', 'jfoxmock-meta']);
    await setup.backend.stop();
    t = await startTestBackend({ mock: setup.mock, userData: setup.userData, jfox: { deadlines: { title: 1, search: 1, streams: 1, repository: 1 } } });
    api = jfoxClient(t.origin, t.gate);
    jfox = t.backend.jfox;
  });
  after(async () => {
    await t?.stop();
    await setup?.stop();
  });

  /** Waits until `check()` holds (the background calls finishing). */
  const settled = async (check) => {
    for (let waited = 0; waited < 10_000; waited += 50) {
      if (check()) return;
      await sleep(50);
    }
    assert.fail('the background calls did not finish');
  };

  test('R17 answers by its deadline as unreachable; the inspection that finishes afterwards was shown to nobody, so nothing can be installed from it', async () => {
    const address = t.mock.repositoryUrl;
    assert.deepEqual((await api.post('/api/v1/jfox/repositories/inspect', { address })).json, { status: 'problem', problem: 'unreachable', requires: null });
    // It goes on in the background: its candidates are kept for the next try...
    await settled(() => jfox.candidates.has(address + '\njfoxmock-min015'));
    await sleep(200);
    // ...but it is not an inspection R18 installs from.
    assert.equal(jfox.inspections.has(address), false);
    refused(await api.post('/api/v1/jfox/repositories/install', { address, ids: ['jfoxmock-min015'] }), 409, 'CONFLICT');
    await sleep(200);
    assert.deepEqual([...jfox.sources().keys()].sort(), ['jfoxmock', 'jfoxmock-meta'], 'nothing was installed');
  });

  test('R6: a lookup not back in time is a failure (nothing is known of the code); what it finds is filed afterwards', async () => {
    refused(await api.get('/api/v1/jfox/titles/MOCK-106'), 503, 'UNAVAILABLE');
    await settled(() => jfox.titles.resolve('MOCK-106') !== undefined);
  });

  test('R7: words not back in time stay uncached and the index answers; the titles they found are filed afterwards', async () => {
    const answer = await api.post('/api/v1/jfox/titles/search', { tokens: [{ type: 'keyword', value: '六十秒' }] });
    refused(answer, 503, 'UNAVAILABLE');
    await settled(() => jfox.titles.resolve('MOCK-105') !== undefined);
    assert.equal([...jfox.words.keys()].some((key) => key.endsWith('\n六十秒')), false, 'a word that came back late is not cached');
    // Now the index knows it.
    const known = await api.post('/api/v1/jfox/titles/search', { tokens: [{ type: 'keyword', value: '六十秒の物語' }] });
    assert.deepEqual(known.json.titles.map((title) => title.id), ['MOCK-105']);
  });

  test('R8: works not back in time count as failed; their chapters are stored afterwards', async () => {
    jfox.titles.absorb([{ source: 'jfoxmock', workId: 'm103', title: 'フレーム番号の旅', workCode: 'MOCK-103', mediaKind: 'video' }], 1);
    refused(await api.get('/api/v1/jfox/titles/MOCK-103/streams'), 503, 'UNAVAILABLE');
    await settled(() => jfox.titles.work('jfoxmock', 'm103')?.chapterId === '_');
  });
});

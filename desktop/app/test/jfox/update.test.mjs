// R34-R36: a newer version of the app, the daily check, and the pages that may open outside.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { projectAddress, RELEASES_PAGE } from '../../dist/external-links.js';
import { newerVersion, releaseOf } from '../../dist/jfox/update.js';
import { jfoxClient, refused } from './client.mjs';
import { startTestBackend } from './harness.mjs';

const DAY = 24 * 60 * 60 * 1000;
const page = (version) => 'https://github.com/arniar-mk/JFox/releases/tag/v' + version;

describe('updates R34-R36', () => {
  let t;
  let api;
  let clock = Date.parse('2026-12-22T08:00:00Z');
  let asked = 0;
  let answer = async () => null;
  before(async () => {
    const update = { current: '0.2.0', latest: () => (asked++, answer()) };
    t = await startTestBackend({ jfox: { now: () => clock, update } });
    api = jfoxClient(t.origin, t.gate);
  });
  after(() => t?.stop());

  test('R34 asks nobody; R35 asks, keeps what it found and says so on the event stream', async () => {
    const initial = await api.get('/api/v1/jfox/update');
    assert.deepEqual(initial.json, { current: '0.2.0', latest: null, checkedAt: null, automatic: true });
    assert.equal(asked, 0);

    // No release yet, then the version running, then a newer one: only the last is news.
    const topics = [];
    const stop = t.backend.jfox.events.listen((topic) => topics.push(topic));
    for (const version of [null, '0.2.0', '0.1.9']) {
      answer = async () => version && { version, url: page(version), publishedAt: null };
      const checked = await api.post('/api/v1/jfox/update/check');
      assert.equal(checked.json.latest, null);
      assert.equal(checked.json.checkedAt, new Date(clock).toISOString());
    }
    assert.deepEqual(topics, []);
    answer = async () => ({ version: '0.10.0', url: page('0.10.0'), publishedAt: '2026-12-21T00:00:00.000Z' });
    const found = await api.post('/api/v1/jfox/update/check');
    assert.deepEqual(found.json.latest, { version: '0.10.0', url: page('0.10.0'), publishedAt: '2026-12-21T00:00:00.000Z' });
    assert.deepEqual(topics, ['update']);
    stop();
    assert.deepEqual((await api.get('/api/v1/jfox/update')).json, found.json);
  });

  test('R35 answers 503 when nobody could be asked, and what was known stays', async () => {
    answer = async () => {
      throw new Error('offline');
    };
    refused(await api.post('/api/v1/jfox/update/check'), 503, 'UNAVAILABLE');
    assert.equal((await api.get('/api/v1/jfox/update')).json.latest.version, '0.10.0');
  });

  test('the daily check waits a day, and asks nobody while it is switched off', async () => {
    const { update } = t.backend.jfox;
    answer = async () => null;
    asked = 0;
    await update.checkIfDue();
    clock += DAY - 1;
    await update.checkIfDue();
    assert.equal(asked, 0);

    refused(await api.post('/api/v1/jfox/update/automatic', { automatic: 'no' }), 400, 'BAD_REQUEST');
    assert.equal((await api.post('/api/v1/jfox/update/automatic', { automatic: false })).json.automatic, false);
    clock += 1;
    await update.checkIfDue();
    assert.equal(asked, 0);

    assert.equal((await api.post('/api/v1/jfox/update/automatic', { automatic: true })).json.automatic, true);
    await update.checkIfDue();
    await update.checkIfDue();
    assert.equal(asked, 1);
  });

  test('a release is offered only when it is one: not a draft, not a pre-release, a version x.y.z, a page of the project', () => {
    const release = { tag_name: 'v0.3.0', html_url: page('0.3.0'), published_at: '2026-12-22T10:00:00Z', draft: false, prerelease: false };
    assert.deepEqual(releaseOf(release), { version: '0.3.0', url: page('0.3.0'), publishedAt: '2026-12-22T10:00:00.000Z' });
    assert.equal(releaseOf({ ...release, html_url: 'https://elsewhere.example/v0.3.0' }).url, RELEASES_PAGE);
    for (const bad of [null, [], {}, { ...release, draft: true }, { ...release, prerelease: true }, { ...release, tag_name: 'nightly' }, { ...release, tag_name: 'v1.2' }]) assert.equal(releaseOf(bad), null);
    assert.equal(newerVersion('0.10.0', '0.9.9'), true);
    assert.equal(newerVersion('0.9.9', '0.10.0'), false);
    assert.equal(newerVersion('1.0.0', '1.0.0'), false);
  });

  test("only pages of JFox's own repository open in the system browser", () => {
    for (const good of ['https://github.com/arniar-mk/JFox', page('0.3.0'), RELEASES_PAGE]) assert.equal(projectAddress(good), good);
    for (const bad of [
      'http://github.com/arniar-mk/JFox',
      'https://github.com/arniar-mk/JFox-other',
      'https://github.com/arniar-mk/JFox/../../else/where',
      'https://github.com.example/arniar-mk/JFox',
      'https://user@github.com/arniar-mk/JFox',
      'https://github.com:444/arniar-mk/JFox',
      'file:///Applications',
      'javascript:alert(1)',
      '',
    ]) {
      assert.equal(projectAddress(bad), null, bad);
    }
  });
});

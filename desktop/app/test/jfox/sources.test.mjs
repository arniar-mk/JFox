// Sources and repositories (R12-R18, spec M8 5) against the mock repository on route P,
// and the verdict rules of an inspection on answers of the test's own. The backend runs
// with the debug page's routes on (a development build), so that a browser-mode plugin
// can be installed through upstream's own source routes, as the debug page does.
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { appendFile } from 'node:fs/promises';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { derive } from '../../dist/jfox/permissions.js';
import { inspectRepository, installPlugins, Problem } from '../../dist/jfox/repositories.js';
import { installFromMock, jfoxClient, lastSeq, mockRequests, refused } from './client.mjs';
import { startTestBackend } from './harness.mjs';

const plugin = (check, id) => check.repository.plugins.find((item) => item.id === id);

describe('sources and repositories (R12-R18)', () => {
  let t, api, jfox;
  let offset = 0;
  const inner = () => t.backend.hooks.innerCalls();
  const topics = [];
  const versions = async () => Object.fromEntries((await api.get('/api/v1/jfox/sources')).json.sources.map((source) => [source.id, source.version]));

  before(async () => {
    t = await startTestBackend({ debug: true, jfox: { now: () => Date.now() + offset } });
    api = jfoxClient(t.origin, t.gate);
    jfox = t.backend.jfox;
    jfox.events.listen((topic) => topics.push(topic));
  });
  after(() => t?.stop());

  test('R12: a fresh data directory lists no source', async () => {
    const answer = await api.get('/api/v1/jfox/sources');
    assert.deepEqual([answer.status, answer.json, answer.headers.get('cache-control')], [200, { sources: [] }, 'no-store']);
  });

  test('R17: the mock repository at stage 1, every plugin previewed: states, roles, hosts and permissions (derive)', async () => {
    const calls = inner();
    const since = await lastSeq(t.mock);
    const answer = await api.post('/api/v1/jfox/repositories/inspect', { address: t.mock.repositoryUrl });
    assert.equal(answer.status, 200);
    const check = answer.json;
    assert.equal(check.status, 'ok');
    assert.equal(check.repository.address, t.mock.repositoryUrl);
    const rows = Object.fromEntries(check.repository.plugins.map((item) => [item.id, [item.state, item.role, item.hosts, item.permissions, item.rejection]]));
    assert.deepEqual(rows, {
      jfoxmock: ['new', 'video', ['cdn.jfox-mock.test', 'cdn2.jfox-mock.test', 'site.jfox-mock.test'], ['verification'], null],
      'jfoxmock-browser': ['new', 'video', ['cdn.jfox-mock.test', 'img.jfox-mock.test', 'site.jfox-mock.test'], ['browser', 'verification'], null],
      'jfoxmock-gate': ['new', 'video', ['login.jfox-mock.test', 'site.jfox-mock.test'], ['browser', 'verification', 'session'], null],
      'jfoxmock-meta': ['new', 'metadata', ['site.jfox-mock.test'], [], null],
      'jfoxmock-min015': ['new', 'video', ['site.jfox-mock.test'], [], null],
      'jfoxmock-future': ['incompatible', 'video', [], [], null],
      'jfoxmock-badsha': ['rejected', 'video', [], [], 'checks'],
    });
    assert.deepEqual(check.repository.plugins.map((item) => item.id), ['jfoxmock', 'jfoxmock-browser', 'jfoxmock-gate', 'jfoxmock-meta', 'jfoxmock-min015', 'jfoxmock-future', 'jfoxmock-badsha'], 'index order');
    const mock = plugin(check, 'jfoxmock');
    assert.deepEqual([mock.name, mock.version, mock.provides, mock.requires, mock.current, mock.added], ['JFox Mock', '0.0.1', ['streams', 'cast', 'series'], null, null, null]);
    assert.deepEqual(plugin(check, 'jfoxmock-meta').provides, ['codes', 'cast', 'series', 'stills']);
    assert.deepEqual(plugin(check, 'jfoxmock-min015').provides, []);
    assert.deepEqual(plugin(check, 'jfoxmock-future').requires, null);
    // 1 repository + 1 source list + 6 previews (future is judged by its index entry).
    assert.equal(inner() - calls, 8);
    const contacted = new Set((await mockRequests(t.mock, since)).map((row) => row.host));
    assert.deepEqual([...contacted], ['repo.jfox-mock.test'], 'nothing reaches a site: the scripts are inspected, never run');
  });

  test('R17: six inspections in a row within a minute still preview every entry (live candidates are reused)', async () => {
    const first = (await api.post('/api/v1/jfox/repositories/inspect', { address: t.mock.repositoryUrl })).json;
    for (let round = 0; round < 6; round++) {
      const calls = inner();
      const again = (await api.post('/api/v1/jfox/repositories/inspect', { address: t.mock.repositoryUrl })).json;
      assert.deepEqual(again, first, 'round ' + round);
      assert.equal(inner() - calls, 3, 'the index, the source list, and only badsha previewed again');
    }
  });

  test('R17: addresses that are not https without port or fragment are refused; what cannot be read is a problem', async () => {
    for (const address of ['not an address', 'http://repo.jfox-mock.test/index.json', 'https://repo.jfox-mock.test:8443/index.json', 'https://repo.jfox-mock.test/index.json#x', 'https://user:pw@repo.jfox-mock.test/index.json', 'https://repo.jfox-mock.test/' + 'x'.repeat(2048), 42]) {
      refused(await api.post('/api/v1/jfox/repositories/inspect', { address }), 400, 'BAD_REQUEST');
    }
    const problem = async (address) => (await api.post('/api/v1/jfox/repositories/inspect', { address })).json;
    assert.deepEqual(await problem('https://unknown.jfox-mock.test/index.json'), { status: 'problem', problem: 'unreachable', requires: null });
    assert.deepEqual(await problem('https://repo.jfox-mock.test/no-such-index.json'), { status: 'problem', problem: 'unreachable', requires: null });
    assert.deepEqual(await problem('https://repo.jfox-mock.test/plugins/jfoxmock-0.0.1.js'), { status: 'problem', problem: 'unreadable', requires: null });
  });

  test('R18: all or nothing before anything is installed: unknown, incompatible, rejected and browser plugins are refused', async () => {
    const address = t.mock.repositoryUrl;
    for (const ids of [['jfoxmock', 'jfoxmock-future'], ['jfoxmock-badsha'], ['jfoxmock-browser'], ['jfoxmock-gate'], ['no-such-plugin']]) {
      refused(await api.post('/api/v1/jfox/repositories/install', { address, ids }), 409, 'CONFLICT');
    }
    refused(await api.post('/api/v1/jfox/repositories/install', { address: 'https://repo.jfox-mock.test/never-inspected.json', ids: ['jfoxmock'] }), 409, 'CONFLICT');
    for (const ids of [[], ['jfoxmock', 'jfoxmock'], 'jfoxmock', Array.from({ length: 17 }, (_, n) => 'p' + n)]) {
      refused(await api.post('/api/v1/jfox/repositories/install', { address, ids }), 400, 'BAD_REQUEST');
    }
    assert.deepEqual((await api.get('/api/v1/jfox/sources')).json.sources, []);
  });

  test('R18: installs the confirmed plugins, enabled, each checked once (spec M8 5.5); R12 maps them (spec M8 5.4); a second inspection shows them installed', async () => {
    topics.length = 0;
    const calls = inner();
    const since = await lastSeq(t.mock);
    const answer = await api.post('/api/v1/jfox/repositories/install', { address: t.mock.repositoryUrl, ids: ['jfoxmock-meta', 'jfoxmock', 'jfoxmock-min015'] });
    assert.equal(answer.status, 200);
    // Source list, three installs, two feed checks (the metadata source knows no code yet), source list.
    assert.equal(inner() - calls, 7);
    assert.ok(topics.length >= 1 && topics.every((topic) => topic === 'sources'), JSON.stringify(topics));
    // One feed page per video source with a feed; nothing invented for the metadata source.
    assert.deepEqual((await mockRequests(t.mock, since, 'site.jfox-mock.test')).map((row) => row.path), ['/api/list?page=1', '/api/list?page=1']);
    const listed = (await api.get('/api/v1/jfox/sources')).json.sources;
    assert.deepEqual(answer.json.sources, listed, 'the installed sources, in upstream\'s order');
    const checkedAt = (id) => listed.find((source) => source.id === id).checkedAt;
    for (const id of ['jfoxmock', 'jfoxmock-min015']) assert.ok(Date.parse(checkedAt(id)) > 0, id);
    assert.deepEqual(listed, [
      { id: 'jfoxmock', name: 'JFox Mock', role: 'video', enabled: true, health: 'ok', checkedAt: checkedAt('jfoxmock'), provides: ['streams', 'cast', 'series'], address: t.mock.repositoryUrl, version: '0.0.1', problem: null },
      { id: 'jfoxmock-meta', name: 'JFox Mock Info', role: 'metadata', enabled: true, health: 'unknown', checkedAt: null, provides: ['codes', 'cast', 'series', 'stills'], address: t.mock.repositoryUrl, version: '0.0.1', problem: null },
      { id: 'jfoxmock-min015', name: 'JFox Mock Min 0.15', role: 'video', enabled: true, health: 'ok', checkedAt: checkedAt('jfoxmock-min015'), provides: [], address: t.mock.repositoryUrl, version: '0.0.1', problem: null },
    ]);
    const check = (await api.post('/api/v1/jfox/repositories/inspect', { address: t.mock.repositoryUrl })).json;
    assert.deepEqual([plugin(check, 'jfoxmock').state, plugin(check, 'jfoxmock').current, plugin(check, 'jfoxmock').hosts], ['installed', '0.0.1', ['cdn.jfox-mock.test', 'cdn2.jfox-mock.test', 'site.jfox-mock.test']]);
    assert.deepEqual([plugin(check, 'jfoxmock-gate').state, check.status], ['new', 'ok']);
  });

  test('R13: enable and disable; an unknown id is 404, a body without a boolean 400', async () => {
    topics.length = 0;
    const off = await api.post('/api/v1/jfox/sources/jfoxmock-min015/enabled', { enabled: false });
    assert.deepEqual([off.status, off.json.source.id, off.json.source.enabled], [200, 'jfoxmock-min015', false]);
    assert.deepEqual(topics, ['sources']);
    assert.equal((await api.post('/api/v1/jfox/sources/jfoxmock-min015/enabled', { enabled: true })).json.source.enabled, true);
    refused(await api.post('/api/v1/jfox/sources/no-such-source/enabled', { enabled: true }), 404, 'NOT_FOUND');
    refused(await api.post('/api/v1/jfox/sources/_app/enabled', { enabled: true }), 404, 'NOT_FOUND');
    refused(await api.post('/api/v1/jfox/sources/jfoxmock/enabled', { enabled: 'yes' }), 400, 'BAD_REQUEST');
  });

  test('R14: one probe; a metadata source without a known code is checked without one; a disabled source is not asked', async () => {
    const since = await lastSeq(t.mock);
    const video = (await api.post('/api/v1/jfox/sources/jfoxmock/check', {})).json.source;
    assert.equal(video.health, 'ok');
    assert.ok(Date.parse(video.checkedAt) > 0);
    const probe = await mockRequests(t.mock, since, 'site.jfox-mock.test');
    assert.deepEqual(probe.map((row) => row.path), ['/api/list?page=1']);
    const before = await lastSeq(t.mock);
    const meta = (await api.post('/api/v1/jfox/sources/jfoxmock-meta/check', {})).json.source;
    assert.deepEqual([meta.health, meta.problem, typeof meta.checkedAt], ['unknown', null, 'string'], 'no code known: no invented query');
    assert.deepEqual(await mockRequests(t.mock, before), []);
    // With a code of its own works in the index, it searches for that code.
    await api.post('/api/v1/jfox/titles/search', { tokens: [{ type: 'code', value: 'MOCK-102' }] });
    const searched = await lastSeq(t.mock);
    assert.equal((await api.post('/api/v1/jfox/sources/jfoxmock-meta/check', {})).json.source.health, 'ok');
    assert.deepEqual((await mockRequests(t.mock, searched, 'site.jfox-mock.test')).map((row) => row.path), ['/api/search?q=MOCK-102&page=1']);
    await api.post('/api/v1/jfox/sources/jfoxmock-min015/enabled', { enabled: false });
    const quiet = await lastSeq(t.mock);
    const disabled = (await api.post('/api/v1/jfox/sources/jfoxmock-min015/check', {})).json.source;
    assert.deepEqual([disabled.enabled, disabled.health], [false, 'ok'], 'as the install\'s check left it');
    assert.deepEqual(await mockRequests(t.mock, quiet), []);
    await api.post('/api/v1/jfox/sources/jfoxmock-min015/enabled', { enabled: true });
    refused(await api.post('/api/v1/jfox/sources/no-such-source/check', {}), 404, 'NOT_FOUND');
  });

  test('health from the site\'s check: needs-verification while challengeApi is on, ok again after it; the event fires on each change', async () => {
    topics.length = 0;
    await t.mock.control('POST', '/state', { challengeApi: true });
    const blocked = (await api.post('/api/v1/jfox/sources/jfoxmock/check', {})).json.source;
    assert.deepEqual([blocked.health, blocked.problem], ['needs-verification', null]);
    assert.deepEqual(topics, ['sources']);
    // The same answer again is no change.
    await api.post('/api/v1/jfox/sources/jfoxmock/check', {});
    assert.deepEqual(topics, ['sources']);
    await t.mock.control('POST', '/state', { challengeApi: false });
    assert.equal((await api.post('/api/v1/jfox/sources/jfoxmock/check', {})).json.source.health, 'ok');
    assert.deepEqual(topics, ['sources', 'sources']);
  });

  test('R15: no verification window before M7: 422 UNSUPPORTED; an unknown id 404', async () => {
    const answer = await api.post('/api/v1/jfox/sources/jfoxmock/verify', {});
    refused(answer, 422, 'UNSUPPORTED');
    assert.equal(answer.error.details.reason, 'verification-window');
    refused(await api.post('/api/v1/jfox/sources/no-such-source/verify', {}), 404, 'NOT_FOUND');
  });

  test('a browser-mode source installed through upstream\'s routes (debug page): error / unsupported, whatever was observed', async () => {
    const preview = await api.post('/api/v1/source-packages/repository-preview', { url: t.mock.repositoryUrl, key: 'jfoxmock-browser' });
    assert.equal(preview.status, 200, preview.text);
    const installed = await api.post('/api/v1/source-packages/install', {
      source: 'jfoxmock-browser',
      candidateId: preview.json.candidateId,
      expectedSha256: preview.json.sha256,
      expectedVersion: preview.json.version,
      expectedCurrentVersion: null,
      confirmed: true,
      requestKey: 'test-browser-install',
    });
    assert.equal(installed.status, 200, installed.text);
    const listed = (await api.get('/api/v1/jfox/sources')).json.sources.find((source) => source.id === 'jfoxmock-browser');
    assert.deepEqual([listed.health, listed.problem, listed.checkedAt], ['error', 'unsupported', null]);
    const checked = (await api.post('/api/v1/jfox/sources/jfoxmock-browser/check', {})).json.source;
    assert.deepEqual([checked.health, checked.problem], ['error', 'unsupported']);
    assert.deepEqual(jfox.health.get('jfoxmock-browser'), { health: 'error', problem: 'unsupported', checkedAt: checked.checkedAt }, 'the probe answered UNSUPPORTED for a browser-mode source');
  });

  test('R16: removes a source (no body, 204); an unknown id 404', async () => {
    topics.length = 0;
    const removed = await api.send('DELETE', '/api/v1/jfox/sources/jfoxmock-browser');
    assert.equal(removed.status, 204);
    assert.equal(removed.headers.get('content-type'), null);
    assert.deepEqual(topics, ['sources']);
    assert.ok(!(await api.get('/api/v1/jfox/sources')).json.sources.some((source) => source.id === 'jfoxmock-browser'));
    assert.equal(jfox.health.get('jfoxmock-browser'), undefined);
    refused(await api.delete('/api/v1/jfox/sources/jfoxmock-browser'), 404, 'NOT_FOUND');
  });

  test('a source removed outside JFox\'s routes (the debug page calls upstream\'s): its works leave the index at the next look', async () => {
    await api.get('/api/v1/jfox/home?kind=live-action');
    const count = () => jfox.store.get("SELECT COUNT(*) AS n FROM works WHERE source = 'jfoxmock-min015'").n;
    assert.ok(count() > 0, 'min015 listed works on Home');
    const removed = await api.delete('/api/v1/sources/jfoxmock-min015', { 'content-type': 'application/json' });
    assert.equal(removed.status, 400, 'upstream wants its requestKey');
    assert.equal((await api.request('DELETE', '/api/v1/sources/jfoxmock-min015', { body: { requestKey: 'test-upstream-uninstall' } })).status, 200);
    assert.equal(count() > 0, true, 'nothing has looked yet');
    await api.get('/api/v1/jfox/sources');
    assert.equal(count(), 0);
    assert.equal((await api.post('/api/v1/jfox/titles/summaries', { ids: ['MOCK-101'] })).json.titles.length, 1);
  });

  test('stage 2: jfoxmock 0.0.2 is an update that adds exactly img.jfox-mock.test and browser; it is not installable before M6', async () => {
    await t.mock.control('POST', '/state', { repoStage: 2 });
    const check = (await api.post('/api/v1/jfox/repositories/inspect', { address: t.mock.repositoryUrl })).json;
    const update = plugin(check, 'jfoxmock');
    assert.deepEqual([update.state, update.version, update.current, update.added], ['update', '0.0.2', '0.0.1', { hosts: ['img.jfox-mock.test'], permissions: ['browser'] }]);
    assert.deepEqual(update.permissions, ['browser', 'verification']);
    refused(await api.post('/api/v1/jfox/repositories/install', { address: t.mock.repositoryUrl, ids: ['jfoxmock'] }), 409, 'CONFLICT');
    assert.equal((await versions()).jfoxmock, '0.0.1');
  });

  test('the other repository: its jfoxmock is rejected (other-repository) and refused; its broken entry is listed as rejected', async () => {
    const check = (await api.post('/api/v1/jfox/repositories/inspect', { address: t.mock.otherRepositoryUrl })).json;
    assert.equal(check.status, 'ok');
    assert.deepEqual(check.repository.plugins.map((item) => [item.id, item.state, item.rejection, item.version, item.current]), [
      ['jfoxmock', 'rejected', 'other-repository', '0.0.1', null],
      ['jfoxmock-broken', 'rejected', 'checks', '', null],
    ]);
    refused(await api.post('/api/v1/jfox/repositories/install', { address: t.mock.otherRepositoryUrl, ids: ['jfoxmock'] }), 409, 'CONFLICT');
    assert.equal((await versions()).jfoxmock, '0.0.1');
  });

  test('stage 3: a failing second update leaves the first rolled back to its old version (all or nothing)', async () => {
    await t.mock.control('POST', '/state', { repoStage: 3 });
    const check = (await api.post('/api/v1/jfox/repositories/inspect', { address: t.mock.repositoryUrl })).json;
    assert.deepEqual(['jfoxmock', 'jfoxmock-meta'].map((id) => [plugin(check, id).state, plugin(check, id).version, plugin(check, id).current, plugin(check, id).added]), [
      ['update', '0.0.3', '0.0.1', { hosts: [], permissions: [] }],
      ['update', '0.0.2', '0.0.1', { hosts: [], permissions: [] }],
    ]);
    // The bytes of the second candidate are damaged on disk: upstream refuses to install them.
    const candidate = jfox.candidates.get(t.mock.repositoryUrl + '\njfoxmock-meta');
    const file = readdirSync(t.userData, { recursive: true }).map(String).find((path) => path.endsWith(candidate.candidateId + '.js') && !path.split(/[\\/]/).at(-1).startsWith('._'));
    assert.ok(file, 'the candidate file');
    await appendFile(join(t.userData, file), '\n// damaged\n');
    topics.length = 0;
    const failed = await api.post('/api/v1/jfox/repositories/install', { address: t.mock.repositoryUrl, ids: ['jfoxmock', 'jfoxmock-meta'] });
    refused(failed, 503, 'UNAVAILABLE');
    assert.equal(failed.error.details.id, 'jfoxmock-meta');
    assert.deepEqual(await versions(), { jfoxmock: '0.0.1', 'jfoxmock-meta': '0.0.1' }, 'the first update was rolled back');
    assert.ok(topics.includes('sources'));
    // The source that was rolled back still works.
    assert.equal((await api.post('/api/v1/jfox/sources/jfoxmock/check', {})).json.source.health, 'ok');
  });

  test('stage 3: an expired candidate is renewed when the bytes are unchanged, and the install goes through', async () => {
    const check = (await api.post('/api/v1/jfox/repositories/inspect', { address: t.mock.repositoryUrl })).json;
    assert.deepEqual([plugin(check, 'jfoxmock').state, plugin(check, 'jfoxmock-meta').state], ['update', 'update']);
    const held = jfox.candidates.get(t.mock.repositoryUrl + '\njfoxmock');
    // Past the candidate's 15 minutes, by JFox's clock.
    offset += 15 * 60 * 1000;
    const calls = inner();
    const since = await lastSeq(t.mock);
    const answer = await api.post('/api/v1/jfox/repositories/install', { address: t.mock.repositoryUrl, ids: ['jfoxmock', 'jfoxmock-meta'] });
    assert.equal(answer.status, 200, answer.text);
    assert.deepEqual(answer.json.sources.map((source) => [source.id, source.version, source.health]), [['jfoxmock', '0.0.3', 'ok'], ['jfoxmock-meta', '0.0.2', 'ok']]);
    // Source list, the index once, two new previews, two installs, a feed check and a search
    // check (the metadata source's works are known by now), the source list.
    assert.equal(inner() - calls, 9);
    assert.equal((await mockRequests(t.mock, since, 'repo.jfox-mock.test')).filter((row) => row.path === '/index.json').length, 3, 'the index read once by JFox and once per preview by upstream');
    assert.notEqual(held.candidateId, undefined);
    assert.equal(jfox.candidates.get(t.mock.repositoryUrl + '\njfoxmock'), undefined, 'an installed candidate is gone');
  });
});

describe('the verdict of an inspection (spec M8 5.1 step 6), on answers of the test\'s own', () => {
  const entry = (key, extra = {}) => ({ key, name: key, version: '1.0.0', url: 'https://r.test/' + key + '.js', sha256: 'a'.repeat(64), apiVersion: 2, minAppVersion: '0.14.0', ...extra });
  const fakeJfox = () => ({ now: Date.now, candidates: new Map(), inspections: new Map(), sources: () => new Map(), capabilities: { browserSources: false } });
  /** An inner call that answers the repository, the source list and the previews as given. */
  const fakeCall = ({ index, installed = [], preview }) => async (method, url, body) => {
    if (url === '/api/v1/source-packages/repository') return index;
    if (url.startsWith('/api/v1/sources')) return { status: 200, json: { items: installed } };
    if (url === '/api/v1/source-packages/repository-preview') return preview(body.key);
    throw new Error('unexpected inner call ' + method + ' ' + url);
  };
  const failure = (status, code) => ({ status, json: { error: { code, causeCategory: 'source' } } });
  const indexOf = (entries, failures = {}) => ({ status: 200, json: { url: 'https://r.test/index.json', entries, failures } });
  const candidate = (key, manifest = {}, extra = {}) => ({ status: 200, json: { candidateId: 'c-' + key, sha256: 'a'.repeat(64), version: '1.0.0', currentVersion: null, expiresAt: Date.now() + 900_000, ...extra, manifest: { key, name: key, version: '1.0.0', ...manifest } } });
  const inspect = (call) => inspectRepository(fakeJfox(), call, 'https://r.test/index.json').catch((error) => (error instanceof Problem ? { problem: error.problem } : Promise.reject(error)));

  test('the index itself: empty, too large, unreachable, unreadable', async () => {
    assert.deepEqual(await inspect(fakeCall({ index: indexOf([]) })), { problem: 'empty' });
    assert.deepEqual(await inspect(fakeCall({ index: indexOf(Array.from({ length: 16 }, (_, n) => entry('p' + n)), { broken: 'INVALID_ENTRY' }) })), { problem: 'too-large' });
    for (const code of ['NETWORK', 'TIMEOUT', 'HTTP', 'BLOCKED', 'PRIVATE_ADDRESS']) assert.deepEqual(await inspect(fakeCall({ index: failure(502, code) })), { problem: 'unreachable' }, code);
    for (const code of ['PARSE', 'INVALID_MANIFEST', 'BAD_REQUEST', 'CONFIG']) assert.deepEqual(await inspect(fakeCall({ index: failure(400, code) })), { problem: 'unreadable' }, code);
  });

  test('no plugin to install: installed, incompatible, hash-mismatch, or ok with nothing installable', async () => {
    const installed = [{ source: 'a', version: '1.0.0', manifest: { key: 'a', name: 'a' }, candidate: { sha256: 'a'.repeat(64) } }];
    assert.deepEqual(await inspect(fakeCall({ index: indexOf([entry('a')]), installed })), { status: 'problem', problem: 'installed', requires: null });
    assert.deepEqual(await inspect(fakeCall({ index: indexOf([entry('a', { minAppVersion: '99.0.0' })]) })), { status: 'problem', problem: 'incompatible', requires: null });
    assert.deepEqual(await inspect(fakeCall({ index: indexOf([entry('a')]), preview: () => failure(422, 'INCOMPATIBLE') })), { status: 'problem', problem: 'incompatible', requires: null });
    assert.deepEqual(await inspect(fakeCall({ index: indexOf([entry('a')]), preview: () => failure(400, 'INVALID_MANIFEST') })), { status: 'problem', problem: 'hash-mismatch', requires: null });
    assert.deepEqual(await inspect(fakeCall({ index: indexOf([], { a: 'DUPLICATE_SOURCE' }) })), { status: 'problem', problem: 'hash-mismatch', requires: null });
    const both = await inspect(fakeCall({ index: indexOf([entry('a', { minAppVersion: '99.0.0' }), entry('b')]), preview: () => failure(502, 'PARSE') }));
    assert.deepEqual([both.status, both.repository.plugins.map((item) => item.state)], ['ok', ['incompatible', 'rejected']]);
    // Installed from another repository: listed with its reason, not called a hash mismatch.
    const elsewhere = [{ source: 'a', version: '1.0.0', manifest: { key: 'a' }, candidate: { sha256: 'b'.repeat(64) } }];
    const jfox = { ...fakeJfox(), sources: () => new Map([['a', { address: 'https://other.test/index.json' }]]) };
    const other = await inspectRepository(jfox, fakeCall({ index: indexOf([entry('a')]), installed: elsewhere }), 'https://r.test/index.json');
    assert.deepEqual([other.status, other.repository.plugins.map((item) => [item.state, item.rejection])], ['ok', [['rejected', 'other-repository']]]);
  });

  test('a preview refused for capacity or by the network makes the whole inspection unreachable, never rejected', async () => {
    for (const code of ['RATE_LIMITED', 'NETWORK', 'TIMEOUT', 'HTTP', 'CANCELLED']) {
      assert.deepEqual(await inspect(fakeCall({ index: indexOf([entry('a'), entry('b')]), preview: (key) => (key === 'b' ? failure(429, code) : candidate(key)) })), { problem: 'unreachable' }, code);
    }
  });

  test('install, all or nothing: what a failure answers, and a 500 that names what an undo could not put back', async () => {
    const address = 'https://r.test/index.json';
    const setUp = () => {
      const jfox = { ...fakeJfox(), invalidate() {}, reconcile() {}, events: { emit() {} } };
      const ca = { address, key: 'a', candidateId: 'ca', sha256: 'a'.repeat(64), version: '1.0.0', currentVersion: null, expiresAt: Date.now() + 900_000, manifest: {} };
      const cb = { address, key: 'b', candidateId: 'cb', sha256: 'b'.repeat(64), version: '2.0.0', currentVersion: '1.0.0', expiresAt: Date.now() + 900_000, manifest: {} };
      jfox.inspections.set(address, { at: Date.now(), plugins: new Map([['a', { state: 'new', candidate: ca }], ['b', { state: 'update', candidate: cb }]]) });
      return jfox;
    };
    const calls = [];
    const fake = ({ install, undo = { status: 200, json: {} } }) => async (method, url, body) => {
      calls.push(method + ' ' + url + (body?.action ? ' ' + body.action : ''));
      if (url.startsWith('/api/v1/sources?')) return { status: 200, json: { items: [{ source: 'b', version: '1.0.0' }] } };
      if (url === '/api/v1/source-packages/install') return body.source === 'a' ? { status: 200, json: {} } : install;
      return undo;
    };
    const attempt = (call) => installPlugins(setUp(), call, address, ['b', 'a']).then(() => null, (error) => [error.statusCode, error.code, error.details]);
    calls.length = 0;
    assert.deepEqual(await attempt(fake({ install: failure(409, 'CONFLICT') })), [409, 'CONFLICT', { id: 'b' }]);
    assert.deepEqual(calls, ['GET /api/v1/sources?limit=200', 'POST /api/v1/source-packages/install', 'POST /api/v1/source-packages/install', 'DELETE /api/v1/sources/a'], 'the new plugin first, the update second, then the new one removed');
    assert.deepEqual(await attempt(fake({ install: failure(502, 'NETWORK') })), [503, 'UNAVAILABLE', { id: 'b' }], 'no upstream code passes through');
    assert.deepEqual(await attempt(fake({ install: failure(409, 'CONFIRM_REQUIRED') })), [500, 'INTERNAL', undefined]);
    assert.deepEqual(await attempt(fake({ install: failure(502, 'NETWORK'), undo: failure(502, 'NETWORK') })), [500, 'INTERNAL', { undo: ['a'] }]);
    // A candidate that was tried is not tried again: the next confirmation needs a new inspection.
    const jfox = setUp();
    await installPlugins(jfox, fake({ install: failure(409, 'CONFLICT') }), address, ['b', 'a']).catch(() => {});
    calls.length = 0;
    assert.deepEqual(await installPlugins(jfox, fake({ install: failure(409, 'CONFLICT') }), address, ['a']).then(() => null, (error) => [error.statusCode, error.code]), [409, 'CONFLICT']);
    assert.deepEqual(calls, [], 'refused before any inner call');
  });

  describe('R18 installs exactly the candidate its inspection showed', () => {
    const address = 'https://r.test/index.json';
    const sha = 'a'.repeat(64);
    const shown = (extra = {}) => ({ address, key: 'a', candidateId: 'c-shown', sha256: sha, version: '1.0.0', currentVersion: null, expiresAt: Date.now() + 900_000, manifest: { key: 'a', network: { mode: 'native' } }, ...extra });
    const setUp = (candidate, state = 'new') => {
      const jfox = { ...fakeJfox(), invalidate() {}, reconcile() {}, events: { emit() {} }, health: { get: () => undefined } };
      jfox.inspections.set(address, { at: Date.now(), plugins: new Map([['a', { state, candidate }]]) });
      return jfox;
    };
    /** Upstream as the test wants it; every call is listed. */
    const upstream = ({ preview = () => candidate('a'), installedVersion = null, delayPreviewMs = 0 } = {}) => {
      const calls = [];
      const call = async (method, url, body) => {
        calls.push(method + ' ' + url + (body?.candidateId ? ' ' + body.candidateId : ''));
        if (url.startsWith('/api/v1/sources?')) return { status: 200, json: { items: installedVersion ? [{ source: 'a', version: installedVersion }] : [] } };
        if (url === '/api/v1/source-packages/repository') return indexOf([entry('a')]);
        if (url === '/api/v1/source-packages/repository-preview') {
          if (delayPreviewMs) await new Promise((resolve) => setTimeout(resolve, delayPreviewMs));
          return preview();
        }
        if (url === '/api/v1/source-packages/install') return { status: 200, json: {} };
        throw new Error('unexpected inner call ' + method + ' ' + url);
      };
      return { call, calls };
    };
    const outcome = (promise) => promise.then((answer) => ['ok', answer], (error) => [error.statusCode, error.code]);

    test('the shown candidate is installed by its id, whatever a later inspection previewed and kept', async () => {
      const jfox = setUp(shown());
      // A later inspection (that did not finish) previewed other bytes and kept them for its next try.
      jfox.candidates.set(address + '\na', shown({ candidateId: 'c-later', sha256: 'f'.repeat(64), version: '2.0.0', manifest: { key: 'a', network: { mode: 'browser' } } }));
      const { call, calls } = upstream();
      assert.deepEqual(await installPlugins(jfox, call, address, ['a']), { sources: [] });
      assert.deepEqual(calls, ['GET /api/v1/sources?limit=200', 'POST /api/v1/source-packages/install c-shown', 'GET /api/v1/sources?limit=200']);
    });

    test('a shown candidate that asks for the browser is refused before anything is called', async () => {
      const { call, calls } = upstream();
      assert.deepEqual(await outcome(installPlugins(setUp(shown({ manifest: { media: { mode: 'browser' } } })), call, address, ['a'])), [409, 'CONFLICT']);
      assert.deepEqual(calls, []);
    });

    test('an expiring candidate is renewed only with the same bytes, version and installed version, and without the browser; a renewal that fails its checks is never kept', async () => {
      const expiring = shown({ expiresAt: Date.now() + 10_000 });
      for (const [label, renewed] of [
        ['other bytes', candidate('a', {}, { sha256: 'f'.repeat(64) })],
        ['another installed version', candidate('a', {}, { currentVersion: '0.9.0' })],
        ['the browser', candidate('a', { network: { mode: 'browser' } }, { sha256: sha })],
      ]) {
        const jfox = setUp(expiring);
        const { call, calls } = upstream({ preview: () => renewed });
        assert.deepEqual(await outcome(installPlugins(jfox, call, address, ['a'])), [409, 'CONFLICT'], label);
        assert.ok(!calls.some((line) => line.startsWith('POST /api/v1/source-packages/install')), label);
        assert.equal(jfox.candidates.size, 0, label + ': not kept');
        assert.equal(jfox.inspections.get(address).plugins.get('a').candidate, expiring, label + ': the record still names what was shown');
      }
      // The same bytes: renewed, kept, and installed under the new id.
      const jfox = setUp(expiring);
      const { call, calls } = upstream({ preview: () => candidate('a', { network: { mode: 'native' } }, { sha256: sha, candidateId: 'c-renewed' }) });
      assert.deepEqual(await installPlugins(jfox, call, address, ['a']), { sources: [] });
      assert.ok(calls.includes('POST /api/v1/source-packages/install c-renewed'), calls.join(' | '));
    });

    test('the deadline applies before the first install only: past it, R18 answers 503 and nothing is installed afterwards', async () => {
      const jfox = setUp(shown({ expiresAt: Date.now() + 10_000 }));
      const { call, calls } = upstream({ preview: () => candidate('a', { network: { mode: 'native' } }, { sha256: sha }), delayPreviewMs: 300 });
      assert.deepEqual(await outcome(installPlugins(jfox, call, address, ['a'], Date.now() + 50)), [503, 'UNAVAILABLE']);
      await new Promise((resolve) => setTimeout(resolve, 500));
      assert.ok(calls.includes('POST /api/v1/source-packages/repository-preview'), 'the renewal went on');
      assert.ok(!calls.some((line) => line.startsWith('POST /api/v1/source-packages/install')), calls.join(' | '));
    });
  });

  test('derive: hosts from every declared domain list, permissions in their order', () => {
    assert.deepEqual(
      derive({
        domains: ['b.test', 'a.test'],
        media: { domains: ['m.test'], referrerDomains: ['r.test'], mode: 'native' },
        imageNetwork: { domains: ['i.test'] },
        navigationDomains: ['n.test'],
        frameDomains: ['f.test', 'a.test'],
        account: { loginDomains: ['l.test'], localStorageKeys: ['k'] },
        chat: { domains: ['c.test'] },
        network: { mode: 'native' },
      }),
      { hosts: ['a.test', 'b.test', 'c.test', 'f.test', 'i.test', 'l.test', 'm.test', 'n.test', 'r.test'], permissions: ['verification', 'session', 'storage'] },
    );
    assert.deepEqual(derive({ network: { mode: 'native', confirmation: { selector: '#x' } } }).permissions, ['verification']);
    assert.deepEqual(derive({ media: { mode: 'browser' } }).permissions, ['browser']);
    assert.deepEqual(derive({}), { hosts: [], permissions: [] });
  });
});

describe('R18 after a later inspection that did not finish (spec M8 5.2, 5.3)', () => {
  let t, api, jfox;
  let offset = 0;
  before(async () => {
    t = await startTestBackend({ debug: true, jfox: { now: () => Date.now() + offset } });
    api = jfoxClient(t.origin, t.gate);
    jfox = t.backend.jfox;
  });
  after(() => t?.stop());

  test('the confirmation installs the bytes the dialog showed, never what a later, failed inspection previewed', async () => {
    const address = t.mock.repositoryUrl;
    // 1. Stage 1: the dialog shows jfoxmock 0.0.1, new, without the browser or img.jfox-mock.test.
    const shown = plugin((await api.post('/api/v1/jfox/repositories/inspect', { address })).json, 'jfoxmock');
    assert.deepEqual([shown.state, shown.version, shown.permissions, shown.hosts.includes('img.jfox-mock.test')], ['new', '0.0.1', ['verification'], false]);
    // 2. Upstream now holds 5 candidates; 18 more previews (the debug page, another repository) make 23 of its 24.
    for (let n = 0; n < 18; n++) assert.equal((await api.post('/api/v1/source-packages/repository-preview', { url: address, key: 'jfoxmock-meta' })).status, 200, 'fill ' + n);
    // 3. The repository moves on (0.0.2: the browser, a new host). 14.5 minutes later by JFox's clock every
    //    entry is previewed again: jfoxmock gets its new candidate, the later ones are refused for capacity.
    await t.mock.control('POST', '/state', { repoStage: 2 });
    offset = 14.5 * 60 * 1000;
    assert.deepEqual((await api.post('/api/v1/jfox/repositories/inspect', { address })).json, { status: 'problem', problem: 'unreachable', requires: null });
    assert.equal(jfox.candidates.get(address + '\njfoxmock').version, '0.0.2', 'kept for the next try');
    // 4. Confirmed after the shown candidate expired: it cannot be renewed with the same bytes.
    offset = 15 * 60 * 1000;
    refused(await api.post('/api/v1/jfox/repositories/install', { address, ids: ['jfoxmock'] }), 409, 'CONFLICT');
    assert.equal(jfox.sources().has('jfoxmock'), false);
    // 5. Confirmed in time: exactly what was shown.
    offset = 0;
    const installed = await api.post('/api/v1/jfox/repositories/install', { address, ids: ['jfoxmock'] });
    assert.equal(installed.status, 200, installed.text);
    const source = installed.json.sources.find((item) => item.id === 'jfoxmock');
    assert.equal(source.version, '0.0.1');
    assert.notEqual(source.problem, 'unsupported', 'not the browser-mode 0.0.2');
    assert.deepEqual(derive(jfox.sources().get('jfoxmock').manifest), { hosts: shown.hosts, permissions: shown.permissions });
  });
});

describe('source writes that race each other', () => {
  let t, a, b;
  before(async () => {
    t = await startTestBackend();
    a = jfoxClient(t.origin, t.gate);
    b = jfoxClient(t.origin, t.gate);
    await installFromMock(a, t.mock, ['jfoxmock', 'jfoxmock-meta']);
  });
  after(() => t?.stop());

  /**
   * Holds the first inner call of `method url` until `release()`: the loser's upstream call
   * then arrives after the winner has finished, as it does when two windows act at once.
   */
  function holdFirst(method, url) {
    const fastify = t.backend.core.app;
    const inject = fastify.inject;
    let reached;
    const arrived = new Promise((resolve) => (reached = resolve));
    let release;
    const held = new Promise((resolve) => (release = resolve));
    let holding = true;
    fastify.inject = async (options) => {
      if (holding && options.method === method && options.url === url) {
        holding = false;
        reached();
        await held;
      }
      return inject.call(fastify, options);
    };
    return { arrived, release, restore: () => (fastify.inject = inject) };
  }

  test('the loser of a race with a removal answers 404 (an unknown source), never 503, and no upstream code passes through', async () => {
    for (const [label, method, url, loser] of [
      ['a second removal', 'DELETE', '/api/v1/sources/jfoxmock', () => b.delete('/api/v1/jfox/sources/jfoxmock')],
      ['a disable', 'POST', '/api/v1/sources/jfoxmock-meta/enable', () => b.post('/api/v1/jfox/sources/jfoxmock-meta/enabled', { enabled: false })],
    ]) {
      const hold = holdFirst(method, url);
      try {
        // The loser has checked that the source is installed and is on its way to upstream.
        const losing = loser();
        await hold.arrived;
        const winner = await a.delete(url.replace('/api/v1/sources/', '/api/v1/jfox/sources/').replace(/\/enable$/, ''));
        assert.equal(winner.status, 204, label + ': ' + winner.text);
        hold.release();
        const lost = await losing;
        refused(lost, 404, 'NOT_FOUND');
        assert.equal(lost.error.details, undefined, label);
      } finally {
        hold.restore();
      }
    }
  });
});

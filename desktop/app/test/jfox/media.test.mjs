// Streams, the play address, covers and stills (R8-R11, spec M8 3.6, 4) against the mock
// source on route P. The tests build on each other and run in order.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { installFromMock, jfoxClient, lastSeq, mockRequests, refused } from './client.mjs';
import { startTestBackend } from './harness.mjs';

const b64u = (value) => Buffer.from(value, 'utf8').toString('base64url');

describe('streams, play address, covers and stills (R8-R11)', () => {
  let t, api, jfox;
  /** A backend restarted on the same data and mock (the last tests). */
  let restarted;
  let offset = 0;
  const clock = () => Date.now() + offset;
  const inner = () => t.backend.hooks.innerCalls();
  const videosCalls = async (since) => (await mockRequests(t.mock, since, 'site.jfox-mock.test')).filter((row) => row.path.startsWith('/api/videos/')).length;
  let streams;
  const byQuality = (quality) => streams.find((stream) => stream.quality === quality);

  before(async () => {
    t = await startTestBackend({ jfox: { now: clock } });
    api = jfoxClient(t.origin, t.gate);
    jfox = t.backend.jfox;
    await installFromMock(api, t.mock, ['jfoxmock', 'jfoxmock-meta', 'jfoxmock-min015']);
    await api.get('/api/v1/jfox/home?kind=live-action');
  });
  after(async () => {
    await restarted?.stop();
    await t?.stop();
  });

  test('R8: four streams for MOCK-101, best first, each with its play address; min015 (no videos) is not asked', async () => {
    const calls = inner();
    const since = await lastSeq(t.mock);
    const min015 = jfox.health.get('jfoxmock-min015');
    const answer = await api.get('/api/v1/jfox/titles/mock101/streams');
    assert.equal(answer.status, 200);
    assert.equal(answer.headers.get('cache-control'), 'no-store');
    streams = answer.json.streams;
    assert.deepEqual(streams.map((stream) => [stream.quality, stream.playback.mimeType]), [
      ['720p', 'application/vnd.apple.mpegurl'],
      ['MP4 720p', 'video/mp4'],
      ['360p', 'application/vnd.apple.mpegurl'],
      ['MP4 360p (cdn → cdn2)', 'video/mp4'],
    ]);
    assert.deepEqual(streams[0], {
      id: 'jfoxmock~' + b64u('m101') + '~' + b64u('_') + '~' + b64u(JSON.stringify(['720P', 720])),
      sourceId: 'jfoxmock',
      sourceName: 'JFox Mock',
      quality: '720p',
      alignment: { state: 'unknown', offsetMs: 0, confidence: null },
      durationMs: 60000,
      playback: { url: '/api/v1/jfox/play/' + streams[0].id, mimeType: 'application/vnd.apple.mpegurl' },
    });
    // One work: its chapters (upstream loads the detail for them) and its media choices.
    assert.equal(inner() - calls, 2);
    const site = await mockRequests(t.mock, since, 'site.jfox-mock.test');
    assert.deepEqual(site.map((row) => row.path).sort(), ['/api/title/m101', '/api/videos/m101']);
    assert.equal(jfox.store.get("SELECT chapter_id FROM works WHERE source = 'jfoxmock' AND work_id = 'm101'").chapter_id, '_');
    assert.deepEqual(jfox.health.get('jfoxmock-min015'), min015, 'min015 was asked nothing');
    // Cached for this session.
    const again = inner();
    assert.deepEqual((await api.get('/api/v1/jfox/titles/MOCK-101/streams')).json.streams, streams);
    assert.equal(inner() - again, 0);
  });

  test('R8: stream ids are the same in another session; unknown titles and episodes are 404; a title nothing plays has none', async () => {
    const other = jfoxClient(t.origin, t.gate);
    assert.deepEqual((await other.get('/api/v1/jfox/titles/MOCK-101/streams')).json.streams.map((stream) => stream.id), streams.map((stream) => stream.id));
    refused(await api.get('/api/v1/jfox/titles/no-such-title/streams'), 404, 'NOT_FOUND');
    assert.equal((await api.get('/api/v1/jfox/titles/no-such-title/streams')).error.causeCategory, 'request');
    refused(await api.get('/api/v1/jfox/titles/MOCK-101/streams?episode=e1'), 404, 'NOT_FOUND');
    // A title only the metadata source knows: no stream, no error.
    await api.post('/api/v1/jfox/titles/search', { tokens: [{ type: 'code', value: 'TEST-201' }] });
    jfox.store.run("DELETE FROM works WHERE title_id = 'TEST-201' AND source = 'jfoxmock'");
    assert.deepEqual((await api.get('/api/v1/jfox/titles/TEST-201/streams')).json, { streams: [] });
  });

  test('R9: 307 to a media address of this session, for GET and HEAD; MP4 ranges answer 206 through it', async () => {
    const mp4 = byQuality('MP4 720p');
    const first = await api.request('GET', mp4.playback.url);
    assert.equal(first.status, 307);
    assert.equal(first.headers.get('cache-control'), 'no-store');
    assert.equal(first.text, '');
    const location = first.headers.get('location');
    assert.match(location, /^\/api\/v1\/media\/[\w-]+$/);
    const head = await api.request('HEAD', mp4.playback.url);
    assert.deepEqual([head.status, head.headers.get('location')], [307, location]);
    const range = await api.bytes(location, { range: 'bytes=0-99' });
    assert.deepEqual([range.status, range.headers.get('content-type'), range.bytes.length], [206, 'video/mp4', 100]);
    // Another session cannot use this session's address.
    const stranger = jfoxClient(t.origin, t.gate);
    assert.equal((await stranger.bytes(location, { range: 'bytes=0-99' })).status, 404);
  });

  test('R9: an HLS playlist names nothing but /api/v1/media/ addresses', async () => {
    const hls = await api.request('GET', byQuality('720p').playback.url);
    const master = await api.bytes(hls.headers.get('location'));
    assert.equal(master.status, 200);
    const text = master.bytes.toString('utf8');
    const uris = [...text.split('\n').filter((line) => line && !line.startsWith('#')), ...[...text.matchAll(/URI="([^"]+)"/g)].map((match) => match[1])];
    assert.ok(uris.length >= 1);
    for (const uri of uris) assert.ok(uri.startsWith('/api/v1/media/'), uri);
    const variant = await api.bytes(uris[0]);
    for (const line of variant.bytes.toString('utf8').split('\n').filter((line) => line && !line.startsWith('#'))) assert.ok(line.startsWith('/api/v1/media/'), line);
  });

  test('R9: a second hit renews the token without asking the plugin', async () => {
    const mp4 = byQuality('MP4 720p');
    const before = (await api.request('GET', mp4.playback.url)).headers.get('location');
    const calls = inner();
    const since = await lastSeq(t.mock);
    const again = await api.request('GET', mp4.playback.url);
    assert.equal(again.headers.get('location'), before);
    assert.equal(inner() - calls, 1, 'one renew');
    assert.equal(await videosCalls(since), 0);
  });

  test('R9: concurrent hits of one session make one resolution', async () => {
    const client = jfoxClient(t.origin, t.gate);
    await client.get('/api/v1/jfox/titles/MOCK-101/streams');
    // Six requests that are all in the server before the first is answered (in-process, through every hook).
    const headers = { host: new URL(t.origin).host, cookie: [...client.cookies].map(([name, value]) => name + '=' + value).join('; ') };
    const calls = inner();
    const answers = await Promise.all(Array.from({ length: 6 }, () => t.backend.core.app.inject({ method: 'GET', url: byQuality('360p').playback.url, headers })));
    assert.deepEqual(answers.map((answer) => answer.statusCode), [307, 307, 307, 307, 307, 307]);
    assert.equal(new Set(answers.map((answer) => answer.headers.location)).size, 1);
    assert.equal(inner() - calls, 1, 'one token for all six');
  });

  test('R9: an authorisation older than 30 s gives two tokens, the second from a fresh videos() call', async () => {
    const client = jfoxClient(t.origin, t.gate);
    await client.get('/api/v1/jfox/titles/MOCK-101/streams');
    offset += 31_000;
    const calls = inner();
    const since = await lastSeq(t.mock);
    const answer = await client.request('GET', byQuality('MP4 360p (cdn → cdn2)').playback.url);
    assert.equal(answer.status, 307);
    assert.equal(inner() - calls, 2);
    assert.equal(await videosCalls(since), 1);
    const range = await client.bytes(answer.headers.get('location'), { range: 'bytes=0-9' });
    assert.equal(range.status, 206);
  });

  test('R9: a media address that fails marks the stream stale; the next hit plays a fresh address; a 416 does not', async () => {
    const mp4 = byQuality('MP4 720p');
    const location = (await api.request('GET', mp4.playback.url)).headers.get('location');
    // A range past the end: 416, not a failure of the address.
    assert.equal((await api.bytes(location, { range: 'bytes=999999999-' })).status, 416);
    assert.equal((await api.request('GET', mp4.playback.url)).headers.get('location'), location, 'renewed, not replaced');
    // The site's signatures expire: reading the address fails at the origin.
    await t.mock.control('POST', '/signatures/expire');
    const expired = await api.bytes(location, { range: 'bytes=200-299' });
    assert.ok(expired.status >= 400 && expired.status !== 416, 'status ' + expired.status);
    const calls = inner();
    const since = await lastSeq(t.mock);
    const fresh = await api.request('GET', mp4.playback.url);
    assert.equal(fresh.status, 307);
    assert.notEqual(fresh.headers.get('location'), location);
    assert.equal(inner() - calls, 1, 'a new token on the same authorisation');
    assert.equal(await videosCalls(since), 1);
    const plays = await api.bytes(fresh.headers.get('location'), { range: 'bytes=200-299' });
    assert.deepEqual([plays.status, plays.bytes.length], [206, 100]);
    // The replaced token no longer marks anything: a failure reported for it changes nothing.
    const watched = jfox.sessions.watched;
    jfox.sessions.markStale(location.split('/').pop(), api.session());
    const renewed = inner();
    assert.equal((await api.request('GET', mp4.playback.url)).headers.get('location'), fresh.headers.get('location'), 'still the fresh token');
    assert.equal(inner() - renewed, 1, 'renewed, not replaced');
    assert.equal(jfox.sessions.watched, watched);
  });

  test("R9: a failed read of a token by another session marks nothing: the owner's next hit renews its working token", async () => {
    const mp4 = byQuality('MP4 720p');
    const location = (await api.request('GET', mp4.playback.url)).headers.get('location');
    assert.equal((await api.bytes(location, { range: 'bytes=0-9' })).status, 206);
    // Upstream refuses the token to a stranger (404), as it does after a logout or an expired session.
    const stranger = jfoxClient(t.origin, t.gate);
    assert.equal((await stranger.bytes(location, { range: 'bytes=0-9' })).status, 404);
    assert.equal((await api.bytes(location, { range: 'bytes=10-19' })).status, 206, "the owner's token still plays");
    const calls = inner();
    const since = await lastSeq(t.mock);
    assert.equal((await api.request('GET', mp4.playback.url)).headers.get('location'), location, 'renewed, not replaced (spec M8 4.2 step 2)');
    assert.equal(inner() - calls, 1, 'one renew');
    assert.equal(await videosCalls(since), 0, 'the site is not asked again');
  });

  test('R9: a crafted id never makes a plugin look up an unknown work', async () => {
    const calls = inner();
    const since = await lastSeq(t.mock);
    const choice = b64u(JSON.stringify(['720P', 720]));
    for (const id of ['jfoxmock~' + b64u('m999') + '~' + b64u('_') + '~' + choice, 'jfoxmock~' + b64u('m101') + '~' + b64u('chapter-9') + '~' + choice, 'nosuch~' + b64u('m101') + '~' + b64u('_') + '~' + choice, 'garbage', 'a~b~c~d', 'jfoxmock~' + b64u('m101') + '~' + b64u('_')]) {
      const answer = await api.get('/api/v1/jfox/play/' + encodeURIComponent(id));
      refused(answer, 404, 'NOT_FOUND');
      assert.equal(answer.error.causeCategory, 'request');
    }
    assert.equal(inner() - calls, 0);
    assert.deepEqual(await mockRequests(t.mock, since), []);
  });

  test('R10: a cover per session; another session gets 404 at this session\'s address; no stored address, no cover', async () => {
    const cover = await api.request('GET', '/api/v1/jfox/covers/MOCK-101');
    assert.equal(cover.status, 307);
    const location = cover.headers.get('location');
    assert.match(location, /^\/api\/v1\/media\/direct\/[\w-]+$/);
    assert.equal((await api.request('GET', '/api/v1/jfox/covers/MOCK-101')).headers.get('location'), location, 'kept for the session');
    const image = await api.bytes(location);
    assert.deepEqual([image.status, image.headers.get('content-type')], [200, 'image/png']);
    const other = jfoxClient(t.origin, t.gate);
    assert.equal((await other.bytes(location)).status, 404, 'session B gets 404 at session A\'s address');
    const own = await other.request('GET', '/api/v1/jfox/covers/MOCK-101');
    assert.equal(own.status, 307);
    assert.notEqual(own.headers.get('location'), location);
    // A work upstream holds no cover address for: 404 without asking anyone.
    jfox.titles.absorb([{ source: 'jfoxmock', workId: 'm998', title: 'x', workCode: 'MOCK-998', mediaKind: 'video', coverAuthorization: { directUrl: '/x' } }], 1);
    const calls = inner();
    refused(await api.get('/api/v1/jfox/covers/MOCK-998'), 404, 'NOT_FOUND');
    refused(await api.get('/api/v1/jfox/covers/no-such-title'), 404, 'NOT_FOUND');
    assert.equal(inner() - calls, 0);
  });

  test('R11: one content answer per (session, work) serves every still', async () => {
    const client = jfoxClient(t.origin, t.gate);
    await client.get('/api/v1/jfox/titles/MOCK-101');
    const calls = inner();
    const locations = [];
    for (const index of [0, 1, 2]) {
      const still = await client.request('GET', '/api/v1/jfox/stills/MOCK-101/' + index);
      assert.equal(still.status, 307, String(index));
      locations.push(still.headers.get('location'));
    }
    assert.equal(new Set(locations).size, 3);
    assert.equal(inner() - calls, 0, 'the detail of R6 brought the content');
    const fresh = jfoxClient(t.origin, t.gate);
    const freshCalls = inner();
    for (const index of [2, 0, 1]) assert.equal((await fresh.request('GET', '/api/v1/jfox/stills/MOCK-101/' + index)).status, 307);
    assert.equal(inner() - freshCalls, 1, 'one content call for three stills');
    assert.equal((await fresh.bytes((await fresh.request('GET', '/api/v1/jfox/stills/MOCK-101/1')).headers.get('location'))).status, 200);
    for (const index of ['3', '12', 'x', '-1']) refused(await fresh.get('/api/v1/jfox/stills/MOCK-101/' + index), 404, 'NOT_FOUND');
  });

  test('R10: retry rotates to the next enabled source and disabling the primary source falls back', async () => {
    await api.post('/api/v1/jfox/titles/search', { tokens: [{ type: 'code', value: 'MOCK-101' }] });
    const client = jfoxClient(t.origin, t.gate);
    const base = await client.request('GET', '/api/v1/jfox/covers/MOCK-101');
    assert.equal(base.status, 307);
    const location = base.headers.get('location');
    assert.match(location, /^\/api\/v1\/media\/direct\/[\w-]+$/);
    const image = await client.bytes(location);
    assert.deepEqual([image.status, image.headers.get('content-type')], [200, 'image/png']);
    const rotated = await client.request('GET', '/api/v1/jfox/covers/MOCK-101?attempt=1');
    assert.equal(rotated.status, 307);
    const rotatedLocation = rotated.headers.get('location');
    assert.match(rotatedLocation, /^\/api\/v1\/media\/direct\/[\w-]+\?attempt=1$/);
    assert.notEqual(rotatedLocation.split('?')[0], location);
    const rotatedImage = await client.bytes(rotatedLocation);
    assert.deepEqual([rotatedImage.status, rotatedImage.headers.get('content-type')], [200, 'image/png']);
    try {
      await api.post('/api/v1/jfox/sources/jfoxmock-meta/enabled', { enabled: false });
      const fallback = await client.request('GET', '/api/v1/jfox/covers/MOCK-101');
      assert.equal(fallback.status, 307);
      const fallbackLocation = fallback.headers.get('location');
      assert.match(fallbackLocation, /^\/api\/v1\/media\/direct\/[\w-]+$/);
      const fallbackImage = await client.bytes(fallbackLocation);
      assert.deepEqual([fallbackImage.status, fallbackImage.headers.get('content-type')], [200, 'image/png']);
      await api.post('/api/v1/jfox/sources/jfoxmock/enabled', { enabled: false });
      await api.post('/api/v1/jfox/sources/jfoxmock-min015/enabled', { enabled: false });
      refused(await client.get('/api/v1/jfox/covers/MOCK-101'), 404, 'NOT_FOUND');
    } finally {
      await api.post('/api/v1/jfox/sources/jfoxmock-meta/enabled', { enabled: true });
      await api.post('/api/v1/jfox/sources/jfoxmock/enabled', { enabled: true });
      await api.post('/api/v1/jfox/sources/jfoxmock-min015/enabled', { enabled: true });
    }
  });

  test('R10: cover quality prefers higher-res images and attempt=1 backfills a missing source for coded titles', async () => {
    const { coverQuality } = await import('../../dist/jfox/images.js');
    assert.ok(coverQuality({ role: 'metadata' }, 'https://example.test/x.jpg') > coverQuality({ role: 'video' }, 'https://d.surrit.com/x/cover-n.jpg'));
    assert.ok(coverQuality({ role: 'video' }, 'https://d.surrit.com/x/cover-n.jpg') > coverQuality({ role: 'video' }, 'https://d.surrit.com/x/cover-t.jpg'));
    assert.ok(coverQuality({ role: 'video' }, 'https://d.surrit.com/x/cover-t.jpg') > coverQuality({ role: 'video' }, 'https://assets-cdn.jable.tv/contents/1/320x180/1.jpg'));
    assert.ok(coverQuality({ role: 'video' }, 'https://assets-cdn.jable.tv/contents/1/320x180/1.jpg') > coverQuality({ role: 'video' }, 'https://fourhoi.com/x/cover-t.jpg'));

    const savedWorks = jfox.store.all("SELECT * FROM works WHERE title_id = 'MOCK-101' AND source IN ('jfoxmock-meta', 'jfoxmock-min015')");
    const savedTitle = jfox.store.get("SELECT cover_source, cover_work_id, still_source, still_work_id, still_count FROM titles WHERE id = 'MOCK-101'");
    try {
      jfox.store.run("DELETE FROM works WHERE title_id = 'MOCK-101' AND source IN ('jfoxmock-meta', 'jfoxmock-min015')");
      jfox.store.run("UPDATE titles SET cover_source = 'jfoxmock', cover_work_id = 'm101' WHERE id = 'MOCK-101'");
      jfox.coverBackfillAt.delete('MOCK-101');
      const backfillClient = jfoxClient(t.origin, t.gate);
      const beforeZero = inner();
      const first = await backfillClient.request('GET', '/api/v1/jfox/covers/MOCK-101');
      assert.equal(first.status, 307);
      assert.equal(inner() - beforeZero, 0, 'attempt=0 makes no inner calls');
      const beforeRetry = inner();
      const retried = await backfillClient.request('GET', '/api/v1/jfox/covers/MOCK-101?attempt=1');
      assert.equal(retried.status, 307);
      assert.ok(inner() - beforeRetry >= 1, 'attempt=1 searches missing sources');
      assert.match(retried.headers.get('location'), /^\/api\/v1\/media\/direct\/[\w-]+\?attempt=1$/);
      assert.notEqual(retried.headers.get('location').split('?')[0], first.headers.get('location'));
      assert.equal(
        jfox.titles.coverWorks('MOCK-101').some((ref) => ref.source === 'jfoxmock-meta'),
        true,
        'missing source work was absorbed into MOCK-101',
      );
    } finally {
      for (const row of savedWorks) {
        const cols = Object.keys(row);
        jfox.store.run(
          'INSERT OR REPLACE INTO works (' + cols.join(', ') + ') VALUES (' + cols.map(() => '?').join(', ') + ')',
          ...cols.map((col) => row[col]),
        );
      }
      if (savedTitle) {
        jfox.store.run(
          "UPDATE titles SET cover_source = ?, cover_work_id = ?, still_source = ?, still_work_id = ?, still_count = ? WHERE id = 'MOCK-101'",
          savedTitle.cover_source,
          savedTitle.cover_work_id,
          savedTitle.still_source,
          savedTitle.still_work_id,
          savedTitle.still_count,
        );
      }
    }
  });

  test('a disabled source: its play address answers 409 source-disabled, its cover and stills 404; enabled again they work', async () => {
    const mp4 = byQuality('MP4 720p');
    try {
      assert.equal((await api.post('/api/v1/jfox/sources/jfoxmock/enabled', { enabled: false })).status, 200);
      const conflict = await api.get(mp4.playback.url);
      refused(conflict, 409, 'CONFLICT');
      assert.equal(conflict.error.details.reason, 'source-disabled');
      // Disable all sources carrying MOCK-101's cover (and the metadata source holding its stills).
      await api.post('/api/v1/jfox/sources/jfoxmock-meta/enabled', { enabled: false });
      await api.post('/api/v1/jfox/sources/jfoxmock-min015/enabled', { enabled: false });
      refused(await api.get('/api/v1/jfox/covers/MOCK-101'), 404, 'NOT_FOUND');
      refused(await api.get('/api/v1/jfox/stills/MOCK-101/0'), 404, 'NOT_FOUND');
      assert.deepEqual((await api.get('/api/v1/jfox/titles/MOCK-101/streams')).json, { streams: [] });
    } finally {
      await api.post('/api/v1/jfox/sources/jfoxmock-meta/enabled', { enabled: true });
      await api.post('/api/v1/jfox/sources/jfoxmock/enabled', { enabled: true });
      await api.post('/api/v1/jfox/sources/jfoxmock-min015/enabled', { enabled: true });
    }
    assert.equal((await api.get('/api/v1/jfox/titles/MOCK-101/streams')).json.streams.length, 4);
    const play = await api.request('GET', mp4.playback.url);
    assert.equal(play.status, 307);
    assert.equal((await api.bytes(play.headers.get('location'), { range: 'bytes=0-9' })).status, 206);
  });

  /**
   * Holds the answer of the next inner media-choices call until `during()` has run: the
   * order a slow site gives for free. Resolves with what `request()` answered.
   */
  async function holdingMediaChoices(request, during) {
    const fastify = t.backend.core.app;
    const inject = fastify.inject;
    let arrived;
    const answered = new Promise((resolve) => (arrived = resolve));
    let release;
    const held = new Promise((resolve) => (release = resolve));
    let holding = true;
    fastify.inject = async (options) => {
      const response = await inject.call(fastify, options);
      if (holding && String(options.url).includes('/media-choices/')) {
        holding = false;
        arrived();
        await held;
      }
      return response;
    };
    try {
      const pending = request();
      await answered;
      await during();
      release();
      return await pending;
    } finally {
      fastify.inject = inject;
    }
  }

  test("R8 racing a disable: what was in flight answers none of the disabled source's streams and caches nothing", async () => {
    const client = jfoxClient(t.origin, t.gate);
    const first = await holdingMediaChoices(
      () => client.get('/api/v1/jfox/titles/MOCK-101/streams'),
      async () => assert.equal((await api.post('/api/v1/jfox/sources/jfoxmock/enabled', { enabled: false })).json.source.enabled, false),
    );
    assert.deepEqual(first.json, { streams: [] }, 'the answer that was in flight');
    assert.deepEqual((await client.get('/api/v1/jfox/titles/MOCK-101/streams')).json, { streams: [] }, 'nothing of it was cached');
    await api.post('/api/v1/jfox/sources/jfoxmock/enabled', { enabled: true });
    assert.equal((await client.get('/api/v1/jfox/titles/MOCK-101/streams')).json.streams.length, 4);
  });

  test('a source that turns good again drops what was cached while it failed, and an R8 during which it did is not cached', async () => {
    const client = jfoxClient(t.origin, t.gate);
    await client.get('/api/v1/jfox/catalog');
    // What R8 and R7 cache while jfoxmock asks for verification: what the other sources gave.
    jfox.health.failed('jfoxmock', { kind: 'verification' });
    jfox.sessions.of(client.session()).streams.set('MOCK-101', { at: clock(), streams: [] });
    jfox.words.set('all\njfoxmock@0.0.1\nどこにもない語', { at: clock(), hits: [] });
    jfox.health.ok('jfoxmock');
    assert.equal(jfox.sessions.of(client.session()).streams.has('MOCK-101'), false, 'the stream list');
    assert.equal(jfox.words.has('all\njfoxmock@0.0.1\nどこにもない語'), false, 'the word');
    assert.equal((await client.get('/api/v1/jfox/titles/MOCK-101/streams')).json.streams.length, 4);
    // It turns good (another request found it fine) while an R8 is in flight: that R8 is not cached.
    jfox.health.failed('jfoxmock', { kind: 'verification' });
    const other = jfoxClient(t.origin, t.gate);
    const during = await holdingMediaChoices(() => other.get('/api/v1/jfox/titles/MOCK-101/streams'), async () => jfox.health.ok('jfoxmock'));
    assert.equal(during.json.streams.length, 4, 'its own answer is complete');
    const calls = inner();
    assert.equal((await other.get('/api/v1/jfox/titles/MOCK-101/streams')).json.streams.length, 4);
    assert.equal(inner() - calls, 1, 'asked again: one media-choices call');
    const cached = inner();
    await other.get('/api/v1/jfox/titles/MOCK-101/streams');
    assert.equal(inner() - cached, 0, 'and cached now');
  });

  test('after a restart: stream ids still resolve, and stills load the detail again (upstream keeps them in memory only)', async () => {
    const mp4 = byQuality('MP4 720p');
    await t.backend.stop();
    restarted = await startTestBackend({ mock: t.mock, userData: t.userData, jfox: { now: clock } });
    const client = jfoxClient(restarted.origin, restarted.gate);
    const play = await client.request('GET', mp4.playback.url);
    assert.equal(play.status, 307, 'a play address from before the restart, in a new session');
    assert.equal((await client.bytes(play.headers.get('location'), { range: 'bytes=0-9' })).status, 206);
    const calls = restarted.backend.hooks.innerCalls();
    const still = await client.request('GET', '/api/v1/jfox/stills/MOCK-101/0');
    assert.equal(still.status, 307);
    assert.equal(restarted.backend.hooks.innerCalls() - calls, 3, 'content (empty), detail, content');
  });

  test('a removed source: its play address answers 404', async () => {
    const client = jfoxClient(restarted.origin, restarted.gate);
    assert.equal((await client.delete('/api/v1/jfox/sources/jfoxmock')).status, 204);
    refused(await client.get(byQuality('MP4 720p').playback.url), 404, 'NOT_FOUND');
  });
});

// The app lock (R19-R23, J4; spec M8 2.1, 2.3): the stored form of the passcode, the
// rules of createLockMock with a clock the test moves, what answers while the app is
// locked, and that the lock and a running wait survive a restart. The backend runs with the
// debug page's routes on, so that upstream's own /api/v1/sources is an outside route.
import assert from 'node:assert/strict';
import { scrypt } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { hashPasscode, SCRYPT, verifyPasscode, waitAfter } from '../../dist/jfox/lock.js';
import { jfoxClient, refused } from './client.mjs';
import { startTestBackend } from './harness.mjs';

describe('the stored passcode (scrypt) under ' + (process.versions.electron ? 'Electron-as-Node' : 'Node'), () => {
  test('scrypt$32768$8$1$<salt>$<key>: a 16-byte salt, a 32-byte key; verified with the right passcode only', async () => {
    const stored = await hashPasscode('2580');
    const [scheme, n, r, p, salt, key] = stored.split('$');
    assert.deepEqual([scheme, n, r, p], ['scrypt', '32768', '8', '1']);
    assert.equal(Buffer.from(salt, 'base64url').length, 16);
    assert.equal(Buffer.from(key, 'base64url').length, 32);
    assert.notEqual(await hashPasscode('2580'), stored, 'a new salt each time');
    assert.equal(await verifyPasscode('2580', stored), true);
    assert.equal(await verifyPasscode('2581', stored), false);
    assert.equal(await verifyPasscode('2580', 'plain$2580'), false);
    assert.equal(await verifyPasscode('2580', stored.slice(0, -4)), false);
  });

  test("Node's default maxmem refuses these parameters; 64 MiB is what makes them work", async () => {
    const run = (options) =>
      new Promise((resolve) => {
        try {
          scrypt('2580', Buffer.alloc(16), 32, options, (error) => resolve(error?.code ?? 'ok'));
        } catch (error) {
          resolve(error.code);
        }
      });
    assert.equal(await run({ N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p }), 'ERR_CRYPTO_INVALID_SCRYPT_PARAMS');
    assert.equal(await run({ N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p, maxmem: SCRYPT.maxmem }), 'ok');
  });

  test('the waits: free tries, then 30 s, 60 s, 5 min, 15 min', () => {
    assert.deepEqual([0, 4, 5, 6, 7, 8, 20].map(waitAfter), [0, 0, 30_000, 60_000, 300_000, 900_000, 900_000]);
  });
});

describe('R19-R23 and J4', () => {
  let t, api, jfox;
  let offset = 0;
  const clock = () => Date.now() + offset;
  const topics = [];
  const status = async () => (await api.get('/api/v1/jfox/lock')).json;

  before(async () => {
    t = await startTestBackend({ debug: true, jfox: { now: clock } });
    api = jfoxClient(t.origin, t.gate);
    jfox = t.backend.jfox;
    jfox.events.listen((topic) => topics.push(topic));
  });
  after(() => t?.stop());

  test('no passcode at first; one that is not 4 to 8 digits is refused', async () => {
    assert.deepEqual(await status(), { enabled: false, locked: false, length: 0, biometrics: false, retryAfterMs: 0 });
    for (const passcode of ['12', '123456789', 'abcd', '12 34']) refused(await api.post('/api/v1/jfox/lock/passcode', { passcode }), 400, 'BAD_REQUEST');
    refused(await api.post('/api/v1/jfox/lock/passcode', { passcode: 1234 }), 400, 'BAD_REQUEST');
    assert.deepEqual((await api.post('/api/v1/jfox/lock/lock', {})).json.locked, false, 'nothing to lock without a passcode');
  });

  test('a passcode set: enabled, unlocked, its length; locking emits app-lock', async () => {
    topics.length = 0;
    assert.deepEqual((await api.post('/api/v1/jfox/lock/passcode', { passcode: '2580' })).json, { enabled: true, locked: false, length: 4, biometrics: false, retryAfterMs: 0 });
    assert.match(jfox.store.get('SELECT passcode_hash FROM app_lock').passcode_hash, /^scrypt\$32768\$8\$1\$/);
    assert.equal((await api.post('/api/v1/jfox/lock/lock', {})).json.locked, true);
    assert.deepEqual(topics, ['app-lock', 'app-lock']);
  });

  test('J4: while locked, outside /api/v1 routes answer 423 LOCKED, upstream\'s source routes included; the exempt ones answer', async () => {
    for (const path of ['/api/v1/jfox/titles/MOCK-101', '/api/v1/jfox/sources', '/api/v1/jfox/home?kind=live-action', '/api/v1/sources', '/api/v1/jfox/debug/overview']) {
      const answer = await api.get(path);
      refused(answer, 423, 'LOCKED');
      assert.equal(answer.error.causeCategory, 'locked');
    }
    refused(await api.post('/api/v1/jfox/repositories/inspect', { address: t.mock.repositoryUrl }), 423, 'LOCKED');
    for (const path of ['/api/v1/jfox/catalog', '/api/v1/jfox/lock', '/api/v1/session', '/__jfox/env.json']) assert.equal((await api.get(path)).status, 200, path);
    // A media address answers as itself (no such token here), not as locked.
    refused(await api.get('/api/v1/media/no-such-token'), 404, 'NOT_FOUND');
    // In-process calls pass: JFox's routes still reach upstream while the lock is on.
    const session = api.session();
    const call = t.backend.hooks.inner(t.backend.core.app, { headers: { cookie: t.gate + '; hp_session=' + session } }, { getHeader: () => undefined }, { budget: 1 });
    assert.equal((await call('GET', '/api/v1/sources')).status, 200);
  });

  test('R22: a wrong passcode leaves it locked, the right one unlocks; R20 verifies', async () => {
    assert.equal((await api.post('/api/v1/jfox/lock/unlock', { passcode: '0000' })).json.locked, true);
    topics.length = 0;
    assert.equal((await api.post('/api/v1/jfox/lock/unlock', { passcode: '2580' })).json.locked, false);
    assert.deepEqual(topics, ['app-lock']);
    assert.equal((await api.get('/api/v1/jfox/sources')).status, 200);
    assert.deepEqual((await api.post('/api/v1/jfox/lock/verify', { passcode: '2580' })).json, { ok: true });
    assert.deepEqual((await api.post('/api/v1/jfox/lock/verify', { passcode: '1111' })).json, { ok: false });
    refused(await api.post('/api/v1/jfox/lock/passcode', { passcode: '1357', current: '0000' }), 400, 'BAD_REQUEST');
  });

  test('throttling: five wrong passcodes in a row, then 30 s, 60 s, 5 min and 15 min during which nothing is checked', async () => {
    assert.deepEqual((await api.post('/api/v1/jfox/lock/verify', { passcode: '2580' })).json, { ok: true }, 'a right one resets the count');
    for (let n = 0; n < 4; n++) assert.deepEqual((await api.post('/api/v1/jfox/lock/verify', { passcode: '0000' })).json, { ok: false });
    topics.length = 0;
    assert.deepEqual((await api.post('/api/v1/jfox/lock/verify', { passcode: '0000' })).json, { ok: false });
    assert.deepEqual(topics, ['app-lock'], 'a wait starts');
    for (const [wait, next] of [[30_000, 60_000], [60_000, 300_000], [300_000, 900_000], [900_000, 900_000]]) {
      const throttled = await api.post('/api/v1/jfox/lock/verify', { passcode: '2580' });
      refused(throttled, 429, 'THROTTLED');
      assert.ok(throttled.error.details.retryAfterMs > wait - 2000 && throttled.error.details.retryAfterMs <= wait, JSON.stringify(throttled.error.details));
      assert.ok((await status()).retryAfterMs > 0);
      // Unlocking checks nothing during a wait; setting a passcode is refused.
      await api.post('/api/v1/jfox/lock/lock', {});
      assert.equal((await api.post('/api/v1/jfox/lock/unlock', { passcode: '2580' })).json.locked, true);
      refused(await api.post('/api/v1/jfox/lock/passcode', { passcode: '1357', current: '2580' }), 429, 'THROTTLED');
      offset += wait;
      assert.equal((await status()).retryAfterMs, 0);
      // One more wrong one starts the next wait.
      assert.deepEqual((await api.post('/api/v1/jfox/lock/verify', { passcode: '0000' })).json, { ok: false });
      const left = (await status()).retryAfterMs;
      assert.ok(left > next - 2000 && left <= next, String(left));
    }
  });

  test('the lock and the wait survive a restart: it starts locked and still throttled', async () => {
    const { mock, userData } = t;
    await t.backend.stop();
    const again = await startTestBackend({ debug: true, mock, userData, jfox: { now: clock } });
    try {
      const client = jfoxClient(again.origin, again.gate);
      const after = (await client.get('/api/v1/jfox/lock')).json;
      assert.deepEqual([after.enabled, after.locked, after.length], [true, true, 4]);
      assert.ok(after.retryAfterMs > 0);
      refused(await client.get('/api/v1/jfox/sources'), 423, 'LOCKED');
      refused(await client.post('/api/v1/jfox/lock/verify', { passcode: '2580' }), 429, 'THROTTLED');
      offset += 900_000;
      assert.equal((await client.post('/api/v1/jfox/lock/unlock', { passcode: '2580' })).json.locked, false);
      assert.deepEqual((await client.post('/api/v1/jfox/lock/passcode', { passcode: null, current: '2580' })).json, { enabled: false, locked: false, length: 0, biometrics: false, retryAfterMs: 0 });
      assert.equal(again.backend.jfox.store.get('SELECT passcode_hash FROM app_lock').passcode_hash, null);
    } finally {
      await again.backend.stop();
    }
  });
});

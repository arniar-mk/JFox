// Phone access (R37-R41, phone/): the listener on the home network, pairing, what a paired
// phone may reach, removal, and what the user keeps being one for both (R42, R43). The
// listener is on a loopback address here; which address it takes is tested on its own.
import assert from 'node:assert/strict';
import { request as httpRequest } from 'node:http';
import { after, before, describe, test } from 'node:test';
import { CODE_MS } from '../../dist/phone/access.js';
import { KNOWN_MS, lookOf, MAX_ASKING } from '../../dist/phone/devices.js';
import { WRONG_CODES } from '../../dist/phone/listener.js';
import { homeAddresses, isHomePeer } from '../../dist/phone/network.js';
import { installFromMock, jfoxClient, refused } from './client.mjs';
import { removeFolder } from './files.mjs';
import { startTestBackend } from './harness.mjs';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1';

/** Every phone of these tests is on the loopback address; the listener is told another one by this header. */
const FROM = 'x-test-from';
const peer = (request) => String(request.headers[FROM] ?? '192.168.7.1');
let nextHost = 10;

/** A phone: sends exactly the headers it is told to, and keeps the cookie it is given. Each has an address of its own. */
function phoneAt(address, from = '192.168.7.' + nextHost++) {
  const origin = new URL(address).origin;
  const { hostname, port, host } = new URL(address);
  const phone = {
    origin,
    code: new URL(address).pathname.slice(1),
    cookie: null,
    from,
    raw(method, path, { headers = {}, body, onAnswer } = {}) {
      return new Promise((resolve, reject) => {
        const all = { host, 'user-agent': IPHONE, [FROM]: phone.from, ...(phone.cookie ? { cookie: phone.cookie } : {}), ...(method === 'GET' || method === 'HEAD' ? {} : { origin, 'content-type': 'application/json' }), ...headers };
        for (const name of Object.keys(all)) if (all[name] === null) delete all[name];
        const outgoing = httpRequest({ hostname, port, method, path, headers: all, setHost: false, agent: false }, (answer) => {
          onAnswer?.(answer);
          const chunks = [];
          answer.on('data', (chunk) => chunks.push(chunk));
          answer.on('close', () => {
            const bytes = Buffer.concat(chunks);
            const set = answer.headers['set-cookie']?.[0];
            if (set) phone.cookie = set.split(';')[0];
            let json;
            try {
              json = JSON.parse(bytes.toString('utf8'));
            } catch {}
            resolve({ status: answer.statusCode, headers: answer.headers, bytes, text: bytes.toString('utf8'), json, error: json?.error, complete: answer.complete });
          });
        });
        outgoing.on('error', reject);
        outgoing.end(body === undefined ? undefined : JSON.stringify(body));
      });
    },
    get: (path, headers) => phone.raw('GET', path, { headers }),
    post: (path, body = {}, headers) => phone.raw('POST', path, { body, headers }),
    ask: (code = phone.code) => phone.post('/__jfox/pair/ask', { code }),
    state: async () => (await phone.get('/__jfox/pair/state')).json.state,
  };
  return phone;
}

describe('phone access', () => {
  let t, api;
  let clock = Date.parse('2026-12-22T08:00:00Z');
  let addresses = ['127.0.0.1'];
  const access = async () => (await api.get('/api/v1/jfox/phone-access')).json;
  /** A phone that scanned the code on the screen now and was allowed. */
  const paired = async () => {
    const phone = phoneAt((await access()).address);
    assert.equal((await phone.ask()).json.state, 'pending');
    const { devices } = await access();
    const device = devices.find((one) => one.state === 'pending');
    assert.equal((await api.post('/api/v1/jfox/phone-access/devices/' + device.id + '/approve')).status, 200);
    return Object.assign(phone, { id: device.id });
  };

  before(async () => {
    t = await startTestBackend({ jfox: { now: () => clock, phone: { addresses: () => addresses, ports: [0], lookEveryMs: 3_600_000, peer } } });
    api = jfoxClient(t.origin, t.gate);
    await installFromMock(api, t.mock, ['jfoxmock', 'jfoxmock-meta']);
    await api.get('/api/v1/jfox/home?kind=live-action');
  });
  after(() => t?.stop());

  test('off until turned on; without a home network it is on and says so', async () => {
    assert.deepEqual(await access(), { canManage: true, enabled: false, address: null, pairingUrl: null, devices: [] });
    assert.equal(t.backend.jfox.phone.origin, null);
    refused(await api.post('/api/v1/jfox/phone-access/enabled', { enabled: 'yes' }), 400, 'BAD_REQUEST');

    addresses = [];
    assert.deepEqual((await api.post('/api/v1/jfox/phone-access/enabled', { enabled: true })).json, { canManage: true, enabled: true, address: null, pairingUrl: null, devices: [] });
    // The Wi-Fi is back.
    addresses = ['127.0.0.1'];
    await t.backend.jfox.phone.look();
    const on = await access();
    assert.match(on.address, /^http:\/\/127\.0\.0\.1:\d+\/[A-HJ-NP-Z2-9]{6}$/);
    assert.equal(on.pairingUrl, on.address);
  });

  test('a phone nobody knows gets the pairing page and nothing else', async () => {
    const phone = phoneAt((await access()).address);
    for (const path of ['/', '/' + phone.code, '/anything']) {
      const page = await phone.get(path);
      assert.equal(page.status, 200);
      assert.match(page.text, /\/__jfox\/pair\/pair\.js/);
      assert.equal(page.headers['content-security-policy'], (await api.get('/')).headers.get('content-security-policy'));
    }
    for (const file of ['pair.js', 'pair.css']) assert.equal((await phone.get('/__jfox/pair/' + file)).status, 200);
    // What it puts on its Home Screen, named by both pages.
    const manifest = await phone.get('/__jfox/pair/app.webmanifest');
    assert.deepEqual([manifest.headers['content-type'], manifest.json.display, manifest.json.start_url], ['application/manifest+json; charset=utf-8', 'standalone', '/']);
    const icon = await phone.get(manifest.json.icons[0].src);
    assert.deepEqual([icon.status, icon.headers['content-type'], icon.bytes.readUInt32BE(16)], [200, 'image/png', 512]);
    const page = (await phone.get('/')).text;
    for (const link of ['rel="manifest" href="/__jfox/pair/app.webmanifest"', 'rel="apple-touch-icon" href="/__jfox/pair/icon.png"']) assert.ok(page.includes(link), link);
    for (const path of ['/assets/index.js', '/__jfox/env.json', '/__jfox/pair/../env.json', '/__jfox/vendor/hls/hls.min.js', '/api/v1/session', '/api/v1/jfox/catalog', '/api/v1/jfox/phone-access', '/api/v1/jfox/user-state']) {
      const answer = await phone.get(path);
      assert.ok([401, 404].includes(answer.status), path + ' ' + answer.status);
      assert.equal(answer.headers['set-cookie'], undefined);
    }
    assert.equal((await phone.get('/api/v1/jfox/catalog')).headers['x-jfox-unpaired'], '1');
    // A made-up cookie, and the secrets of the computer's own window, are nobody.
    for (const cookie of ['jfox_device=' + 'x'.repeat(43), t.gate]) assert.equal((await phone.get('/api/v1/jfox/catalog', { cookie })).status, 401);
  });

  test('pairing: the code, then 允许 on the computer; the code is good for one phone', async () => {
    const phone = phoneAt((await access()).address);
    assert.equal((await phone.ask('AAAAAA')).json.state, 'expired');
    assert.equal(phone.cookie, null);
    const asked = await phone.ask(phone.code.toLowerCase());
    assert.deepEqual(asked.json, { state: 'pending', name: 'iPhone' });
    assert.match(asked.headers['set-cookie'][0], /^jfox_device=[\w-]{43}; Path=\/; Max-Age=\d+; HttpOnly; SameSite=Strict$/);
    // Asking again is the same request; the page that waits still opens nothing.
    assert.deepEqual((await phone.ask()).json, { state: 'pending', name: 'iPhone' });
    assert.equal((await phone.get('/api/v1/jfox/catalog')).status, 401);

    const screen = await access();
    assert.equal(screen.devices.length, 1);
    assert.deepEqual({ ...screen.devices[0], id: 0 }, { id: 0, name: 'iPhone', kind: 'phone', state: 'pending', lastSeenAt: null, requestedAt: new Date(clock).toISOString() });
    assert.notEqual(screen.address, phone.origin + '/' + phone.code, 'a used code is replaced');
    assert.equal((await phoneAt(phone.origin + '/' + phone.code).ask()).json.state, 'expired');

    refused(await api.post('/api/v1/jfox/phone-access/devices/nobody/approve'), 404, 'NOT_FOUND');
    const allowed = await api.post('/api/v1/jfox/phone-access/devices/' + screen.devices[0].id + '/approve');
    assert.equal(allowed.json.devices[0].state, 'paired');
    assert.equal(await phone.state(), 'paired');
    assert.equal((await phone.get('/api/v1/jfox/catalog')).status, 200);
    // Scanning again leads home.
    const again = await phone.get('/' + phone.code);
    assert.deepEqual([again.status, again.headers.location], [302, '/']);
    // The token is not in the database, only its hash.
    const [row] = t.backend.jfox.store.all('SELECT * FROM devices');
    assert.ok(!Object.values(row).includes(phone.cookie.split('=')[1]));

    // Turned away: the phone hears no.
    const second = phoneAt((await access()).address);
    assert.equal((await second.ask()).json.name, 'iPhone (2)');
    const waiting = (await access()).devices.find((one) => one.state === 'pending');
    await api.post('/api/v1/jfox/phone-access/devices/' + waiting.id + '/decline');
    assert.equal(await second.state(), 'none');
    refused(await api.post('/api/v1/jfox/phone-access/devices/' + waiting.id + '/decline'), 404, 'NOT_FOUND');
  });

  test('codes and requests run out, wrong codes are not tried for ever, and not everyone waits at once', async () => {
    const first = (await access()).address;
    clock += CODE_MS;
    const next = (await access()).address;
    assert.notEqual(next, first);
    // The one before is still good: it may be half typed.
    const late = phoneAt(first);
    assert.equal((await late.ask()).json.state, 'pending');
    clock += CODE_MS + 1;
    assert.equal(await late.state(), 'none', 'a request does not wait for ever');
    clock += CODE_MS;
    assert.equal((await phoneAt(next).ask()).json.state, 'expired');

    const asked = [];
    for (let n = 0; n <= MAX_ASKING; n++) asked.push((await phoneAt((await access()).address).ask()).json.state);
    assert.deepEqual(asked, [...Array(MAX_ASKING).fill('pending'), 'later']);
    for (const device of (await access()).devices.filter((one) => one.state === 'pending')) await api.post('/api/v1/jfox/phone-access/devices/' + device.id + '/decline');

    clock += 60_000;
    const guesser = phoneAt((await access()).address);
    for (let n = 0; n < WRONG_CODES; n++) assert.equal((await guesser.ask('BBBBBB')).status, 403);
    assert.equal((await guesser.ask()).status, 429, 'not even the right one');
    clock += 60_000;
    assert.equal((await guesser.ask()).json.state, 'pending');
    await api.post('/api/v1/jfox/phone-access/devices/' + (await access()).devices.find((one) => one.state === 'pending').id + '/decline');
  });

  test('a paired phone browses and plays; it is told that it is a device, and never a secret of the computer', async () => {
    const phone = await paired();
    const catalog = await phone.get('/api/v1/jfox/catalog');
    assert.equal(catalog.json.client, 'device');
    assert.equal(catalog.json.capabilities.phoneAccess, true);
    assert.equal((await api.get('/api/v1/jfox/catalog')).json.client, 'computer');
    assert.equal((await phone.get('/__jfox/env.json')).json.backend, 'jfox');
    assert.equal((await phone.get('/')).status, 200);

    // A page that just loaded: many requests at once share one session.
    const answers = await Promise.all(['catalog', 'home?kind=live-action', 'sources', 'lock', 'titles/mock101', 'titles/mock101/streams'].map((path) => phone.get('/api/v1/jfox/' + path)));
    assert.deepEqual(answers.map((answer) => answer.status), Array(6).fill(200));
    const mp4 = answers[5].json.streams.find((stream) => stream.playback.mimeType === 'video/mp4');
    const play = await phone.get(mp4.playback.url);
    assert.equal(play.status, 307);
    assert.match(play.headers.location, /^\/api\/v1\/media\//);
    const part = await phone.get(play.headers.location, { range: 'bytes=0-99' });
    assert.deepEqual([part.status, part.bytes.length], [206, 100]);
    // The address belongs to this phone's session: the computer's window does not get it.
    assert.ok((await api.get(play.headers.location)).status >= 400);

    const home = await phone.get('/');
    for (const answer of [...answers, play, part, home]) {
      const seen = JSON.stringify(answer.headers) + answer.text;
      for (const secret of [t.gate.split('=')[1], 'hp_session', 'x-jfox-device']) assert.ok(!seen.includes(secret), secret);
    }
    assert.equal(answers[0].headers['content-security-policy'], (await api.get('/api/v1/jfox/catalog')).headers.get('content-security-policy'));
  });

  test('what is refused: another Host, another Origin, the computer\'s routes, upstream\'s and the shell\'s', async () => {
    const phone = await paired();
    const evil = 'http://evil.example';
    for (const host of ['evil.example', '127.0.0.1', 'localhost:' + new URL(phone.origin).port, new URL(t.origin).host]) assert.equal((await phone.get('/api/v1/jfox/catalog', { host })).status, 403, host);
    assert.equal((await phone.raw('GET', evil + '/api/v1/jfox/catalog')).status, 403);
    for (const origin of [evil, 'null', t.origin, null]) assert.equal((await phone.post('/api/v1/jfox/lock/lock', {}, { origin })).status, 403, String(origin));

    const names = { ':id': 'jfoxmock' };
    for (const { method, url } of t.backend.hooks.routesFor('computer')) {
      const path = url.replace(/:id/, names[':id']);
      const answer = await phone.raw(method, path, { body: method === 'GET' ? undefined : {} });
      assert.equal(answer.status, 404, method + ' ' + path);
      assert.equal(answer.error.code, 'NOT_FOUND');
    }
    assert.equal((await api.get('/api/v1/jfox/sources')).json.sources.length, 2, 'nothing was removed');
    for (const [method, path] of [['POST', '/api/v1/session/logout'], ['GET', '/api/v1/sources'], ['POST', '/api/v1/search'], ['PATCH', '/api/v1/settings'], ['GET', '/api/v1/jfox/%73ources'], ['GET', '/__jfox/debug/'], ['POST', '/'], ['OPTIONS', '/api/v1/jfox/catalog'], ['CONNECT', '/api/v1/jfox/catalog']]) {
      const answer = await phone.raw(method, path, { body: method === 'GET' ? undefined : {} }).catch(() => ({ status: 0 }));
      assert.ok([0, 404].includes(answer.status), method + ' ' + path + ' ' + answer.status);
    }
    // What a phone claims about itself does not go on to the application.
    const claimed = await phone.get('/api/v1/jfox/catalog', { 'x-jfox-device': 'x:y', 'x-jfox-internal': 'x', cookie: phone.cookie + '; ' + t.gate + '; hp_session=x' });
    assert.equal(claimed.json.client, 'device');
  });

  test('the application itself refuses the computer\'s routes to a phone, should the listener let one through', async () => {
    const target = t.backend.jfox.phone.target;
    const headers = { cookie: t.gate, 'x-jfox-device': target.deviceSecret + ':someone' };
    const listed = await fetch(t.origin + '/api/v1/jfox/network', { headers });
    assert.equal(listed.status, 404);
    assert.equal((await fetch(t.origin + '/api/v1/jfox/catalog', { headers }).then((answer) => answer.json())).client, 'device');
    assert.equal((await fetch(t.origin + '/api/v1/jfox/network', { headers: { cookie: t.gate, 'x-jfox-device': 'wrong:someone' } })).status, 200);
  });

  test('each has a lock of its own, and one passcode', async () => {
    const phone = await paired();
    const locked = async (client) => (await client.get('/api/v1/jfox/lock')).json.locked;
    await api.post('/api/v1/jfox/lock/passcode', { passcode: '2580' });
    assert.deepEqual([await locked(api), await locked(phone)], [false, true], 'a phone has to know a new passcode');
    refused(await phone.get('/api/v1/jfox/sources'), 423, 'LOCKED');
    refused(await phone.get('/api/v1/jfox/user-state'), 423, 'LOCKED');
    await api.post('/api/v1/jfox/lock/lock');
    assert.equal((await phone.post('/api/v1/jfox/lock/unlock', { passcode: '2580' })).json.locked, false);
    assert.deepEqual([await locked(api), await locked(phone)], [true, false], 'the computer stays locked');
    assert.equal((await phone.get('/api/v1/jfox/sources')).status, 200);
    await api.post('/api/v1/jfox/lock/unlock', { passcode: '2580' });
    await phone.post('/api/v1/jfox/lock/lock');
    assert.deepEqual([await locked(api), await locked(phone)], [false, true]);
    await api.post('/api/v1/jfox/lock/passcode', { passcode: null, current: '2580' });
    assert.equal(await locked(phone), false);
  });
  test('the same phone without its cookie: allowed once is allowed, with the code or just after', async () => {
    const phone = await paired();
    const count = (await access()).devices.length;
    /** The same phone in a view that has no cookie of the others: a scanner's, the browser, the Home Screen. */
    const view = (address) => phoneAt(address, phone.from);
    const works = async (one) => (await one.get('/api/v1/jfox/catalog')).status === 200;

    // Just let in: the page moves on to the browser, without a code or with the one it was opened with.
    const browser = view(phone.origin + '/' + phone.code);
    const moved = await browser.ask('');
    assert.deepEqual([moved.status, moved.json], [200, { state: 'paired', name: (await access()).devices.find((device) => device.id === phone.id).name }]);
    assert.match(moved.headers['set-cookie'][0], /^jfox_device=[\w-]{43}; Path=\/; Max-Age=\d+; HttpOnly; SameSite=Strict$/);
    const typed = view(phone.origin + '/' + phone.code);
    assert.equal((await typed.ask()).json.state, 'paired');
    assert.deepEqual([await works(phone), await works(browser), await works(typed)], [true, true, true]);

    // Later the address says nothing any more: the code on the screen does, and is used up.
    clock += 2 * CODE_MS;
    const later = view(phone.origin + '/' + phone.code);
    assert.deepEqual((await later.ask('')).json, { state: 'none', name: null });
    assert.equal((await later.ask()).json.state, 'expired');
    assert.equal(later.cookie, null);
    const { address } = await access();
    later.code = new URL(address).pathname.slice(1);
    assert.equal((await later.ask()).json.state, 'paired');
    assert.notEqual((await access()).address, address);
    assert.deepEqual([await works(later), await works(phone)], [true, true]);

    // Still one device on the computer; another sort of device, or another address, has to be allowed.
    assert.equal((await access()).devices.length, count);
    for (const other of [Object.assign(view((await access()).address), { agent: 'Mozilla/5.0 (Linux; Android 15; Pixel 9) Chrome/140 Mobile Safari/537.36' }), phoneAt((await access()).address)]) {
      other.code = new URL((await access()).address).pathname.slice(1);
      const asked = await other.post('/__jfox/pair/ask', { code: other.code }, other.agent ? { 'user-agent': other.agent } : {});
      assert.equal(asked.json.state, 'pending');
      const waiting = (await access()).devices.find((device) => device.state === 'pending');
      await api.post('/api/v1/jfox/phone-access/devices/' + waiting.id + '/decline');
    }

    // Removed: all of its views at once, and it has to ask again.
    await api.post('/api/v1/jfox/phone-access/devices/' + phone.id + '/remove');
    assert.deepEqual([await works(phone), await works(browser), await works(typed), await works(later)], [false, false, false, false]);
    assert.equal((await view(phone.origin + '/').ask('')).json.state, 'none');
    const again = view((await access()).address);
    assert.equal((await again.ask()).json.state, 'pending');
    // The scanner's page asked, the browser goes on with it: one request, and one 允许 for both.
    const second = view(phone.origin + '/' + again.code);
    assert.equal((await second.ask()).json.state, 'pending');
    const pending = (await access()).devices.filter((device) => device.state === 'pending');
    assert.equal(pending.length, 1);
    await api.post('/api/v1/jfox/phone-access/devices/' + pending[0].id + '/approve');
    assert.deepEqual([await again.state(), await second.state()], ['paired', 'paired']);
    await api.post('/api/v1/jfox/phone-access/devices/' + pending[0].id + '/remove');
  });

  test('an address that went to another phone, or was not used for long, says nothing', async () => {
    const first = await paired();
    const second = await paired();
    // The router gave the first one's address to the second; the first is elsewhere now.
    second.from = first.from;
    assert.equal((await second.get('/api/v1/jfox/catalog')).status, 200);
    const names = Object.fromEntries((await access()).devices.map((device) => [device.id, device.name]));
    const scan = async (from) => {
      const view = phoneAt((await access()).address, from);
      return (await view.ask()).json;
    };
    assert.deepEqual(await scan(first.from), { state: 'paired', name: names[second.id] });
    clock += KNOWN_MS + 1;
    assert.equal((await scan(first.from)).state, 'pending');
    for (const device of (await access()).devices.filter((one) => one.state === 'pending')) await api.post('/api/v1/jfox/phone-access/devices/' + device.id + '/decline');
    // Its cookie is as good as before.
    assert.equal((await second.get('/api/v1/jfox/catalog')).status, 200);
  });

  test('a phone scanned over and over keeps its other views, up to twenty', async () => {
    const phone = await paired();
    const views = [];
    for (let n = 0; n < 22; n++) {
      clock += 61_000;
      // The browser is used now and then, the scanner's views never again.
      assert.equal((await phone.get('/api/v1/jfox/catalog')).status, 200, 'view ' + n);
      const view = phoneAt((await access()).address, phone.from);
      assert.equal((await view.ask()).json.state, 'paired');
      views.push(view);
    }
    const states = [];
    for (const view of views) states.push(await view.state());
    assert.deepEqual(states, [...Array(3).fill('none'), ...Array(19).fill('paired')]);
  });

  test('the list on a phone: the paired ones, itself marked, and no way to let another in', async () => {
    const phone = await paired();
    const seen = (await phone.get('/api/v1/jfox/phone-access')).json;
    assert.deepEqual([seen.canManage, seen.enabled, seen.address, seen.pairingUrl], [false, true, null, null]);
    assert.deepEqual(seen.devices.filter((device) => device.current).map((device) => device.id), [phone.id]);
    assert.ok(seen.devices.every((device) => device.state === 'paired'));
  });

  test('removal ends what the phone has open, its media addresses too', async () => {
    const phone = await paired();
    const streams = (await phone.get('/api/v1/jfox/titles/mock101/streams')).json.streams;
    const media = (await phone.get(streams.find((stream) => stream.playback.mimeType === 'video/mp4').playback.url)).headers.location;
    assert.equal((await phone.get(media, { range: 'bytes=0-9' })).status, 206);
    let opened;
    const open = new Promise((resolve) => (opened = resolve));
    const events = phone.raw('GET', '/api/v1/jfox/events', { onAnswer: opened });
    const stream = await open;
    assert.equal(stream.headers['content-type'], 'text/event-stream; charset=utf-8');
    const session = t.backend.jfox.phone.listener.channels.get(phone.id).session;

    const after = await api.post('/api/v1/jfox/phone-access/devices/' + phone.id + '/remove');
    assert.ok(!after.json.devices.some((device) => device.id === phone.id));
    assert.equal((await events).complete, false, 'the event stream was cut');
    assert.equal((await phone.get('/api/v1/jfox/catalog')).status, 401);
    assert.equal((await phone.get(media, { range: 'bytes=0-9' })).status, 401);
    assert.equal(await phone.state(), 'none');
    // Even with its old session at the application's own door the address is gone.
    assert.ok((await fetch(t.origin + media, { headers: { cookie: t.gate + '; hp_session=' + session, range: 'bytes=0-9' } })).status >= 400);
    assert.equal((await api.get('/api/v1/jfox/catalog')).status, 200);
  });

  test('R42, R43: one document for all; a change made to an older one is not written', async () => {
    const phone = await paired();
    const path = '/api/v1/jfox/user-state';
    assert.deepEqual((await api.get(path)).json, { revision: 0, state: null });
    const topics = [];
    const stop = t.backend.jfox.events.listen((topic) => topics.push(topic));
    const first = clock;
    assert.deepEqual((await api.post(path, { base: 0, state: { version: 1, favourites: ['JFX-204'] } })).json, { revision: first, saved: true });
    assert.deepEqual((await phone.get(path)).json, { revision: first, state: { version: 1, favourites: ['JFX-204'] } });
    assert.deepEqual((await phone.get(path + '?since=' + first)).json, { revision: first });
    assert.deepEqual((await phone.post(path, { base: first, state: { version: 1, favourites: [] } })).json, { revision: first + 1, saved: true });
    assert.deepEqual((await api.post(path, { base: first, state: { version: 1 } })).json, { revision: first + 1, state: { version: 1, favourites: [] }, saved: false });
    assert.deepEqual(topics, ['user-state', 'user-state']);
    stop();
    for (const bad of [{ base: -1, state: {} }, { base: 1.5, state: {} }, { base: 2 }, { base: 2, state: [] }]) refused(await api.post(path, bad), 400, 'BAD_REQUEST');
    refused(await api.get(path + '?since=x'), 400, 'BAD_REQUEST');
  });

  test('another address: the listener moves along, and the phones stay allowed', async () => {
    const phone = await paired();
    const before = t.backend.jfox.phone.origin;
    addresses = [];
    await t.backend.jfox.phone.look();
    assert.equal((await access()).address, null);
    await assert.rejects(phone.get('/'));
    addresses = ['127.0.0.1'];
    await t.backend.jfox.phone.look();
    assert.equal(t.backend.jfox.phone.origin, before, 'the port is kept');
    assert.equal((await phone.get('/api/v1/jfox/catalog')).status, 200);
  });

  test('switched off nothing listens; after a restart it is as it was left', async () => {
    const phone = await paired();
    await t.stop.call({});
    await assert.rejects(phone.get('/'));
    // The data went with that backend: a fresh one, on a directory of its own.
    const { mkdtempSync, realpathSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const userData = realpathSync(mkdtempSync(join(tmpdir(), 'jfox-backend-')));
    const options = { userData, jfox: { now: () => clock, phone: { addresses: () => ['127.0.0.1'], ports: [0], lookEveryMs: 3_600_000, peer } } };
    try {
      t = await startTestBackend(options);
      api = jfoxClient(t.origin, t.gate);
      await api.post('/api/v1/jfox/phone-access/enabled', { enabled: true });
      const kept = await paired();
      await t.stop();
      t = await startTestBackend(options);
      api = jfoxClient(t.origin, t.gate);
      assert.equal((await access()).enabled, true);
      assert.equal(t.backend.jfox.phone.origin, kept.origin);
      assert.equal((await kept.get('/api/v1/jfox/catalog')).status, 200, 'the phone is still allowed');
      const off = await api.post('/api/v1/jfox/phone-access/enabled', { enabled: false });
      assert.deepEqual([off.json.enabled, off.json.address, off.json.devices.length], [false, null, 1]);
      await assert.rejects(kept.get('/'));
      assert.equal((await api.get('/api/v1/jfox/catalog')).status, 200, 'the computer goes on');
    } finally {
      await t.stop();
      await removeFolder(userData);
    }
  });
});

describe('phone access: names and addresses', () => {
  test('only addresses a phone can reach, the home network\'s first', () => {
    const v4 = (address, internal = false) => ({ address, family: 'IPv4', internal, netmask: '255.255.255.0', mac: '', cidr: null });
    assert.deepEqual(
      homeAddresses({
        lo0: [v4('127.0.0.1', true)],
        utun4: [v4('10.8.0.2')],
        bridge100: [v4('192.168.64.1')],
        'vEthernet (WSL)': [v4('172.20.0.1')],
        en7: [v4('10.0.0.5')],
        en0: [{ address: 'fe80::1', family: 'IPv6', internal: false }, v4('192.168.1.69')],
        en5: [v4('169.254.3.3'), v4('203.0.113.9'), v4('100.64.0.3'), v4('172.32.0.1')],
        'Wi-Fi': [v4('172.16.3.4')],
      }),
      ['192.168.1.69', '10.0.0.5', '172.16.3.4'],
    );
    for (const yes of ['192.168.1.20', '::ffff:10.0.0.9', '127.0.0.1']) assert.equal(isHomePeer(yes), true, yes);
    for (const no of ['203.0.113.9', '::1', 'fd00::1', '100.64.0.3', '172.32.0.1', '', undefined]) assert.equal(isHomePeer(no), false, String(no));
  });

  test('a device is called by its sort, never by its own words', () => {
    assert.deepEqual(lookOf(IPHONE), { name: 'iPhone', kind: 'phone' });
    const mac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.5 Safari/605.1.15';
    assert.deepEqual([lookOf(mac), lookOf(mac, true)], [{ name: 'Mac', kind: 'computer' }, { name: 'iPad', kind: 'tablet' }]);
    assert.deepEqual(lookOf('Mozilla/5.0 (Linux; Android 10; K) Chrome/131.0.0.0 Mobile Safari/537.36'), { name: 'Android', kind: 'phone' });
    assert.deepEqual(lookOf('Mozilla/5.0 (Linux; Android 10; K) Chrome/131.0.0.0 Safari/537.36'), { name: 'Android', kind: 'tablet' });
    assert.deepEqual(lookOf('<b>hello</b>'), { name: 'Phone', kind: 'phone' });
  });
});

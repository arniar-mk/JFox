// Milestone M4, "Media proxy and HLS", on route P.
//
// Reader, media choices, token issue and renew, and GET/HEAD of proxied media for MP4
// and encrypted HLS. All of it is upstream's own code: the routes of buildApp, the
// catalog, and the unmodified media module (backend/apps/api/src/media.ts). The core
// adds nothing but the wiring. The origin is the mock source's media hosts; what they
// serve is the committed test clip (colour bars and beeps), so every byte that comes
// out of the proxy can be compared with a file in tools/mock-source/media.
//
// The client in these tests does what a video element or hls.js does: it sends the
// session cookie and, at most, a Range header. It never sees an address of the origin.
//
// Two tests are named "DIFFERS FROM THE PLAN" and "UPSTREAM DEFECT". They assert what
// upstream's code does where that is not what the plan expects; packages/core/README.md
// explains both.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createDecipheriv, createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { VolumeKey } from '@hentai-park/api/data-key';
import { MediaProxy } from '@hentai-park/api/media';
import {
  apiClient,
  CDN,
  createCore,
  desktopRoot,
  directClient,
  installFromRepository,
  makeDirs,
  mediaDir,
  mediaManifest,
  mockRequests,
  processesMentioning,
  routeP,
  runtimeLabel,
  SITE,
  sleep,
  startMock,
} from './helpers.mjs';

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const errorOf = (response) => [response.status, response.error?.code];
const fixture = (...parts) => fs.readFileSync(path.join(mediaDir, ...parts));
const variantOf = (name) => mediaManifest.variants.find((variant) => variant.name === name);
const REFERER = SITE + '/';
/** Marks the few requests this file sends to the mock itself, so that the core's own can be told apart. */
const DIRECT = { 'x-sent-by-the-test': 'direct' };
const HOUR = 3_600_000;

/** The only kind of address a rewritten playlist may contain: this token, one opaque resource id. */
const MEDIA_ADDRESS = /^\/api\/v1\/media\/([A-Za-z0-9_-]{43})\?resource=([A-Za-z0-9_-]{22})$/;
/** Things that would give the origin away if they appeared in anything the client receives. */
const ORIGIN_TRACES = ['jfox-mock.test', 'http:', 'https:', 'sig=', 'exp=', '.m3u8', '.ts', '.mp4', '/key'];

const haveFfprobe = spawnSync('ffprobe', ['-version'], { encoding: 'utf8' }).status === 0;
/**
 * Runs ffprobe on an address of the core (loopback only) and returns its JSON report.
 * Asynchronous on purpose: the core that answers it lives in this very process.
 */
function ffprobe(address, cookie, extra = []) {
  const run = (options) =>
    new Promise((resolve, reject) => {
      const args = ['-v', 'error', '-headers', `Cookie: ${cookie}\r\n`, ...options, '-count_frames', '-select_streams', 'v:0', '-show_entries', 'stream=codec_name,width,height,nb_read_frames:format=format_name,duration', '-of', 'json', address];
      // No proxy variable reaches the child: it may talk to 127.0.0.1 and to nothing else.
      const child = spawn('ffprobe', args, { stdio: ['ignore', 'pipe', 'pipe'], env: { PATH: process.env.PATH, no_proxy: '*' } });
      let out = '';
      let err = '';
      child.stdout.on('data', (chunk) => (out += chunk));
      child.stderr.on('data', (chunk) => (err += chunk));
      const timer = setTimeout(() => child.kill('SIGKILL'), 60_000);
      child.once('error', reject);
      child.once('close', (code) => {
        clearTimeout(timer);
        resolve({ code, out, err });
      });
    });
  return (async () => {
    let result = await run(extra);
    // Older builds do not know -extension_picky; newer ones need it for segment addresses without ".ts".
    if (result.code !== 0 && /extension_picky/.test(result.err)) result = await run(extra.filter((value, index) => value !== '-extension_picky' && extra[index - 1] !== '-extension_picky'));
    assert.equal(result.code, 0, result.err);
    return JSON.parse(result.out);
  })();
}

function decrypt(bytes, key, iv) {
  const decipher = createDecipheriv('aes-128-cbc', key, iv);
  return Buffer.concat([decipher.update(bytes), decipher.final()]);
}
/** HLS without an IV attribute: the IV of a segment is its media sequence number. */
const sequenceIv = (n) => {
  const iv = Buffer.alloc(16);
  iv.writeUInt32BE(n, 12);
  return iv;
};
const isTransportStream = (bytes) => bytes.length > 376 && bytes.length % 188 === 0 && [0, 188, 376, bytes.length - 188].every((at) => bytes[at] === 0x47);

/** Splits a rewritten playlist into what the tests look at, and checks that it holds no other address. */
function readPlaylist(text, token) {
  const lines = text.split('\n');
  const addresses = lines.filter((line) => line && !line.startsWith('#'));
  const attributes = [...text.matchAll(/URI="([^"]*)"/g)].map((match) => match[1]);
  for (const address of [...addresses, ...attributes]) {
    const match = MEDIA_ADDRESS.exec(address);
    assert.ok(match, `not a proxied address: ${address}`);
    assert.equal(match[1], token, 'a playlist only refers to its own token');
  }
  for (const trace of ORIGIN_TRACES) assert.ok(!text.includes(trace), `the playlist contains "${trace}"`);
  const iv = /#EXT-X-KEY:[^\n]*IV=0x([0-9a-fA-F]{32})/.exec(text)?.[1];
  return { lines, addresses, keyAddress: attributes[0], iv: iv ? Buffer.from(iv, 'hex') : null, resourceIds: [...addresses, ...attributes].map((address) => MEDIA_ADDRESS.exec(address)[2]) };
}

describe(`M4 media proxy and HLS on route P (${runtimeLabel})`, () => {
  let mock, dirs, core, api, origin;
  /** Every token issued in this file, to prove later that none was written to the log. */
  const issued = new Set();

  const reader = async (workId, client = api) => {
    const response = await client.get(`/api/v1/reader/jfoxmock/${workId}/_`);
    assert.equal(response.status, 200, response.text);
    return response.json;
  };
  const choices = async (workId, client = api) => {
    const response = await client.get(`/api/v1/works/jfoxmock/${workId}/media-choices/_`);
    assert.equal(response.status, 200, response.text);
    return response.json.items;
  };
  const labelled = (list, label) => {
    const found = list.find((item) => item.label === label);
    assert.ok(found, `no choice "${label}" among ${list.map((item) => item.label).join(', ')}`);
    return found;
  };
  const tokenFor = async (authorization, client = api) => {
    const response = await client.post('/api/v1/media/tokens', authorization);
    assert.equal(response.status, 200, response.text);
    issued.add(response.json.token);
    return response.json.token;
  };
  const media = (token, options, client = api) => client.bytes(`/api/v1/media/${token}`, options);
  const range = (token, value, client = api) => media(token, { headers: { range: value } }, client);
  /** Sequence number of the mock's newest log entry; requestsSince(mark) is what arrived after it. */
  const mark = async () => (await mock.control('GET', '/log')).entries.at(-1)?.seq ?? 0;
  const requestsSince = (seq, host) => mockRequests(mock, `&since=${seq}${host ? `&host=${host}` : ''}`);
  const brief = (rows) => rows.map((row) => [row.host.split('.')[0], row.method, row.path.split('?')[0], row.status]);
  const summary = () => mock.control('GET', '/summary');

  before(async () => {
    mock = await startMock();
    dirs = makeDirs('m4');
    core = await createCore({ dataDir: dirs.dataDir, keyDir: dirs.keyDir, network: routeP(mock) });
    ({ origin } = await core.listen());
    api = apiClient(origin);
    await installFromRepository(api, mock, 'jfoxmock');
    await installFromRepository(api, mock, 'jfoxmock-meta');
  });
  /** A token that is still good when the last test ends: closing the core must end it. */
  let lastToken;
  after(async () => {
    const sessionId = api?.cookies.get('hp_session');
    if (lastToken) assert.equal((await core.media.renew(lastToken, sessionId)).token, lastToken);
    await core?.close();
    if (lastToken) await assert.rejects(core.media.renew(lastToken, sessionId), { code: 'NOT_FOUND' }, 'closing the core revokes every token');
    await mock?.close();
    const left = dirs ? processesMentioning(dirs.root) : [];
    dirs?.remove();
    assert.deepEqual(left, [], 'a plugin runner of this test is still running');
  });

  test('the media code is upstream\'s own, byte for byte, and the core hands out the one proxy the routes use', () => {
    const lock = JSON.parse(fs.readFileSync(path.join(desktopRoot, 'UPSTREAM.lock.json'), 'utf8'));
    for (const name of ['media.ts', 'hls-resource.ts', 'media-options.ts', 'album-resource.ts', 'shared-requests.ts', 'content-routes.ts']) {
      const entry = lock.files.find((file) => file.path === 'backend/apps/api/src/' + name);
      assert.deepEqual([entry.status, entry.patch ?? null], ['unmodified', null], name);
      assert.equal(sha256(fs.readFileSync(path.join(desktopRoot, entry.path))), entry.upstreamSha256, `${name} is upstream's file at ${lock.upstream.commit.slice(0, 7)}`);
    }
    // The catalog differs in how many places in lists it keeps, and in nothing else.
    const catalog = lock.files.find((file) => file.path === 'backend/apps/api/src/catalog.ts');
    assert.deepEqual([catalog.status, catalog.patch], ['patched', 'P10']);
    assert.ok(core.media instanceof MediaProxy);
  });

  // --- reader and media choices ---------------------------------------------------------

  test('reader: the authorisation of the preferred stream, its format and the choices; no origin address reaches the client', async () => {
    const before = await mark();
    const response = await api.get('/api/v1/reader/jfoxmock/m101/_');
    assert.equal(response.status, 200);
    const body = response.json;
    assert.deepEqual([body.source, body.workId, body.chapterId, body.mediaKind, body.format, body.title], ['jfoxmock', 'm101', '_', 'video', 'hls', 'カラーバーの午後']);
    assert.deepEqual(Object.keys(body.mediaAuthorization).sort(), ['authorizationId', 'resourceKey', 'source']);
    assert.deepEqual([body.mediaAuthorization.source, body.mediaAuthorization.resourceKey], ['jfoxmock', 'chapter:["jfoxmock","m101","_"]']);
    assert.match(body.mediaAuthorization.authorizationId, /^[\w-]{32}$/);
    assert.deepEqual(
      body.mediaChoices.map((choice) => [choice.id, choice.label, choice.quality, choice.format, choice.preferred]),
      [
        ['0', 'HLS 360p/720p (AES-128)', 720, 'hls', true],
        ['1', 'MP4 720p', 720, 'mp4', false],
        ['2', 'MP4 360p (cdn → cdn2)', 360, 'mp4', false],
      ],
    );
    const authorizations = [body.mediaAuthorization, ...body.mediaChoices.map((choice) => choice.mediaAuthorization)];
    assert.equal(new Set(authorizations.map((item) => item.authorizationId)).size, 4, 'every choice has an authorisation of its own');
    assert.deepEqual(body.subtitles, []);
    // The stream addresses stay in the core: the client gets authorisations, nothing else.
    for (const trace of ORIGIN_TRACES) assert.ok(!response.text.includes(trace), `the reader answer contains "${trace}"`);
    // One call of the plugin's videos(), no request to a media host yet.
    assert.deepEqual(brief(await requestsSince(before)).filter((row) => row[2] !== '/api/title/m101'), [['site', 'GET', '/api/videos/m101', 200]]);
  });

  test('reader: an unknown work loads its detail first; a missing work, a missing chapter and a metadata-only source have nothing to play', async () => {
    const before = await mark();
    const body = await reader('m102');
    assert.deepEqual([body.workId, body.mediaKind, body.format, body.mediaChoices.length], ['m102', 'video', 'hls', 3]);
    assert.deepEqual(brief(await requestsSince(before)), [['site', 'GET', '/api/title/m102', 200], ['site', 'GET', '/api/videos/m102', 200]]);
    assert.deepEqual(errorOf(await api.get('/api/v1/reader/jfoxmock/m999/_')), [404, 'NOT_FOUND']);
    assert.deepEqual(errorOf(await api.get('/api/v1/reader/jfoxmock/m102/no-such-chapter')), [404, 'NOT_FOUND']);
    // A work of a metadata-only source has no chapter to read (the reader stops there) and no streams.
    assert.deepEqual(errorOf(await api.get('/api/v1/reader/jfoxmock-meta/m111/_')), [404, 'NOT_FOUND']);
    assert.deepEqual(errorOf(await api.get('/api/v1/works/jfoxmock-meta/m111/media-choices/_')), [422, 'UNSUPPORTED']);
    assert.deepEqual(errorOf(await api.get('/api/v1/reader/not-installed/m101/_')), [409, 'CONFIG']);
  });

  test('media-choices: the HLS variants one by one and the MP4 streams, each with its own authorisation', async () => {
    const before = await mark();
    const response = await api.get('/api/v1/works/jfoxmock/m101/media-choices/_');
    assert.equal(response.status, 200);
    assert.deepEqual(
      response.json.items.map((item) => [item.id, item.label, item.quality, item.format, item.preferred, item.mirrors, item.mirrorAuthorizations.length]),
      [
        ['0', '720P', 720, 'hls', true, 1, 1],
        ['1', '360P', 360, 'hls', false, 1, 1],
        ['2', 'MP4 720p', 720, undefined, false, 1, 1],
        ['3', 'MP4 360p (cdn → cdn2)', 360, undefined, false, 1, 1],
      ],
    );
    for (const item of response.json.items) assert.match(item.mediaAuthorization.authorizationId, /^[\w-]{32}$/);
    for (const trace of ORIGIN_TRACES) assert.ok(!response.text.includes(trace), `the media-choices answer contains "${trace}"`);
    // To list the variants the catalog reads the master playlist itself, with the plugin's Referer.
    const requests = await requestsSince(before);
    assert.deepEqual(brief(requests), [['site', 'GET', '/api/videos/m101', 200], ['cdn', 'GET', '/hls/m101/master.m3u8', 200]]);
    assert.equal(requests[1].headers.referer, REFERER);
    assert.deepEqual(errorOf(await api.get('/api/v1/works/jfoxmock/m999/media-choices/_')), [404, 'NOT_FOUND']);
  });

  // --- tokens -----------------------------------------------------------------------------

  test('token issue: a 32-byte capability for two hours; incomplete, mismatched and cross-origin requests are refused', async () => {
    const { mediaAuthorization } = await reader('m101');
    const before = Date.now();
    const response = await api.post('/api/v1/media/tokens', mediaAuthorization);
    assert.equal(response.status, 200);
    assert.deepEqual(Object.keys(response.json).sort(), ['expiresAt', 'requestId', 'token']);
    assert.match(response.json.token, /^[A-Za-z0-9_-]{43}$/, '32 random bytes, base64url');
    assert.equal(Buffer.from(response.json.token, 'base64url').length, 32);
    assert.ok(response.json.expiresAt >= before + 2 * HOUR && response.json.expiresAt <= Date.now() + 2 * HOUR, 'valid for two hours');
    issued.add(response.json.token);
    assert.equal((await media(response.json.token, { method: 'HEAD' })).status, 200);

    assert.deepEqual(errorOf(await api.post('/api/v1/media/tokens', { source: 'jfoxmock' })), [400, 'BAD_REQUEST']);
    assert.deepEqual(errorOf(await api.post('/api/v1/media/tokens', { ...mediaAuthorization, resourceKey: 'chapter:["jfoxmock","m102","_"]' })), [404, 'NOT_FOUND']);
    assert.deepEqual(errorOf(await api.post('/api/v1/media/tokens', { ...mediaAuthorization, source: 'jfoxmock-meta' })), [404, 'NOT_FOUND']);
    assert.deepEqual(errorOf(await api.post('/api/v1/media/tokens', { ...mediaAuthorization, authorizationId: 'A'.repeat(32) })), [404, 'NOT_FOUND']);
    assert.deepEqual(errorOf(await api.post('/api/v1/media/tokens', mediaAuthorization, { origin: 'https://site.jfox-mock.test' })), [403, 'ORIGIN_FORBIDDEN']);
    // Not a token, or not a resource id, by shape.
    assert.deepEqual(errorOf(await media('a'.repeat(300))), [400, 'BAD_REQUEST']);
    assert.deepEqual(errorOf(await api.bytes(`/api/v1/media/${response.json.token}?resource=a/b`)), [400, 'BAD_REQUEST']);
    assert.deepEqual(errorOf(await media('A'.repeat(43))), [404, 'NOT_FOUND']);
    // A page of another site cannot use the token even with the cookie (and the cookie is SameSite=Strict).
    assert.deepEqual(errorOf(await media(response.json.token, { headers: { 'sec-fetch-site': 'cross-site' } })), [403, 'ORIGIN_FORBIDDEN']);
  });

  test('token lifetime: it ends when it is neither read nor renewed; a read or a renew extends it to two hours; at most four hours at issue', async () => {
    const { mediaChoices } = await reader('m101');
    const authorization = mediaChoices[1].mediaAuthorization;
    const sessionId = api.cookies.get('hp_session');
    // The route always asks for the default lifetime. To see a token end without waiting
    // two hours, the same two upstream objects the route uses are called with ttlMs.
    const grant = await core.catalog.authorize(authorization.source, authorization.resourceKey, authorization.authorizationId, sessionId);
    const short = async () => {
      const { token, expiresAt } = await core.media.issue({ ...grant, ttlMs: 1000 });
      assert.ok(expiresAt <= Date.now() + 1000);
      issued.add(token);
      return token;
    };
    const [untouched, renewed, read] = [await short(), await short(), await short()];
    const long = await core.media.issue({ ...grant, ttlMs: 100 * HOUR });
    issued.add(long.token);
    assert.ok(long.expiresAt <= Date.now() + 4 * HOUR && long.expiresAt > Date.now() + 4 * HOUR - 5000, 'a longer request is cut to four hours');

    const before = Date.now();
    const renewal = await api.post(`/api/v1/media/${renewed}/renew`, {});
    assert.equal(renewal.status, 200);
    assert.deepEqual([renewal.json.token, renewal.json.changed], [renewed, false]);
    assert.ok(renewal.json.expiresAt >= before + 2 * HOUR && renewal.json.expiresAt <= Date.now() + 2 * HOUR);
    assert.equal((await range(read, 'bytes=0-9')).status, 206);

    await sleep(1200);
    assert.deepEqual(errorOf(await media(untouched)), [404, 'NOT_FOUND']);
    assert.deepEqual(errorOf(await api.post(`/api/v1/media/${untouched}/renew`, {})), [404, 'NOT_FOUND']);
    assert.equal((await range(renewed, 'bytes=0-9')).status, 206, 'renewed in time');
    assert.equal((await range(read, 'bytes=0-9')).status, 206, 'every read extends the lifetime');
    // Renewing never shortens: the four-hour token keeps its end.
    assert.equal((await api.post(`/api/v1/media/${long.token}/renew`, {})).json.expiresAt, long.expiresAt);
  });

  // --- MP4 --------------------------------------------------------------------------------

  test('MP4: HEAD gives the size; a Range request returns 206 with bytes equal to the fixture; the whole file has the fixture\'s hash', async () => {
    const file = fixture('mp4', '720p.mp4');
    const { mp4 } = variantOf('720p');
    assert.deepEqual([file.length, sha256(file)], [mp4.bytes, mp4.sha256], 'the committed fixture is the one in the manifest');
    const before = await mark();
    // A cookie for the media host itself goes into the source's cookie jar (the sealed
    // private state shows it there). Media requests to that host must not carry it.
    await core.host.setCookies('jfoxmock', [{ name: 'jar_probe', value: 'not-for-media-requests', domain: 'cdn.jfox-mock.test' }]);
    const sealed = fs.readFileSync(path.join(core.paths.privateState, 'jfoxmock.json'), 'utf8');
    const jar = JSON.parse(new VolumeKey(fs.readFileSync(path.join(dirs.keyDir, 'instance.key'))).open('host:jfoxmock', sealed)).cookies.cookies;
    assert.deepEqual(jar.filter((cookie) => cookie.key === 'jar_probe').map((cookie) => [cookie.domain, cookie.value]), [['cdn.jfox-mock.test', 'not-for-media-requests']]);
    const token = await tokenFor(labelled((await reader('m103')).mediaChoices, 'MP4 720p').mediaAuthorization);

    const head = await media(token, { method: 'HEAD' });
    assert.deepEqual([head.status, head.headers.get('content-type'), head.headers.get('content-length'), head.headers.get('accept-ranges'), head.bytes.length], [200, 'video/mp4', String(file.length), 'bytes', 0]);

    const part = await media(token, { headers: { range: 'bytes=1000-65535', 'accept-language': 'xx-CLIENT', 'x-client-secret': 'must-not-leave', authorization: 'Bearer client', referer: origin + '/player' } });
    assert.deepEqual([part.status, part.headers.get('content-range'), part.headers.get('content-length'), part.headers.get('content-type')], [206, `bytes 1000-65535/${file.length}`, '64536', 'video/mp4']);
    assert.ok(part.bytes.equals(file.subarray(1000, 65536)), 'the bytes of the range are the fixture\'s');
    // What every media answer carries: not cacheable, not embeddable from another origin.
    assert.deepEqual([part.headers.get('cache-control'), part.headers.get('cross-origin-resource-policy'), part.headers.get('x-content-type-options')], ['private, no-store', 'same-origin', 'nosniff']);

    const tail = await range(token, 'bytes=-4096');
    assert.deepEqual([tail.status, tail.headers.get('content-range')], [206, `bytes ${file.length - 4096}-${file.length - 1}/${file.length}`]);
    assert.ok(tail.bytes.equals(file.subarray(file.length - 4096)));
    const open = await range(token, 'bytes=2000000-');
    assert.deepEqual([open.status, open.bytes.length], [206, file.length - 2000000]);
    assert.ok(open.bytes.equals(file.subarray(2000000)));
    const beyond = await range(token, `bytes=${file.length}-`);
    assert.deepEqual([beyond.status, beyond.headers.get('content-range')], [416, `bytes */${file.length}`]);

    const whole = await media(token);
    assert.deepEqual([whole.status, whole.headers.get('content-length'), whole.bytes.length], [200, String(file.length), file.length]);
    assert.equal(sha256(whole.bytes), mp4.sha256);

    // What the origin saw: the plugin's Referer, the core's User-Agent and the Range. Nothing
    // the client sent travelled on, and not the jar's cookie for this very host.
    const requests = (await requestsSince(before, 'cdn.jfox-mock.test')).filter((row) => row.path.startsWith('/mp4/m103/720p.mp4?'));
    assert.deepEqual(requests.map((row) => [row.method, row.status, row.headers.range ?? null]), [
      ['HEAD', 200, null],
      ['GET', 206, 'bytes=1000-65535'],
      ['GET', 206, 'bytes=-4096'],
      ['GET', 206, 'bytes=2000000-'],
      ['GET', 416, `bytes=${file.length}-`],
      ['GET', 200, null],
    ]);
    for (const row of requests) {
      assert.deepEqual([row.headers.referer, row.headers['user-agent']], [REFERER, core.userAgent]);
      assert.deepEqual(Object.keys(row.headers).filter((name) => !['user-agent', 'referer', 'range', 'host', 'connection'].includes(name)), [], 'no other header reaches the media host');
    }

    // A video element asks for several ranges at once.
    const starts = [0, 262144, 524288, 786432, 1048576, 1310720, 1572864, 1835008];
    const parts = await Promise.all(starts.map((start) => range(token, `bytes=${start}-${start + 65535}`)));
    for (const [index, piece] of parts.entries()) {
      assert.ok(piece.status === 206 && piece.bytes.equals(file.subarray(starts[index], starts[index] + 65536)), `parallel range at ${starts[index]}`);
    }

    // Upstream keeps small ranges in memory for ten minutes: the same range again is not fetched again.
    const again = await range(token, 'bytes=1000-65535');
    assert.ok(again.status === 206 && again.bytes.equals(part.bytes));
    assert.equal((await requestsSince(before, 'cdn.jfox-mock.test')).filter((row) => row.headers.range === 'bytes=1000-65535').length, 1);
  });

  test('the Referer-protected media host refuses a direct request but serves through the proxy', async () => {
    const before = await mark();
    const token = await tokenFor(labelled((await reader('m104')).mediaChoices, 'MP4 720p').mediaAuthorization);
    const served = await range(token, 'bytes=0-1023');
    assert.equal(served.status, 206);
    assert.ok(served.bytes.equals(fixture('mp4', '720p.mp4').subarray(0, 1024)));
    // The very address the proxy fetched, asked for directly by a client that has no Referer to offer.
    const [fetched] = (await requestsSince(before, 'cdn.jfox-mock.test')).filter((row) => row.path.startsWith('/mp4/m104/'));
    assert.deepEqual([fetched.status, fetched.headers.referer], [206, REFERER]);
    const address = CDN + fetched.path;
    const direct = directClient(mock);
    const refused = await direct.get(address, { headers: { ...DIRECT, range: 'bytes=0-1023' } });
    assert.deepEqual([refused.status, refused.json().error], [403, 'referer-required']);
    assert.equal((await direct.get(address, { headers: { ...DIRECT, referer: origin + '/', range: 'bytes=0-1023' } })).json().error, 'referer-required', 'the Referer of the app itself would not do either');
    // The address was good all along: with the site's Referer the same direct request is served.
    assert.equal((await direct.get(address, { headers: { ...DIRECT, referer: REFERER, range: 'bytes=0-1023' } })).status, 206);
  });

  test('a redirect from cdn to cdn2 works: the second media host is declared in media.domains', async () => {
    const file = fixture('mp4', '360p.mp4');
    assert.deepEqual(core.host.registry.get('jfoxmock').manifest.media.domains, ['cdn2.jfox-mock.test']);
    const before = await mark();
    const token = await tokenFor(labelled((await reader('m105')).mediaChoices, 'MP4 360p (cdn → cdn2)').mediaAuthorization);
    const part = await range(token, 'bytes=4096-8191');
    assert.deepEqual([part.status, part.headers.get('content-range')], [206, `bytes 4096-8191/${file.length}`]);
    assert.ok(part.bytes.equals(file.subarray(4096, 8192)));
    const whole = await media(token);
    assert.deepEqual([whole.status, sha256(whole.bytes)], [200, variantOf('360p').mp4.sha256]);
    const head = await media(token, { method: 'HEAD' });
    assert.deepEqual([head.status, head.headers.get('content-length')], [200, String(file.length)]);

    const requests = (await requestsSince(before)).filter((row) => row.path.includes('/m105/'));
    assert.deepEqual(brief(requests), [
      ['cdn', 'GET', '/via-cdn2/mp4/m105/360p.mp4', 302],
      ['cdn2', 'GET', '/mp4/m105/360p.mp4', 206],
      ['cdn', 'GET', '/via-cdn2/mp4/m105/360p.mp4', 302],
      ['cdn2', 'GET', '/mp4/m105/360p.mp4', 200],
      ['cdn', 'HEAD', '/via-cdn2/mp4/m105/360p.mp4', 302],
      ['cdn2', 'HEAD', '/mp4/m105/360p.mp4', 200],
    ]);
    // The Range survives the hop. The Referer does not: upstream drops it on a cross-origin redirect.
    assert.deepEqual(requests.slice(0, 2).map((row) => [row.headers.range, row.headers.referer ?? null]), [['bytes=4096-8191', REFERER], ['bytes=4096-8191', null]]);
  });

  test('a redirect to the undeclared host fails, and so does a playlist that names it; nothing ever connects to that host', async () => {
    await mock.control('POST', '/state', { undeclaredStreams: true });
    try {
      assert.equal((await summary()).undeclaredHostContacts, 0);
      const before = await mark();
      const { mediaChoices } = await reader('m106');
      assert.equal(mediaChoices.length, 5);

      // (a) An MP4 address on the declared media host that answers 302 to the undeclared host.
      const redirecting = await tokenFor(labelled(mediaChoices, 'MP4 360p (cdn → undeclared host)').mediaAuthorization);
      assert.deepEqual(errorOf(await range(redirecting, 'bytes=0-1023')), [403, 'BLOCKED']);
      assert.deepEqual(errorOf(await media(redirecting)), [403, 'BLOCKED']);
      const head = await media(redirecting, { method: 'HEAD' });
      assert.deepEqual([head.status, head.bytes.length], [403, 0]);

      // (b) A playlist on the declared media host whose second segment is on the undeclared
      // host. The whole playlist is refused: the client gets no part of it.
      const naming = await tokenFor(labelled(mediaChoices, 'HLS 360p (one segment on the undeclared host)').mediaAuthorization);
      const playlist = await media(naming);
      assert.deepEqual(errorOf(playlist), [403, 'MEDIA_SOURCE_BLOCKED']);
      assert.deepEqual(playlist.error.details, { reason: 'URL_POLICY' });
      assert.ok(!playlist.text.includes('#EXTM3U') && !playlist.text.includes('jfox-mock.test'));
      // Listing the choices reads that playlist too, and stops at the same place.
      assert.equal((await choices('m106')).length, 6);

      const requests = (await requestsSince(before)).filter((row) => row.path.includes('/m106'));
      assert.deepEqual([...new Set(requests.map((row) => row.host))].sort(), ['cdn.jfox-mock.test', 'site.jfox-mock.test']);
      assert.deepEqual(brief(requests.filter((row) => row.path.startsWith('/via-other/'))), [
        ['cdn', 'GET', '/via-other/mp4/m106/360p.mp4', 302],
        ['cdn', 'GET', '/via-other/mp4/m106/360p.mp4', 302],
        ['cdn', 'HEAD', '/via-other/mp4/m106/360p.mp4', 302],
      ]);
      // The redirect and the playlist entry were refused before any tunnel, TLS connection or request.
      const state = await summary();
      assert.deepEqual([state.undeclaredHostContacts, state.hosts['other.jfox-mock.test']], [0, { connects: 0, tls: 0, requests: 0, upgrades: 0 }]);
      assert.deepEqual(state.refusedByRouter, []);
    } finally {
      await mock.control('POST', '/state', { undeclaredStreams: false });
    }
  });

  // --- HLS --------------------------------------------------------------------------------

  let hlsToken;
  const hlsVariants = {};
  test('HLS: the rewritten master and variant playlists contain only /api/v1/media/ addresses', async () => {
    const before = await mark();
    const body = await reader('m107');
    assert.equal(body.format, 'hls');
    hlsToken = await tokenFor(body.mediaAuthorization);

    const head = await media(hlsToken, { method: 'HEAD' });
    assert.deepEqual([head.status, head.headers.get('content-type'), head.bytes.length], [200, 'application/vnd.apple.mpegurl', 0]);
    const master = await media(hlsToken);
    assert.deepEqual([master.status, master.headers.get('content-type'), master.headers.get('cache-control')], [200, 'application/vnd.apple.mpegurl', 'private, no-store']);
    const parsed = readPlaylist(master.text, hlsToken);
    // Everything but the two addresses is the origin's playlist, line for line.
    assert.deepEqual(parsed.lines.filter((line) => line.startsWith('#')), [
      '#EXTM3U',
      '#EXT-X-VERSION:3',
      ...mediaManifest.variants.map((variant) => `#EXT-X-STREAM-INF:BANDWIDTH=${variant.hls.bandwidth},AVERAGE-BANDWIDTH=${variant.hls.averageBandwidth},RESOLUTION=${variant.width}x${variant.height},FRAME-RATE=25.000,CODECS="${variant.codecs}"`),
    ]);
    assert.equal(parsed.addresses.length, 2);
    assert.notEqual(parsed.addresses[0], parsed.addresses[1]);

    for (const [index, name] of ['360p', '720p'].entries()) {
      const response = await api.bytes(parsed.addresses[index]);
      assert.deepEqual([response.status, response.headers.get('content-type'), response.headers.get('cache-control')], [200, 'application/vnd.apple.mpegurl', 'private, no-store']);
      const variant = readPlaylist(response.text, hlsToken);
      const template = fixture('hls', name, 'index.m3u8').toString('utf8').trimEnd().split('\n');
      assert.equal(variant.addresses.length, 15);
      assert.equal(new Set(variant.resourceIds).size, 16, 'fifteen segments and one key, each with its own id');
      // The origin's playlist with the key address and every segment name replaced, nothing else changed.
      const segments = [...variant.addresses];
      const expected = template.map((line) => (line.startsWith('#EXT-X-KEY:') ? line.replace('URI="mock-key-uri"', `URI="${variant.keyAddress}"`) : /^seg_\d{3}\.ts$/.test(line) ? segments.shift() : line));
      assert.deepEqual(response.text.trimEnd().split('\n'), expected);
      assert.equal(Boolean(variant.iv), name === '360p', '360p has an explicit IV, 720p none');
      assert.ok(response.text.includes('#EXT-X-ENDLIST'));
      // The same playlist again: the same ids, so a player that reloads it keeps its addresses.
      assert.deepEqual(readPlaylist((await api.bytes(parsed.addresses[index])).text, hlsToken).resourceIds, variant.resourceIds);
      hlsVariants[name] = variant;
    }

    const requests = (await requestsSince(before, 'cdn.jfox-mock.test')).filter((row) => row.path.includes('/m107/'));
    assert.deepEqual(brief(requests), [
      ['cdn', 'HEAD', '/hls/m107/master.m3u8', 200],
      ['cdn', 'GET', '/hls/m107/master.m3u8', 200],
      ['cdn', 'GET', '/hls/m107/360p/index.m3u8', 200],
      ['cdn', 'GET', '/hls/m107/360p/index.m3u8', 200],
      ['cdn', 'GET', '/hls/m107/720p/index.m3u8', 200],
      ['cdn', 'GET', '/hls/m107/720p/index.m3u8', 200],
    ]);
    for (const row of requests) assert.equal(row.headers.referer, REFERER);
  });

  test('HLS: the proxied key decrypts a proxied segment to the fixture\'s hash (explicit IV and IV from the sequence number)', async () => {
    const keys = {};
    for (const name of ['360p', '720p']) {
      const variant = hlsVariants[name];
      const { hls } = variantOf(name);
      const key = await api.bytes(variant.keyAddress);
      assert.deepEqual([key.status, key.headers.get('content-type'), key.bytes.length], [200, 'application/octet-stream', 16]);
      assert.equal(sha256(key.bytes), hls.keySha256, 'the key is the fixture\'s key');
      keys[name] = key.bytes;
      const fixtureKey = fixture('hls', name, 'key.bin');
      for (const n of [0, 7, 14]) {
        const segment = await api.bytes(variant.addresses[n]);
        assert.deepEqual([segment.status, segment.headers.get('content-type'), segment.bytes.length], [200, 'video/mp2t', hls.segments[n].bytes]);
        assert.equal(sha256(segment.bytes), hls.segments[n].sha256, `${name} segment ${n} is the fixture's (still encrypted)`);
        const iv = variant.iv ?? sequenceIv(n);
        const clear = decrypt(segment.bytes, key.bytes, iv);
        assert.ok(isTransportStream(clear), `${name} segment ${n} decrypts to MPEG-TS`);
        assert.equal(sha256(clear), sha256(decrypt(fixture('hls', name, hls.segments[n].file), fixtureKey, iv)), 'equal to the fixture segment decrypted with the fixture key');
      }
      // A player may ask for part of a segment.
      const part = await api.bytes(variant.addresses[1], { headers: { range: 'bytes=0-187' } });
      assert.deepEqual([part.status, part.bytes.length, part.headers.get('content-range')], [206, 188, `bytes 0-187/${hls.segments[1].bytes}`]);
    }
    // The check has teeth: the other variant's key does not open the segment.
    const wrong = await api.bytes(hlsVariants['720p'].addresses[0]);
    assert.throws(() => {
      if (!isTransportStream(decrypt(wrong.bytes, keys['360p'], sequenceIv(0)))) throw new Error('not a transport stream');
    });
    // Key and segments came from the media host with the Referer; the key address is a signed one the client never saw.
    const requests = (await mockRequests(mock, '&host=cdn.jfox-mock.test')).filter((row) => row.path.includes('/m107/') && !row.path.includes('.m3u8'));
    assert.ok(requests.length >= 10);
    for (const row of requests) assert.deepEqual([row.status === 200 || row.status === 206, row.headers.referer, row.headers.cookie ?? null], [true, REFERER, null]);
    assert.match(requests.find((row) => row.path.startsWith('/hls/m107/360p/key?')).path, /\?ep=\d+&exp=\d+&sig=[\w-]+$/);
  });

  test('HLS from media-choices: one variant per token, rewritten the same way and playable', async () => {
    const list = await choices('m108');
    const token = await tokenFor(labelled(list, '360P').mediaAuthorization);
    const top = await media(token);
    assert.deepEqual([top.status, top.headers.get('content-type')], [200, 'application/vnd.apple.mpegurl']);
    const parsed = readPlaylist(top.text, token);
    const variant360 = variantOf('360p');
    assert.deepEqual(parsed.lines.filter((line) => line.startsWith('#')), ['#EXTM3U', `#EXT-X-STREAM-INF:BANDWIDTH=${variant360.hls.bandwidth},AVERAGE-BANDWIDTH=${variant360.hls.averageBandwidth},RESOLUTION=640x360,FRAME-RATE=25.000,CODECS="${variant360.codecs}"`]);
    assert.equal(parsed.addresses.length, 1, 'the other variant is not in this token');
    const variant = readPlaylist((await api.bytes(parsed.addresses[0])).text, token);
    assert.equal(variant.addresses.length, 15);
    const key = await api.bytes(variant.keyAddress);
    const segment = await api.bytes(variant.addresses[3]);
    assert.deepEqual([key.status, segment.status, sha256(segment.bytes)], [200, 200, variant360.hls.segments[3].sha256]);
    assert.ok(isTransportStream(decrypt(segment.bytes, key.bytes, variant.iv)));

    // A resource id is valid for its own token only, and only once a playlist has named it.
    assert.deepEqual(errorOf(await api.bytes(`/api/v1/media/${token}?resource=${hlsVariants['360p'].resourceIds[0]}`)), [403, 'BLOCKED']);
    assert.deepEqual(errorOf(await api.bytes(`/api/v1/media/${hlsToken}?resource=${variant.resourceIds[0]}`)), [403, 'BLOCKED']);
    assert.deepEqual(errorOf(await api.bytes(`/api/v1/media/${token}?resource=${'A'.repeat(22)}`)), [403, 'BLOCKED']);
    const mp4Token = await tokenFor(labelled(list, 'MP4 720p').mediaAuthorization);
    assert.deepEqual(errorOf(await api.bytes(`/api/v1/media/${mp4Token}?resource=${variant.resourceIds[0]}`)), [403, 'BLOCKED']);
  });

  test('an independent player (ffprobe) decodes the proxied HLS and MP4 completely: 60 s and 1,500 frames each', { skip: haveFfprobe ? false : 'ffprobe is not installed' }, async () => {
    const body = await reader('m108');
    const cookie = `hp_session=${api.cookies.get('hp_session')}`;
    const before = await mark();
    // HLS: ffprobe follows the rewritten playlists, fetches the key and every segment of one variant, decrypts and decodes.
    const playlistToken = await tokenFor(body.mediaAuthorization);
    const hls = await ffprobe(`${origin}/api/v1/media/${playlistToken}`, cookie, ['-allowed_extensions', 'ALL', '-extension_picky', '0']);
    assert.deepEqual([hls.format.format_name, Number(hls.format.duration)], ['hls', 60]);
    assert.deepEqual([hls.streams[0].codec_name, hls.streams[0].nb_read_frames], ['h264', '1500']);
    const fetchedSegments = (await requestsSince(before, 'cdn.jfox-mock.test')).filter((row) => /\/hls\/m108\/(360p|720p)\/seg_\d{3}\.ts$/.test(row.path));
    assert.ok(fetchedSegments.length >= 15, `${fetchedSegments.length} segment requests`);
    // MP4: read through Range requests.
    const fileToken = await tokenFor(labelled(body.mediaChoices, 'MP4 720p').mediaAuthorization);
    const mp4 = await ffprobe(`${origin}/api/v1/media/${fileToken}`, cookie);
    assert.match(mp4.format.format_name, /mp4/);
    assert.equal(Number(mp4.format.duration), 60);
    assert.deepEqual([mp4.streams[0].codec_name, mp4.streams[0].width, mp4.streams[0].height, mp4.streams[0].nb_read_frames], ['h264', 1280, 720, '1500']);
    // Without the session cookie the same player gets nothing.
    await assert.rejects(ffprobe(`${origin}/api/v1/media/${fileToken}`, 'hp_session=not-a-session'));
  });

  // --- whose token it is, and when it ends ---------------------------------------------

  test('another session\'s cookie is refused: media, playlist resources, renew, and issuing from the other session\'s authorisation', async () => {
    const mine = await reader('m109');
    const authorization = labelled(mine.mediaChoices, 'MP4 720p').mediaAuthorization;
    const token = await tokenFor(authorization);
    assert.equal((await range(token, 'bytes=0-9')).status, 206);

    const other = apiClient(origin);
    assert.equal((await other.get('/api/v1/sources')).status, 200);
    assert.ok(other.cookies.get('hp_session') && other.cookies.get('hp_session') !== api.cookies.get('hp_session'), 'a second session of its own');
    assert.deepEqual(errorOf(await range(token, 'bytes=0-9', other)), [404, 'NOT_FOUND']);
    assert.deepEqual(errorOf(await media(token, { method: 'HEAD' }, other)).slice(0, 1), [404]);
    assert.deepEqual(errorOf(await other.bytes(hlsVariants['360p'].keyAddress)), [404, 'NOT_FOUND']);
    assert.deepEqual(errorOf(await other.bytes(hlsVariants['360p'].addresses[0])), [404, 'NOT_FOUND']);
    assert.deepEqual(errorOf(await other.post(`/api/v1/media/${token}/renew`, {})), [404, 'NOT_FOUND']);
    assert.deepEqual(errorOf(await other.post('/api/v1/media/tokens', authorization)), [404, 'NOT_FOUND']);
    assert.deepEqual(errorOf(await other.post('/api/v1/media/tokens', mine.mediaAuthorization)), [404, 'NOT_FOUND']);

    // No cookie at all: upstream's local mode opens a new session, which owns nothing.
    const bare = await fetch(`${origin}/api/v1/media/${token}`, { headers: { range: 'bytes=0-9' } });
    assert.equal(bare.status, 404);
    await bare.arrayBuffer();
    assert.deepEqual(bare.headers.getSetCookie().map((line) => line.split('=')[0]), ['hp_session', 'hp_csrf']);
    assert.match(bare.headers.getSetCookie()[0], /; HttpOnly; SameSite=Strict/);

    // None of this hurt the owner, and the other session's attempts sent nothing to the origin.
    assert.equal((await range(token, 'bytes=10-19')).status, 206);
    assert.equal((await api.bytes(hlsVariants['360p'].keyAddress)).status, 200);
    // The other session gets its own authorisation and token for the same work in the ordinary way.
    const theirs = await tokenFor(labelled((await reader('m109', other)).mediaChoices, 'MP4 720p').mediaAuthorization, other);
    assert.equal((await range(theirs, 'bytes=0-9', other)).status, 206);
    assert.deepEqual(errorOf(await range(theirs, 'bytes=0-9')), [404, 'NOT_FOUND']);
  });

  test('ending the session revokes its tokens', async () => {
    const visitor = apiClient(origin);
    const token = await tokenFor(labelled((await reader('m109', visitor)).mediaChoices, 'MP4 720p').mediaAuthorization, visitor);
    const sessionId = visitor.cookies.get('hp_session');
    assert.equal((await range(token, 'bytes=0-9', visitor)).status, 206);
    assert.equal((await core.media.renew(token, sessionId)).token, token);
    const out = await visitor.post('/api/v1/session/logout', {});
    assert.equal(out.status, 200);
    // The grant is gone from the proxy itself, not merely unreachable for want of a cookie.
    await assert.rejects(core.media.renew(token, sessionId), { code: 'NOT_FOUND' });
    const stale = await fetch(`${origin}/api/v1/media/${token}`, { headers: { cookie: `hp_session=${sessionId}`, range: 'bytes=0-9' } });
    assert.equal(stale.status, 404);
    await stale.arrayBuffer();
  });

  test('disabling the source revokes the token and the authorisation; enabling it again does not bring them back', async () => {
    const client = apiClient(origin);
    const body = await reader('m110', client);
    const mp4Authorization = labelled(body.mediaChoices, 'MP4 720p').mediaAuthorization;
    const mp4Token = await tokenFor(mp4Authorization, client);
    const playlistToken = await tokenFor(body.mediaAuthorization, client);
    const sessionId = client.cookies.get('hp_session');
    assert.equal((await range(mp4Token, 'bytes=0-9', client)).status, 206);
    const segmentAddress = readPlaylist((await client.bytes(readPlaylist((await media(playlistToken, {}, client)).text, playlistToken).addresses[0])).text, playlistToken).addresses[0];
    assert.equal((await client.bytes(segmentAddress)).status, 200);

    const before = await mark();
    const off = await api.post('/api/v1/sources/jfoxmock/enable', { enabled: false, requestKey: api.key('m4-disable') });
    assert.deepEqual([off.status, off.json.enabled], [200, false]);
    try {
      assert.deepEqual(errorOf(await range(mp4Token, 'bytes=100-109', client)), [404, 'NOT_FOUND']);
      assert.deepEqual(errorOf(await media(mp4Token, { method: 'HEAD' }, client)).slice(0, 1), [404]);
      assert.deepEqual(errorOf(await media(playlistToken, {}, client)), [404, 'NOT_FOUND']);
      assert.deepEqual(errorOf(await client.bytes(segmentAddress)), [404, 'NOT_FOUND']);
      assert.deepEqual(errorOf(await client.post(`/api/v1/media/${mp4Token}/renew`, {})), [404, 'NOT_FOUND']);
      await assert.rejects(core.media.renew(mp4Token, sessionId), { code: 'NOT_FOUND' });
      assert.deepEqual(errorOf(await client.post('/api/v1/media/tokens', mp4Authorization)), [404, 'NOT_FOUND']);
      assert.deepEqual(errorOf(await client.get('/api/v1/reader/jfoxmock/m110/_')), [409, 'CONFIG']);
      assert.deepEqual(errorOf(await client.get('/api/v1/works/jfoxmock/m110/media-choices/_')), [409, 'CONFIG']);
      // Tokens of the main session for this source went the same way.
      assert.deepEqual(errorOf(await media(hlsToken)), [404, 'NOT_FOUND']);
      assert.deepEqual(await requestsSince(before), [], 'a disabled source sends nothing');
    } finally {
      const on = await api.post('/api/v1/sources/jfoxmock/enable', { enabled: true, requestKey: api.key('m4-enable') });
      assert.deepEqual([on.status, on.json.enabled], [200, true]);
    }
    assert.deepEqual(errorOf(await range(mp4Token, 'bytes=100-109', client)), [404, 'NOT_FOUND']);
    assert.deepEqual(errorOf(await client.post('/api/v1/media/tokens', mp4Authorization)), [404, 'NOT_FOUND']);
    const fresh = await tokenFor(labelled((await reader('m110', client)).mediaChoices, 'MP4 720p').mediaAuthorization, client);
    assert.equal((await range(fresh, 'bytes=100-109', client)).status, 206);
  });

  // --- when the origin's signed addresses expire ---------------------------------------

  describe('expired signed addresses', () => {
    const state = {};
    before(async () => {
      // The mock signs stream and key addresses for two seconds, the tokens below are made
      // and used at once, and then the clock runs out once for all the tests of this group.
      await mock.control('POST', '/state', { streamTtlSeconds: 2, keyTtlSeconds: 2 });
      try {
        state.list = await choices('m111');
        state.mp4Authorization = labelled(state.list, 'MP4 720p').mediaAuthorization;
        state.mp4Token = await tokenFor(state.mp4Authorization);
        state.cached = await range(state.mp4Token, 'bytes=0-99');
        state.readerBody = await reader('m112');
        state.defaultToken = await tokenFor(state.readerBody.mediaAuthorization);
        state.master = await media(state.defaultToken);
        state.inlineAuthorization = labelled(state.readerBody.mediaChoices, 'MP4 720p').mediaAuthorization;
        state.inlineFirst = await tokenFor(state.inlineAuthorization);
        state.inlineFirstAnswer = await range(state.inlineFirst, 'bytes=0-99');
        // An authorisation that is left unused until its address has expired.
        state.lateAuthorization = labelled(await choices('m110'), 'MP4 720p').mediaAuthorization;
      } finally {
        // Addresses signed from here on last a minute again, except the key address,
        // which keeps its two seconds for the key test.
        await mock.control('POST', '/state', { streamTtlSeconds: 60 });
      }
      // A stream that is played from the start, before anything has expired: playlists read, key not yet.
      state.hlsAuthorization = labelled(await choices('m112'), '720P').mediaAuthorization;
      state.hlsToken = await tokenFor(state.hlsAuthorization);
      const top = readPlaylist((await media(state.hlsToken)).text, state.hlsToken);
      state.variantAddress = top.addresses[0];
      state.variant = readPlaylist((await api.bytes(state.variantAddress)).text, state.hlsToken);
      await sleep(3300);
      state.after = await mark();
    });
    after(async () => {
      await mock.control('POST', '/state', { streamTtlSeconds: 60, keyTtlSeconds: 60 });
    });

    test('DIFFERS FROM THE PLAN: the proxy does not refresh an expired address by itself: AUTH, one attempt per candidate, no new call of the plugin', async () => {
      assert.equal(state.cached.status, 206);
      assert.equal(state.master.status, 200);
      // A token of one stream (media-choices): one request to the origin, refused, and that is the answer.
      const refused = await range(state.mp4Token, 'bytes=100-199');
      assert.deepEqual(errorOf(refused), [502, 'AUTH']);
      assert.deepEqual(errorOf(await range(state.mp4Token, 'bytes=200-299')), [502, 'AUTH'], 'and again: nothing was refreshed in between');
      assert.deepEqual(errorOf(await media(state.mp4Token, { method: 'HEAD' })).slice(0, 1), [502]);
      // The reader's default token knows the other streams as fallbacks and tries each once.
      assert.deepEqual(errorOf(await media(state.defaultToken)), [502, 'AUTH']);
      const requests = await requestsSince(state.after);
      assert.deepEqual(requests.map((row) => [row.host.split('.')[0], row.method, row.path.split('?')[0], row.status, row.refused]), [
        ['cdn', 'GET', '/mp4/m111/720p.mp4', 403, 'signature-expired'],
        ['cdn', 'GET', '/mp4/m111/720p.mp4', 403, 'signature-expired'],
        ['cdn', 'HEAD', '/mp4/m111/720p.mp4', 403, 'signature-expired'],
        ['cdn', 'GET', '/hls/m112/master.m3u8', 403, 'signature-expired'],
        ['cdn', 'GET', '/mp4/m112/720p.mp4', 403, 'signature-expired'],
        ['cdn', 'GET', '/via-cdn2/mp4/m112/360p.mp4', 403, 'signature-expired'],
      ]);
      assert.equal(requests.filter((row) => row.host === 'site.jfox-mock.test').length, 0, 'videos() was not called again');
      // For the proxy both tokens are still good: they can be renewed, and they still fail.
      const renewal = await api.post(`/api/v1/media/${state.mp4Token}/renew`, {});
      assert.deepEqual([renewal.status, renewal.json.changed], [200, false]);
      assert.deepEqual(errorOf(await range(state.mp4Token, 'bytes=300-399')), [502, 'AUTH']);
      // A range that was read while the address was good still comes from upstream's ten-minute memory.
      const remembered = await range(state.mp4Token, 'bytes=0-99');
      assert.ok(remembered.status === 206 && remembered.bytes.equals(state.cached.bytes));
    });

    test('an expired signed address is refreshed once by asking for a new token with the same authorisation; the old token works again too', async () => {
      const file = fixture('mp4', '720p.mp4');
      const before = await mark();
      const second = await tokenFor(state.mp4Authorization);
      assert.notEqual(second, state.mp4Token);
      // Exactly one new call of the plugin's videos(); the catalog also re-reads the master playlist to list the variants.
      assert.deepEqual(brief(await requestsSince(before)), [['site', 'GET', '/api/videos/m111', 200], ['cdn', 'GET', '/hls/m111/master.m3u8', 200]]);
      const part = await range(second, 'bytes=100-199');
      assert.equal(part.status, 206);
      assert.ok(part.bytes.equals(file.subarray(100, 200)));
      const fresh = (await requestsSince(before, 'cdn.jfox-mock.test')).at(-1);
      assert.deepEqual([fresh.path.split('?')[0], fresh.status, fresh.headers.referer], ['/mp4/m111/720p.mp4', 206, REFERER]);
      assert.equal((await requestsSince(before, 'site.jfox-mock.test')).length, 1, 'refreshed once');

      // The old token is repaired by the same step, because it shares the authorisation's
      // list of addresses: its next read tries the dead address, then the new one, and
      // from then on goes straight to the new one. A player can keep the address it has.
      const beforeOld = await mark();
      const revived = await range(state.mp4Token, 'bytes=400-499');
      assert.ok(revived.status === 206 && revived.bytes.equals(file.subarray(400, 500)));
      assert.deepEqual((await requestsSince(beforeOld)).map((row) => [row.path.split('?')[0], row.status]), [['/mp4/m111/720p.mp4', 403], ['/mp4/m111/720p.mp4', 206]]);
      const beforeNext = await mark();
      assert.equal((await range(state.mp4Token, 'bytes=500-599')).status, 206);
      assert.deepEqual((await requestsSince(beforeNext)).map((row) => row.status), [206]);

      // The same for the reader's default authorisation (the HLS master): one call of videos(), both tokens play.
      const beforeDefault = await mark();
      const again = await tokenFor(state.readerBody.mediaAuthorization);
      assert.deepEqual(brief(await requestsSince(beforeDefault)), [['site', 'GET', '/api/videos/m112', 200]]);
      for (const token of [again, state.defaultToken]) {
        const master = await media(token);
        assert.equal(master.status, 200);
        assert.equal(readPlaylist(master.text, token).addresses.length, 2);
      }

      // An authorisation that was not used until its address had expired: the first token
      // carries the old address (the plugin is not asked), the second one is the refresh.
      // A client must be ready to ask twice.
      const beforeLate = await mark();
      const first = await tokenFor(state.lateAuthorization);
      assert.deepEqual(await requestsSince(beforeLate), []);
      assert.deepEqual(errorOf(await range(first, 'bytes=700-709')), [502, 'AUTH']);
      const then = await tokenFor(state.lateAuthorization);
      assert.equal((await requestsSince(beforeLate, 'site.jfox-mock.test')).length, 1);
      assert.equal((await range(then, 'bytes=700-709')).status, 206);
    });

    test('the HLS key address expires on its own clock: the key answers AUTH, segments go on, and reading the playlist again gives a working key address', async () => {
      const key = await api.bytes(state.variant.keyAddress);
      assert.deepEqual(errorOf(key), [502, 'AUTH']);
      const refusal = (await mockRequests(mock, '&host=cdn.jfox-mock.test')).findLast((row) => row.path.startsWith('/hls/m112/720p/key?'));
      assert.deepEqual([refusal.status, refusal.refused], [403, 'signature-expired']);
      // Segments on this media host need the Referer only.
      const segment = await api.bytes(state.variant.addresses[0]);
      assert.deepEqual([segment.status, sha256(segment.bytes)], [200, variantOf('720p').hls.segments[0].sha256]);
      // The variant playlist's own address was signed for a minute and is still good. Read
      // again, it names a new key address, which the proxy gives a new id under the same token.
      await mock.control('POST', '/state', { keyTtlSeconds: 60 });
      const reread = readPlaylist((await api.bytes(state.variantAddress)).text, state.hlsToken);
      assert.notEqual(reread.keyAddress, state.variant.keyAddress);
      assert.deepEqual(reread.addresses, state.variant.addresses, 'the segments keep their addresses');
      const fresh = await api.bytes(reread.keyAddress);
      assert.deepEqual([fresh.status, sha256(fresh.bytes)], [200, variantOf('720p').hls.keySha256]);
      assert.ok(isTransportStream(decrypt(segment.bytes, fresh.bytes, sequenceIv(0))));
      // The old key address stays refused.
      assert.deepEqual(errorOf(await api.bytes(state.variant.keyAddress)), [502, 'AUTH']);
    });

    test('UPSTREAM DEFECT: a second token from one of the reader\'s choices plays the preferred stream, not the chosen one; media-choices re-resolves its own', async () => {
      assert.deepEqual([state.inlineFirstAnswer.status, state.inlineFirstAnswer.headers.get('content-type')], [206, 'video/mp4']);
      // Second token from the reader's "MP4 720p" choice: all of the reader's choices share
      // one refresh function, and it returns the preferred stream (here the HLS master).
      const second = await tokenFor(state.inlineAuthorization);
      const answer = await media(second);
      assert.deepEqual([answer.status, answer.headers.get('content-type')], [200, 'application/vnd.apple.mpegurl']);
      assert.ok(answer.text.startsWith('#EXTM3U'), 'the MP4 choice now answers with a playlist');
      // And the first token of that choice is not repaired: the reader's choices have no list of addresses to share.
      assert.deepEqual(errorOf(await range(state.inlineFirst, 'bytes=800-899')), [502, 'AUTH']);
      // The authorisations of media-choices each refresh their own stream.
      const authorization = labelled(await choices('m112'), 'MP4 720p').mediaAuthorization;
      for (const round of [1, 2, 3]) {
        const token = await tokenFor(authorization);
        const part = await range(token, 'bytes=0-99');
        assert.deepEqual([part.status, part.headers.get('content-type')], [206, 'video/mp4'], `token ${round} of the media-choices authorisation`);
      }
      // So does the reader's own default authorisation (asserted in the test before this one).
    });
  });

  // --- at the end -----------------------------------------------------------------------

  test('nothing reached the undeclared host or left the mock, every origin request had the one User-Agent, and the log holds codes only', async () => {
    lastToken = await tokenFor((await reader('m101')).mediaAuthorization);
    const state = await summary();
    assert.equal(state.undeclaredHostContacts, 0);
    assert.deepEqual(state.refusedByRouter, []);
    const requests = (await mockRequests(mock)).filter((row) => !row.headers['x-sent-by-the-test']);
    assert.ok(requests.length >= 100, `${requests.length} requests`);
    assert.deepEqual([...new Set(requests.map((row) => row.headers['user-agent']))], [core.userAgent]);
    // No media request carried a cookie or an Authorization header, although the jar holds a cookie for the media host.
    const mediaRequests = requests.filter((entry) => entry.host.startsWith('cdn') && /^\/(mp4|hls|via-)/.test(entry.path));
    assert.ok(mediaRequests.length >= 80, `${mediaRequests.length} media requests`);
    for (const row of mediaRequests) assert.deepEqual([row.headers.cookie ?? null, row.headers.authorization ?? null], [null, null], row.path);
    const diagnostics = fs.readFileSync(path.join(core.paths.logs, 'app.log'), 'utf8');
    assert.match(diagnostics, /"event":"api.error","code":"AUTH","status":502/);
    assert.match(diagnostics, /"event":"api.error","code":"BLOCKED","status":403/);
    assert.ok(!diagnostics.includes('jfox-mock.test') && !diagnostics.includes('https:') && !diagnostics.includes('/api/v1/media/'));
    assert.ok(issued.size >= 25, `${issued.size} tokens`);
    for (const token of issued) assert.ok(!diagnostics.includes(token), 'a media token is in the diagnostics log');
    // Tokens and origin addresses live in memory only: nothing of them is in the data directory.
    for (const name of fs.readdirSync(dirs.dataDir, { recursive: true })) {
      const target = path.join(dirs.dataDir, name);
      if (!fs.statSync(target).isFile() || /[\\/]plugins[\\/]/.test(target)) continue;
      const bytes = fs.readFileSync(target);
      for (const token of issued) assert.ok(!bytes.includes(token), `a media token is stored in ${name}`);
      assert.ok(!bytes.includes('sig=') && !bytes.includes('cdn.jfox-mock.test/hls/') && !bytes.includes('cdn.jfox-mock.test/mp4/'), `a stream address is stored in ${name}`);
    }
  });
});

// TODO(route D): out of scope for now. It needs a privileged step (a loopback alias for
// 198.18.77.10 and a forwarder to port 443) that this project does not perform yet. The
// plan asks for every M4 check on both routes; on route D the proxy would resolve the
// media hosts itself and connect to the pinned address.
describe('route D (direct route to the mock): NOT RUN, out of scope', () => {
  test.todo('route D: Range 206 with the fixture\'s bytes, and the Referer-protected media host, over a direct pinned connection');
  test.todo('route D: rewritten playlists, key and segment decryption with media hosts resolved by the test resolver (media.ts takes its DNS branch instead of the proxy branch)');
  test.todo('route D: the redirect from cdn to cdn2 is pinned per hop; the redirect to the undeclared host and a media host that resolves to a private address are refused');
  test.todo('route D: expired address and re-issue, another session, and source disable behave as on route P');
});

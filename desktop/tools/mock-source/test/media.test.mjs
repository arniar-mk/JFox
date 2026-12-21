// Case 8 on route P (MP4 with Range, encrypted HLS, expiring signatures, the redirect
// from cdn to cdn2), case 7 for media, the committed media files and the subtitle
// fixture whose cues sit on the beeps.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createDecipheriv } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { PACKAGE_ROOT } from '../src/index.mjs';
import { CDN, CDN2, OTHER, REFERER, REPO, sha256, SITE, sleep, startKit } from './helpers.mjs';

const mediaDir = path.join(PACKAGE_ROOT, 'media');
const manifest = JSON.parse(fs.readFileSync(path.join(mediaDir, 'manifest.json'), 'utf8'));
const hasTool = (name) => spawnSync(name, ['-version'], { encoding: 'utf8' }).status === 0;
const haveFfmpeg = hasTool('ffmpeg');
const haveFfprobe = hasTool('ffprobe');

let kit;
before(async () => {
  kit = await startKit();
});
after(async () => {
  await kit.mock.close();
});

const streams = async (client = kit.client, id = 'm101') => Object.fromEntries((await client.getJson(`${SITE}/api/videos/${id}`)).streams.map((s) => [s.id, s]));
const media = (url, options = {}) => kit.client.get(url, { ...options, headers: { ...REFERER, ...options.headers } });
/** Parses the parts of a media playlist the tests need. */
function parsePlaylist(text, baseUrl) {
  const key = /#EXT-X-KEY:METHOD=([A-Z0-9-]+),URI="([^"]+)"(?:,IV=0x([0-9a-fA-F]{32}))?/.exec(text);
  const segments = text.split('\n').filter((line) => line && !line.startsWith('#')).map((line) => new URL(line, baseUrl).href);
  const durations = [...text.matchAll(/#EXTINF:([\d.]+),/g)].map((m) => Number(m[1]));
  return { method: key?.[1], keyUrl: key?.[2], iv: key?.[3] ? Buffer.from(key[3], 'hex') : null, segments, durations, ended: text.includes('#EXT-X-ENDLIST') };
}
function decrypt(bytes, key, iv) {
  const decipher = createDecipheriv('aes-128-cbc', key, iv);
  return Buffer.concat([decipher.update(bytes), decipher.final()]);
}
const sequenceIv = (n) => {
  const iv = Buffer.alloc(16);
  iv.writeUInt32BE(n, 12);
  return iv;
};
const isTransportStream = (bytes) => bytes.length % 188 === 0 && [0, 188, 376, bytes.length - 188].every((at) => bytes[at] === 0x47);

describe('the committed media files', () => {
  test('every file listed in media/manifest.json is present and unchanged', () => {
    assert.equal(manifest.durationMs, 60000);
    assert.deepEqual(manifest.variants.map((v) => [v.name, v.width, v.height]), [['360p', 640, 360], ['720p', 1280, 720]]);
    let total = 0;
    for (const variant of manifest.variants) {
      const mp4 = path.join(mediaDir, variant.mp4.file);
      assert.equal(fs.statSync(mp4).size, variant.mp4.bytes);
      assert.equal(sha256(fs.readFileSync(mp4)), variant.mp4.sha256, variant.mp4.file);
      assert.equal(variant.mp4.durationMs, 60000);
      assert.equal(variant.mp4.video.frames, 1500);
      assert.match(variant.codecs, /^avc1\.4d40(1e|1f),mp4a\.40\.2$/);
      assert.equal(variant.hls.segments.length, 15);
      assert.equal(variant.hls.decodedFramesCheckedWithFfprobe, 1500);
      for (const segment of variant.hls.segments) {
        const file = path.join(mediaDir, 'hls', variant.name, segment.file);
        assert.equal(sha256(fs.readFileSync(file)), segment.sha256, `${variant.name}/${segment.file}`);
        assert.equal(segment.bytes % 16, 0, 'AES-CBC output is a whole number of blocks');
      }
      assert.equal(fs.statSync(path.join(mediaDir, variant.hls.keyFile)).size, 16);
      total += variant.mp4.bytes + variant.hls.bytes;
    }
    assert.deepEqual(manifest.variants.map((v) => v.hls.ivMode), ['explicit', 'media-sequence']);
    assert.ok(total < 9 * 1024 * 1024, `media is ${(total / 1048576).toFixed(2)} MiB`);
    for (const file of manifest.subtitles.files) assert.equal(sha256(fs.readFileSync(path.join(mediaDir, file.file))), file.sha256, file.file);
  });

  test('ffprobe agrees: H.264 + AAC, 25 fps, 60 s', { skip: haveFfprobe ? false : 'ffprobe is not installed' }, () => {
    for (const variant of manifest.variants) {
      const out = spawnSync('ffprobe', ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', path.join(mediaDir, variant.mp4.file)], { encoding: 'utf8' });
      const info = JSON.parse(out.stdout);
      const video = info.streams.find((s) => s.codec_type === 'video');
      const audio = info.streams.find((s) => s.codec_type === 'audio');
      assert.deepEqual([video.codec_name, video.width, video.height, video.r_frame_rate, video.pix_fmt], ['h264', variant.width, variant.height, '25/1', 'yuv420p']);
      assert.deepEqual([audio.codec_name, audio.sample_rate], ['aac', '48000']);
      assert.ok(Math.abs(Number(info.format.duration) - 60) < 0.1);
    }
  });
});

describe('case 8: MP4 with Range', () => {
  test('the site hands out signed stream addresses', async () => {
    const data = await kit.client.getJson(`${SITE}/api/videos/m101`);
    assert.deepEqual(data.streams.map((s) => [s.id, s.format, s.quality]), [['hls', 'hls', 720], ['mp4-720', 'mp4', 720], ['mp4-360', 'mp4', 360]]);
    assert.equal(data.referer, `${SITE}/`);
    assert.equal(data.expiresInSeconds, 60);
    for (const stream of data.streams) {
      const url = new URL(stream.url);
      assert.equal(url.origin, CDN);
      assert.deepEqual([...url.searchParams.keys()], ['ep', 'exp', 'sig']);
    }
    assert.equal((await kit.client.get(`${SITE}/api/videos/m999`)).status, 404);
  });

  test('whole file, HEAD and byte ranges', async () => {
    const { 'mp4-720': stream } = await streams();
    const size = manifest.variants[1].mp4.bytes;
    const head = await media(stream.url, { method: 'HEAD' });
    assert.deepEqual([head.status, head.headers['accept-ranges'], Number(head.headers['content-length']), head.headers['content-type']], [200, 'bytes', size, 'video/mp4']);
    const full = await media(stream.url);
    assert.equal(full.status, 200);
    assert.equal(sha256(full.body), manifest.variants[1].mp4.sha256);
    assert.equal(full.body.subarray(4, 8).toString('latin1'), 'ftyp');
    assert.ok(full.body.indexOf('moov') < full.body.indexOf('mdat'), 'the index comes first (fast start)');

    const first = await media(stream.url, { headers: { range: 'bytes=0-99' } });
    assert.deepEqual([first.status, first.headers['content-range'], first.body.length], [206, `bytes 0-99/${size}`, 100]);
    assert.deepEqual(first.body, full.body.subarray(0, 100));
    const tail = await media(stream.url, { headers: { range: `bytes=${size - 100}-` } });
    assert.deepEqual([tail.status, tail.headers['content-range']], [206, `bytes ${size - 100}-${size - 1}/${size}`]);
    assert.deepEqual(tail.body, full.body.subarray(size - 100));
    const suffix = await media(stream.url, { headers: { range: 'bytes=-500' } });
    assert.deepEqual([suffix.status, suffix.body.length], [206, 500]);
    const beyond = await media(stream.url, { headers: { range: `bytes=1000-${size + 5000}` } });
    assert.deepEqual([beyond.status, beyond.headers['content-range']], [206, `bytes 1000-${size - 1}/${size}`]);
    const outside = await media(stream.url, { headers: { range: `bytes=${size}-` } });
    assert.deepEqual([outside.status, outside.headers['content-range']], [416, `bytes */${size}`]);
    assert.equal((await media(stream.url, { headers: { range: 'bytes=abc' } })).status, 416);
  });

  test('one redirect from cdn to cdn2 keeps path and signature', async () => {
    const { 'mp4-360': stream } = await streams();
    assert.match(stream.url, /^https:\/\/cdn\.jfox-mock\.test\/via-cdn2\/mp4\/m101\/360p\.mp4\?/);
    const hop = await media(stream.url);
    assert.equal(hop.status, 302);
    assert.equal(hop.headers.location, stream.url.replace(`${CDN}/via-cdn2`, CDN2));
    const landed = await media(stream.url, { followRedirects: true, headers: { range: 'bytes=0-1023' } });
    assert.deepEqual([landed.status, landed.redirects.length, landed.body.length], [206, 1, 1024]);
    assert.equal(new URL(landed.url).origin, CDN2);
    // cdn2 does not redirect further.
    assert.equal((await media(stream.url.replace(CDN, CDN2))).status, 404);
  });

  test('the redirect target works without a Referer: upstream\'s client drops it on a cross-origin redirect', async () => {
    const { 'mp4-360': stream } = await streams();
    const onCdn2 = stream.url.replace(`${CDN}/via-cdn2`, CDN2);
    // First hop (cdn): Referer required. Second hop (cdn2): the signature alone decides.
    assert.equal((await kit.client.get(stream.url)).status, 403);
    const second = await kit.client.get(onCdn2, { headers: { range: 'bytes=0-99' } });
    assert.deepEqual([second.status, second.body.length], [206, 100]);
    assert.equal((await kit.client.get(onCdn2.split('?')[0])).json().error, 'signature-missing');
    assert.equal((await kit.client.get(onCdn2.replace(/sig=.{4}/, 'sig=AAAA'))).json().error, 'signature-invalid');
  });

  test('HLS from cdn2 is authorised by the signature alone, segments included', async () => {
    const { hls } = await streams();
    const master = hls.url.replace(CDN, CDN2);
    const playlistUrl = new URL(`720p/index.m3u8${new URL(master).search}`, master).href;
    const response = await kit.client.get(playlistUrl);
    assert.equal(response.status, 200);
    const playlist = parsePlaylist(response.text(), playlistUrl);
    assert.match(playlist.keyUrl, /^https:\/\/cdn2\.jfox-mock\.test\/hls\/m101\/720p\/key\?/);
    assert.match(playlist.segments[2], /^https:\/\/cdn2\.jfox-mock\.test\/hls\/m101\/720p\/seg_002\.ts\?ep=\d+&exp=\d+&sig=/);
    const key = await kit.client.get(playlist.keyUrl);
    const segment = await kit.client.get(playlist.segments[2]);
    assert.ok(isTransportStream(decrypt(segment.body, key.body, sequenceIv(2))));
    assert.equal((await kit.client.get(playlist.segments[2].split('?')[0])).json().error, 'signature-missing');
  });
});

describe('case 7: media on cdn needs the Referer of the site', () => {
  test('MP4, playlists, key and segments are refused without it', async () => {
    const all = await streams();
    const master = all.hls.url;
    const playlistUrl = new URL(`360p/index.m3u8${new URL(master).search}`, master).href;
    const playlist = parsePlaylist((await media(playlistUrl)).text(), playlistUrl);
    for (const url of [all['mp4-720'].url, master, playlistUrl, playlist.keyUrl, playlist.segments[0]]) {
      for (const headers of [{}, { referer: 'https://other.jfox-mock.test/' }, { referer: 'https://site.jfox-mock.test.example/' }]) {
        const refused = await kit.client.get(url, { headers });
        assert.deepEqual([refused.status, refused.json().error], [403, 'referer-required'], `${url} ${JSON.stringify(headers)}`);
      }
      assert.equal((await media(url)).status, 200, url);
    }
  });
});

describe('case 8: HLS with AES-128', () => {
  test('master playlist: two variants with resolution and codecs', async () => {
    const { hls } = await streams();
    const master = await media(hls.url);
    assert.equal(master.status, 200);
    assert.equal(master.headers['content-type'], 'application/vnd.apple.mpegurl');
    const text = master.text();
    assert.match(text, /^#EXTM3U\n#EXT-X-VERSION:3\n/);
    const variants = [...text.matchAll(/#EXT-X-STREAM-INF:BANDWIDTH=(\d+),AVERAGE-BANDWIDTH=(\d+),RESOLUTION=(\d+x\d+),FRAME-RATE=25\.000,CODECS="([^"]+)"\n(\S+)/g)];
    assert.deepEqual(variants.map((m) => m[3]), ['640x360', '1280x720']);
    assert.deepEqual(variants.map((m) => m[4]), manifest.variants.map((v) => v.codecs));
    const query = new URL(hls.url).search;
    assert.deepEqual(variants.map((m) => m[5]), [`360p/index.m3u8${query}`, `720p/index.m3u8${query}`]);
  });

  for (const [index, name] of ['360p', '720p'].entries()) {
    test(`${name}: playlist, key and segments decrypt to MPEG-TS (${index === 0 ? 'explicit IV' : 'IV from the media sequence number'})`, async () => {
      const { hls } = await streams();
      const playlistUrl = new URL(`${name}/index.m3u8${new URL(hls.url).search}`, hls.url).href;
      const response = await media(playlistUrl);
      assert.equal(response.status, 200);
      const playlist = parsePlaylist(response.text(), playlistUrl);
      assert.equal(playlist.method, 'AES-128');
      assert.equal(playlist.ended, true);
      assert.equal(playlist.segments.length, 15);
      assert.ok(Math.abs(playlist.durations.reduce((a, b) => a + b, 0) - 60) < 0.05);
      assert.match(playlist.keyUrl, new RegExp(`^https://cdn\\.jfox-mock\\.test/hls/m101/${name}/key\\?ep=\\d+&exp=\\d+&sig=[\\w-]+$`));
      assert.equal(playlist.iv === null, index === 1);

      const key = await media(playlist.keyUrl);
      assert.deepEqual([key.status, key.body.length, key.headers['content-type']], [200, 16, 'application/octet-stream']);
      for (const n of [0, 7, 14]) {
        const segment = await media(playlist.segments[n]);
        assert.deepEqual([segment.status, segment.headers['content-type']], [200, 'video/mp2t']);
        assert.equal(isTransportStream(segment.body), false, 'the stored segment is ciphertext');
        const clear = decrypt(segment.body, key.body, playlist.iv ?? sequenceIv(n));
        assert.ok(isTransportStream(clear), `${name} segment ${n} decrypts to a transport stream`);
      }
      // The wrong IV rule gives garbage in the first block, which is how a mix-up shows.
      const first = await media(playlist.segments[1]);
      const wrong = decrypt(first.body, key.body, playlist.iv ? sequenceIv(1) : Buffer.alloc(16, 0xab));
      assert.notEqual(wrong[0], 0x47);
    });
  }

  test('an unknown title or segment is 404', async () => {
    const { hls } = await streams();
    assert.equal((await media(hls.url.replace('/hls/m101/', '/hls/m999/'))).status, 404);
    assert.equal((await media(`${CDN}/hls/m101/360p/seg_015.ts`)).status, 404);
  });
});

describe('case 8: signatures that expire', () => {
  test('missing, altered and wrong-scope signatures are refused', async () => {
    const { hls, 'mp4-720': mp4 } = await streams();
    const bare = hls.url.split('?')[0];
    assert.deepEqual([(await media(bare)).status, (await media(bare)).json().error], [403, 'signature-missing']);
    const altered = mp4.url.replace(/sig=.{4}/, 'sig=AAAA');
    assert.equal((await media(altered)).json().error, 'signature-invalid');
    const later = mp4.url.replace(/exp=(\d+)/, (_, exp) => `exp=${Number(exp) + 3600}`);
    assert.equal((await media(later)).json().error, 'signature-invalid', 'the expiry time is signed');
    // A stream signature does not open the key.
    const keyWithStreamSignature = `${CDN}/hls/m101/360p/key${new URL(hls.url).search}`;
    assert.equal((await media(keyWithStreamSignature)).json().error, 'signature-invalid');
  });

  test('the key address expires on its own clock; a fresh playlist carries a fresh one', async () => {
    const own = await startKit();
    try {
      await own.mock.control('POST', '/state', { keyTtlSeconds: 1 });
      const get = (url) => own.client.get(url, { headers: REFERER });
      const { hls } = await streams(own.client);
      const playlistUrl = new URL(`360p/index.m3u8${new URL(hls.url).search}`, hls.url).href;
      const first = parsePlaylist((await get(playlistUrl)).text(), playlistUrl);
      assert.equal((await get(first.keyUrl)).status, 200);
      await sleep(2200);
      const expired = await get(first.keyUrl);
      assert.deepEqual([expired.status, expired.json().error], [403, 'signature-expired']);
      // The stream signature (60 s) is still good, so the playlist can be read again.
      const second = parsePlaylist((await get(playlistUrl)).text(), playlistUrl);
      assert.notEqual(second.keyUrl, first.keyUrl);
      assert.equal((await get(second.keyUrl)).body.length, 16);
      const { entries } = await own.mock.control('GET', '/log?kind=request');
      assert.ok(entries.some((row) => row.case === '8-key-signature-refused' && row.refused === 'signature-expired'));
    } finally {
      await own.mock.close();
    }
  });

  test('stream addresses expire; asking the site again gives working ones (what a proxy does on 403)', async () => {
    const own = await startKit();
    try {
      const get = (url, headers = {}) => own.client.get(url, { headers: { ...REFERER, ...headers } });
      const old = await streams(own.client);
      assert.equal((await get(old.hls.url)).status, 200);
      // By the clock:
      await own.mock.control('POST', '/state', { streamTtlSeconds: 1 });
      const short = await streams(own.client);
      await sleep(2200);
      assert.equal((await get(short['mp4-720'].url, { range: 'bytes=0-9' })).json().error, 'signature-expired');
      // At once, for a test that does not want to wait:
      await own.mock.control('POST', '/state', { streamTtlSeconds: 60 });
      const current = await streams(own.client);
      assert.equal((await get(current.hls.url)).status, 200);
      await own.mock.control('POST', '/signatures/expire');
      for (const url of [current.hls.url, current['mp4-720'].url, old.hls.url]) {
        const refused = await get(url);
        assert.deepEqual([refused.status, refused.json().error], [403, 'signature-revoked'], url);
      }
      const renewed = await streams(own.client);
      assert.notEqual(renewed.hls.url, current.hls.url);
      assert.equal((await get(renewed.hls.url)).status, 200);
      assert.equal((await get(renewed['mp4-720'].url, { range: 'bytes=0-9' })).status, 206);
    } finally {
      await own.mock.close();
    }
  });
});

describe('case 8: boundary streams that lead to the undeclared host (flag undeclaredStreams)', () => {
  test('off by default; when on, /api/videos lists a redirect to the undeclared host and a playlist with one segment there', async () => {
    const own = await startKit();
    try {
      const get = (url, headers = {}) => own.client.get(url, { headers: { ...REFERER, ...headers } });
      assert.deepEqual(Object.keys(await streams(own.client)), ['hls', 'mp4-720', 'mp4-360']);
      assert.equal((await own.mock.control('POST', '/state', { undeclaredStreams: true })).flags.undeclaredStreams, true);
      const all = await streams(own.client);
      assert.deepEqual(Object.keys(all), ['hls', 'mp4-720', 'mp4-360', 'mp4-other', 'hls-other']);
      assert.deepEqual([all['mp4-other'].format, all['hls-other'].format], ['mp4', 'hls']);

      // The redirect: the first hop is media on cdn (Referer and signature), the target is the undeclared host.
      const hop = await get(all['mp4-other'].url);
      assert.equal(hop.status, 302);
      assert.equal(hop.headers.location, all['mp4-other'].url.replace(`${CDN}/via-other`, OTHER));
      assert.equal((await own.client.get(all['mp4-other'].url)).json().error, 'referer-required');
      assert.equal((await get(all['mp4-other'].url.split('?')[0])).json().error, 'signature-missing');
      assert.equal((await get(all['mp4-other'].url.replace(CDN, CDN2))).status, 404, 'cdn2 has no such redirect');

      // The playlist: key and fourteen segments on cdn, the second segment on the undeclared host.
      const response = await get(all['hls-other'].url);
      assert.deepEqual([response.status, response.headers['content-type']], [200, 'application/vnd.apple.mpegurl']);
      const playlist = parsePlaylist(response.text(), all['hls-other'].url);
      assert.match(playlist.keyUrl, /^https:\/\/cdn\.jfox-mock\.test\/hls\/m101\/360p\/key\?/);
      assert.equal(playlist.segments.length, 15);
      assert.equal(playlist.segments[1], `${OTHER}/hls/m101/360p/seg_001.ts`);
      assert.deepEqual(playlist.segments.filter((url) => !url.startsWith(`${CDN}/hls/m101/360p/seg_`)), [playlist.segments[1]]);

      // Nothing above connected to the undeclared host; a client that follows either lead is counted.
      assert.equal((await own.mock.control('GET', '/summary')).undeclaredHostContacts, 0);
      await own.client.get(hop.headers.location);
      const { entries } = await own.mock.control('GET', '/log?kind=request&host=other.jfox-mock.test');
      assert.deepEqual(entries.map((row) => [row.path.split('?')[0], row.violation]), [['/mp4/m101/360p.mp4', true]]);
      assert.ok((await own.mock.control('GET', '/summary')).undeclaredHostContacts > 0);
    } finally {
      await own.mock.close();
    }
  });
});

// --- subtitles -------------------------------------------------------------------------

const toMs = (stamp) => {
  const [h, m, s, ms] = stamp.split(/[:.,]/).map(Number);
  return ((h * 60 + m) * 60 + s) * 1000 + ms;
};
function parseCues(text) {
  return [...text.replace(/\r/g, '').matchAll(/(\d{2}:\d{2}:\d{2}[.,]\d{3}) --> (\d{2}:\d{2}:\d{2}[.,]\d{3})\n([^\n]+)/g)].map((m) => ({ start: toMs(m[1]), end: toMs(m[2]), text: m[3] }));
}
const subs = (name) => fs.readFileSync(path.join(mediaDir, 'subs', name), 'utf8');

describe('the bilingual subtitle fixture', () => {
  const beeps = manifest.beeps.startsMs;

  test('Japanese and Chinese cues, as SRT and as WebVTT, start exactly on the beeps', () => {
    assert.deepEqual(beeps, [10000, 20000, 30000, 40000, 50000]);
    const ja = parseCues(subs('beeps.ja.srt'));
    const zh = parseCues(subs('beeps.zh.srt'));
    for (const cues of [ja, zh, parseCues(subs('beeps.ja.vtt')), parseCues(subs('beeps.zh.vtt'))]) {
      assert.deepEqual(cues.map((cue) => cue.start), beeps);
      assert.deepEqual(cues.map((cue) => cue.end), beeps.map((t) => t + 2000));
    }
    assert.deepEqual(parseCues(subs('beeps.ja.vtt')).map((c) => c.text), ja.map((c) => c.text));
    assert.match(subs('beeps.ja.vtt'), /^WEBVTT\n\n/);
    assert.match(subs('beeps.ja.srt'), /^1\n00:00:10,000 --> 00:00:12,000\n/);
    for (const [i, cue] of ja.entries()) {
      assert.match(cue.text, /[぀-ヿ]/, 'Japanese text has kana');
      assert.doesNotMatch(zh[i].text, /[぀-ヿ]/, 'Chinese text has none');
      assert.match(zh[i].text, /[一-鿿]/);
      assert.ok(cue.text.includes(String(beeps[i] / 1000)) && zh[i].text.includes(String(beeps[i] / 1000)));
    }
  });

  test('the bilingual file holds both languages on one timeline', () => {
    const both = JSON.parse(subs('beeps.bilingual.json'));
    assert.deepEqual(both.languages, ['ja', 'zh']);
    assert.equal(both.durationMs, 60000);
    assert.deepEqual(both.cues.map((cue) => cue.start), beeps);
    assert.deepEqual(both.cues.map((cue) => cue.text.ja), parseCues(subs('beeps.ja.srt')).map((cue) => cue.text));
    assert.deepEqual(both.cues.map((cue) => cue.text.zh), parseCues(subs('beeps.zh.srt')).map((cue) => cue.text));
    assert.deepEqual(both.cues, manifest.subtitles.cues);
    for (const cue of both.cues) assert.ok(Number.isInteger(cue.start) && Number.isInteger(cue.end) && cue.end > cue.start && cue.end <= both.durationMs);
  });

  test('the repository host serves the fixture', async () => {
    const index = await kit.client.getJson(`${REPO}/subtitles/index.json`);
    assert.deepEqual(index.files.map((f) => f.name), ['beeps.bilingual.json', 'beeps.ja.srt', 'beeps.ja.vtt', 'beeps.zh.srt', 'beeps.zh.vtt']);
    const vtt = await kit.client.get(`${REPO}/subtitles/beeps.zh.vtt`);
    assert.deepEqual([vtt.status, vtt.headers['content-type']], [200, 'text/vtt; charset=utf-8']);
    assert.equal(vtt.text(), subs('beeps.zh.vtt'));
    assert.equal((await kit.client.get(`${REPO}/subtitles/._beeps.ja.srt`)).status, 404);
    assert.equal((await kit.client.get(`${REPO}/subtitles/nope.srt`)).status, 404);
  });

  test('the beeps in the audio are where the cues are', { skip: haveFfmpeg ? false : 'ffmpeg is not installed' }, () => {
    for (const variant of manifest.variants) {
      // Decode to 8 kHz mono PCM and look at the loudness of 10 ms windows.
      const out = spawnSync('ffmpeg', ['-v', 'error', '-i', path.join(mediaDir, variant.mp4.file), '-vn', '-ac', '1', '-ar', '8000', '-f', 's16le', '-'], { maxBuffer: 64 * 1024 * 1024 });
      assert.equal(out.status, 0);
      const samples = new Int16Array(out.stdout.buffer, out.stdout.byteOffset, Math.floor(out.stdout.length / 2));
      const window = 80;
      const loud = [];
      for (let at = 0; at + window <= samples.length; at += window) {
        let sum = 0;
        for (let i = at; i < at + window; i++) sum += samples[i] * samples[i];
        loud.push(Math.sqrt(sum / window) > 1000);
      }
      const onsets = [];
      const lengths = [];
      for (let i = 0; i < loud.length; i++) {
        if (loud[i] && !loud[i - 1]) onsets.push(i * 10);
        if (loud[i] && !loud[i + 1]) lengths.push((i + 1) * 10 - onsets.at(-1));
      }
      assert.equal(onsets.length, beeps.length, `${variant.name}: ${onsets.join(', ')}`);
      for (const [i, onset] of onsets.entries()) {
        assert.ok(Math.abs(onset - beeps[i]) <= 40, `${variant.name}: beep ${i + 1} starts at ${onset} ms, the cue at ${beeps[i]} ms`);
        assert.ok(Math.abs(lengths[i] - manifest.beeps.durationMs) <= 60, `${variant.name}: beep ${i + 1} lasts ${lengths[i]} ms`);
      }
    }
  });

  test('a frame taken during a beep shows the white flash, a frame outside does not', { skip: haveFfmpeg ? false : 'ffmpeg is not installed' }, () => {
    const pixel = (file, seconds, x, y) => {
      const out = spawnSync('ffmpeg', ['-v', 'error', '-ss', String(seconds), '-i', file, '-frames:v', '1', '-vf', `crop=4:4:${x}:${y},format=rgb24`, '-f', 'rawvideo', '-']);
      assert.equal(out.status, 0);
      return [out.stdout[0], out.stdout[1], out.stdout[2]];
    };
    const variant = manifest.variants[0];
    const file = path.join(mediaDir, variant.mp4.file);
    // Centre of the flash box in the lower right corner (see scripts/generate-media.mjs).
    const x = Math.round(variant.width - variant.width / 8 + variant.width / 20);
    const y = Math.round(variant.height - variant.height / 4.5 + variant.height / 11.2);
    const during = pixel(file, 20.2, x, y);
    const outside = pixel(file, 25, x, y);
    assert.ok(during.every((c) => c > 200), `during the beep: ${during}`);
    assert.ok(!outside.every((c) => c > 200), `between beeps: ${outside}`);
  });
});

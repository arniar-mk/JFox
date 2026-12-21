#!/usr/bin/env node
// Generates the mock source's test media with ffmpeg. Everything is synthetic:
// ffmpeg's own "testsrc2" pattern (colour bars with a burnt-in timecode and frame
// counter) and a 1 kHz sine beep. Nothing is downloaded.
//
//   node scripts/generate-media.mjs            regenerate media/ (needs ffmpeg + ffprobe)
//
// The output is deterministic for one ffmpeg build (fixed keys, bitexact muxing), and
// it is meant to be committed so that CI and the tests need no ffmpeg.
import { spawnSync } from 'node:child_process';
import { createCipheriv, createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const mediaDir = path.join(root, 'media');
const workDir = path.join(root, '.work', 'generate-media');

export const DURATION_S = 60;
export const FPS = 25;
/** A 1 kHz beep of BEEP_MS starts at each of these times; a white box flashes with it. */
export const BEEP_TIMES_S = [10, 20, 30, 40, 50];
export const BEEP_MS = 500;
const SEGMENT_S = 4;
export const KEY_URI_PLACEHOLDER = 'mock-key-uri';

const VARIANTS = [
  { name: '360p', width: 640, height: 360, crf: 40, marker: '0x2E7D32', explicitIv: true },
  { name: '720p', width: 1280, height: 720, crf: 41, marker: '0x1565C0', explicitIv: false },
];

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${command} exited with ${result.status}\n${result.stderr.slice(-4000)}`);
  }
  return result.stdout;
}

const sha256 = (file) => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
/** AppleDouble sidecars ("._name") appear on exFAT volumes; they are never part of the media. */
const realFiles = (dir) => fs.readdirSync(dir).filter((name) => !name.startsWith('._') && name !== '.DS_Store');

function avcCodecString(mp4) {
  const bytes = fs.readFileSync(mp4);
  const at = bytes.indexOf(Buffer.from('avcC', 'latin1'));
  if (at < 0) throw new Error('no avcC box in ' + mp4);
  // avcC: configurationVersion, AVCProfileIndication, profile_compatibility, AVCLevelIndication
  return 'avc1.' + bytes.subarray(at + 5, at + 8).toString('hex');
}

function probe(file) {
  const out = run('ffprobe', ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', file]);
  const data = JSON.parse(out);
  const video = data.streams.find((s) => s.codec_type === 'video');
  const audio = data.streams.find((s) => s.codec_type === 'audio');
  return {
    durationMs: Math.round(Number(data.format.duration) * 1000),
    video: { codec: video.codec_name, profile: video.profile, width: video.width, height: video.height, frameRate: video.r_frame_rate, frames: Number(video.nb_frames) },
    audio: { codec: audio.codec_name, sampleRate: Number(audio.sample_rate), channels: audio.channels },
  };
}

function encodeMp4(variant) {
  const out = path.join(mediaDir, 'mp4', `${variant.name}.mp4`);
  const beep = `between(mod(t\\,10)\\,0\\,${BEEP_MS / 1000})*gte(t\\,${BEEP_TIMES_S[0]})*lte(t\\,${BEEP_TIMES_S.at(-1) + 1})`;
  const filter = [
    // The pattern is rendered small and enlarged without smoothing, so the burnt-in
    // timecode and frame number stay readable at both sizes.
    `[0:v]scale=${variant.width}:${variant.height}:flags=neighbor`,
    // White flash in the lower right corner for the length of each beep.
    `drawbox=x=iw-iw/8:y=ih-ih/4.5:w=iw/10:h=ih/5.6:color=white:t=fill:enable='${beep}'`,
    // A small coloured square tells the two variants apart at a glance (green 360p, blue 720p).
    `drawbox=x=iw/2-iw/32:y=ih/40:w=iw/16:h=ih/12:color=${variant.marker}:t=fill[v]`,
  ].join(',');
  run('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', `testsrc2=size=320x180:rate=${FPS}:duration=${DURATION_S}`,
    '-f', 'lavfi', '-i', `aevalsrc=exprs='0.4*sin(2*PI*1000*t)*${beep}':s=48000:d=${DURATION_S}`,
    '-filter_complex', filter, '-map', '[v]', '-map', '1:a',
    '-c:v', 'libx264', '-preset', 'slow', '-crf', String(variant.crf), '-profile:v', 'main', '-pix_fmt', 'yuv420p',
    '-g', String(FPS * 2), '-keyint_min', String(FPS * 2), '-sc_threshold', '0',
    '-c:a', 'aac', '-b:a', '32k', '-ac', '2', '-ar', '48000',
    '-movflags', '+faststart', '-map_metadata', '-1',
    '-fflags', '+bitexact', '-flags:v', '+bitexact', '-flags:a', '+bitexact',
    out,
  ]);
  return out;
}

function packageHls(variant, mp4) {
  const dir = path.join(mediaDir, 'hls', variant.name);
  const plainDir = path.join(workDir, `plain-${variant.name}`);
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(plainDir, { recursive: true });
  // 1. ffmpeg only cuts the MP4 into MPEG-TS segments (no re-encode).
  run('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-y', '-i', mp4, '-c', 'copy',
    '-f', 'hls', '-hls_time', String(SEGMENT_S), '-hls_playlist_type', 'vod', '-hls_segment_type', 'mpegts',
    '-hls_segment_filename', 'seg_%03d.ts', '-fflags', '+bitexact', 'index.m3u8',
  ], { cwd: plainDir });
  const plainPlaylist = fs.readFileSync(path.join(plainDir, 'index.m3u8'), 'utf8');
  // 2. This script encrypts every segment itself (AES-128-CBC, PKCS#7), so both IV
  //    rules of HLS are covered: 360p carries an explicit IV in the playlist, 720p
  //    carries none and each segment uses its media sequence number as IV.
  // Fixed test keys: the media is public synthetic material, the key only exercises
  // the AES-128 code path. The mock serves it behind a signed, expiring URL.
  const key = createHash('sha256').update(`jfox-mock-hls-key:${variant.name}`).digest().subarray(0, 16);
  const explicitIv = createHash('sha256').update(`jfox-mock-hls-iv:${variant.name}`).digest().subarray(0, 16);
  fs.writeFileSync(path.join(dir, 'key.bin'), key);
  const segments = [];
  let duration = 0;
  let target = SEGMENT_S;
  for (const line of plainPlaylist.split(/\r?\n/)) {
    const inf = /^#EXTINF:([\d.]+)/.exec(line);
    const targetDuration = /^#EXT-X-TARGETDURATION:(\d+)/.exec(line);
    if (targetDuration) target = Number(targetDuration[1]);
    if (inf) duration = Number(inf[1]);
    else if (line && !line.startsWith('#')) {
      const name = line.trim();
      const sequence = segments.length;
      const iv = Buffer.alloc(16);
      if (variant.explicitIv) explicitIv.copy(iv);
      else iv.writeUInt32BE(sequence, 12);
      const cipher = createCipheriv('aes-128-cbc', key, iv);
      const encrypted = Buffer.concat([cipher.update(fs.readFileSync(path.join(plainDir, name))), cipher.final()]);
      fs.writeFileSync(path.join(dir, name), encrypted);
      segments.push({ file: name, durationS: duration, bytes: encrypted.length, sha256: createHash('sha256').update(encrypted).digest('hex') });
    }
  }
  // 3. The stored playlist is a template: the server replaces the key URI with a
  //    freshly signed URL on every request.
  const playlist = [
    '#EXTM3U',
    '#EXT-X-VERSION:3',
    `#EXT-X-TARGETDURATION:${target}`,
    '#EXT-X-MEDIA-SEQUENCE:0',
    '#EXT-X-PLAYLIST-TYPE:VOD',
    `#EXT-X-KEY:METHOD=AES-128,URI="${KEY_URI_PLACEHOLDER}"${variant.explicitIv ? ',IV=0x' + explicitIv.toString('hex') : ''}`,
    ...segments.flatMap((s) => [`#EXTINF:${s.durationS.toFixed(6)},`, s.file]),
    '#EXT-X-ENDLIST',
    '',
  ].join('\n');
  fs.writeFileSync(path.join(dir, 'index.m3u8'), playlist);
  // 4. Independent check: ffmpeg's own HLS reader must decrypt and decode every frame.
  const checkDir = path.join(workDir, `check-${variant.name}`);
  fs.mkdirSync(checkDir, { recursive: true });
  for (const name of realFiles(dir)) fs.copyFileSync(path.join(dir, name), path.join(checkDir, name));
  fs.writeFileSync(path.join(checkDir, 'index.m3u8'), playlist.replace(KEY_URI_PLACEHOLDER, 'key.bin'));
  const counted = run('ffprobe', [
    '-v', 'error', '-allowed_extensions', 'ALL', '-count_frames', '-select_streams', 'v:0',
    '-show_entries', 'stream=nb_read_frames', '-of', 'csv=p=0', 'index.m3u8',
  ], { cwd: checkDir }).trim().split(/[\s,]+/)[0];
  if (Number(counted) !== DURATION_S * FPS) {
    throw new Error(`${variant.name}: encrypted HLS decodes to ${counted} frames, expected ${DURATION_S * FPS}`);
  }
  const total = segments.reduce((sum, s) => sum + s.bytes, 0);
  const seconds = segments.reduce((sum, s) => sum + s.durationS, 0);
  return {
    playlist: `hls/${variant.name}/index.m3u8`,
    keyFile: `hls/${variant.name}/key.bin`,
    keySha256: createHash('sha256').update(key).digest('hex'),
    keyUriPlaceholder: KEY_URI_PLACEHOLDER,
    iv: variant.explicitIv ? '0x' + explicitIv.toString('hex') : null,
    ivMode: variant.explicitIv ? 'explicit' : 'media-sequence',
    segmentSeconds: SEGMENT_S,
    decodedFramesCheckedWithFfprobe: Number(counted),
    segments,
    bytes: total,
    averageBandwidth: Math.ceil((total * 8) / seconds),
    bandwidth: Math.ceil(Math.max(...segments.map((s) => (s.bytes * 8) / s.durationS))),
  };
}

const stamp = (ms, comma) => {
  const h = Math.floor(ms / 3600000), m = Math.floor(ms / 60000) % 60, s = Math.floor(ms / 1000) % 60, f = ms % 1000;
  const two = (n) => String(n).padStart(2, '0');
  return `${two(h)}:${two(m)}:${two(s)}${comma ? ',' : '.'}${String(f).padStart(3, '0')}`;
};

function writeSubtitles() {
  const dir = path.join(mediaDir, 'subs');
  fs.mkdirSync(dir, { recursive: true });
  // One cue per beep. A cue starts exactly on its beep and stays for two seconds.
  const cues = BEEP_TIMES_S.map((t, index) => ({
    start: t * 1000,
    end: t * 1000 + 2000,
    text: {
      ja: `ビープ音 ${index + 1} 回目です。${t} 秒。`,
      zh: `第 ${index + 1} 声提示音。${t} 秒。`,
    },
  }));
  for (const language of ['ja', 'zh']) {
    const srt = cues.map((c, i) => `${i + 1}\n${stamp(c.start, true)} --> ${stamp(c.end, true)}\n${c.text[language]}\n`).join('\n');
    const vtt = 'WEBVTT\n\n' + cues.map((c, i) => `${i + 1}\n${stamp(c.start, false)} --> ${stamp(c.end, false)}\n${c.text[language]}\n`).join('\n');
    fs.writeFileSync(path.join(dir, `beeps.${language}.srt`), srt);
    fs.writeFileSync(path.join(dir, `beeps.${language}.vtt`), vtt);
  }
  // Both languages on one timeline, in the cue shape of packages/subtitle-core
  // ({start, end, text: {lang: string}}, integer milliseconds, end exclusive).
  fs.writeFileSync(path.join(dir, 'beeps.bilingual.json'), JSON.stringify({
    description: 'JFox mock subtitle fixture: one cue on every beep of the test clip.',
    durationMs: DURATION_S * 1000,
    languages: ['ja', 'zh'],
    cues,
  }, null, 2) + '\n');
  return {
    cues,
    files: realFiles(dir).sort().map((name) => ({ file: `subs/${name}`, bytes: fs.statSync(path.join(dir, name)).size, sha256: sha256(path.join(dir, name)) })),
  };
}

function main() {
  for (const tool of ['ffmpeg', 'ffprobe']) {
    const check = spawnSync(tool, ['-version'], { encoding: 'utf8' });
    if (check.status !== 0) throw new Error(`${tool} is required to regenerate the media (the committed media/ needs no ffmpeg)`);
  }
  for (const sub of ['mp4', 'hls', 'subs']) fs.rmSync(path.join(mediaDir, sub), { recursive: true, force: true });
  fs.mkdirSync(path.join(mediaDir, 'mp4'), { recursive: true });
  fs.rmSync(workDir, { recursive: true, force: true });
  fs.mkdirSync(workDir, { recursive: true });

  const variants = [];
  for (const variant of VARIANTS) {
    const mp4 = encodeMp4(variant);
    const info = probe(mp4);
    const hls = packageHls(variant, mp4);
    variants.push({
      name: variant.name,
      width: variant.width,
      height: variant.height,
      codecs: `${avcCodecString(mp4)},mp4a.40.2`,
      frameRate: FPS,
      mp4: { file: `mp4/${variant.name}.mp4`, bytes: fs.statSync(mp4).size, sha256: sha256(mp4), ...info },
      hls,
    });
    process.stdout.write(`${variant.name}: mp4 ${fs.statSync(mp4).size} bytes, hls ${hls.bytes} bytes in ${hls.segments.length} segments\n`);
  }
  const subtitles = writeSubtitles();
  const manifest = {
    description: 'Synthetic JFox mock media: ffmpeg testsrc2 colour bars with burnt-in timecode and frame number, 1 kHz beeps.',
    generator: 'scripts/generate-media.mjs',
    ffmpeg: run('ffmpeg', ['-version']).split('\n')[0],
    durationMs: DURATION_S * 1000,
    frameRate: FPS,
    beeps: { frequencyHz: 1000, durationMs: BEEP_MS, startsMs: BEEP_TIMES_S.map((t) => t * 1000) },
    variants,
    subtitles,
  };
  fs.writeFileSync(path.join(mediaDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  fs.rmSync(workDir, { recursive: true, force: true });
  const total = variants.reduce((sum, v) => sum + v.mp4.bytes + v.hls.bytes, 0);
  process.stdout.write(`total media: ${(total / 1048576).toFixed(2)} MiB\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();

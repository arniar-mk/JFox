#!/usr/bin/env node
// Development launcher: starts the headless core on a loopback port and waits for Ctrl-C.
// Run it on Electron's Node, the one the app ships on:
//
//   pnpm core:dev --mock                      core + the local mock source (route P), for trying things by hand
//   pnpm core:dev --mock --play [work id]     the same, and get the mock's test clip ready to play (milestone M4)
//   pnpm core:dev --data <dir> [--proxy <url>] [--port <n>]
//
//   --mock         also start tools/mock-source, trust its throw-away CA in THIS process and
//                  use its router as the proxy. Nothing outside the mock can then be reached.
//   --play [id]    with --mock: install the mock plugin "jfoxmock" from the mock's repository into
//                  a throw-away data directory, ask the reader for the film (default m101), issue
//                  media tokens and print addresses and ffplay/ffprobe commands for them. The
//                  clip is the mock's colour bars with beeps; the data directory is removed at exit.
//   --data <dir>   where data/ and keys/ go. Default: a folder in the system's temp directory
//                  that is kept between runs (printed at start).
//   --proxy <url>  HTTP proxy for source requests (ignored with --mock).
//   --port <n>     loopback port. Default: chosen by the system. 8787 is refused.
//
// This is a developer tool, not the app: there is no UI, no gate cookie and no route
// allow-list here (those belong to the desktop shell, milestone M5). The server binds
// 127.0.0.1 only and, as upstream's local mode does, gives any local caller a session.
// A fresh data directory lists zero sources; nothing is installed unless you add it.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import tls from 'node:tls';
import { createCore } from '../dist/index.js';

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const value = (name) => {
  const at = args.indexOf(name);
  return at >= 0 ? args[at + 1] : undefined;
};
if (flag('--help') || flag('-h')) {
  console.log('usage: pnpm core:dev [--mock [--play [work id]]] [--data <dir>] [--proxy <url>] [--port <n>]');
  process.exit(0);
}
const play = flag('--play');
if (play && !flag('--mock')) {
  console.error('--play needs --mock: the only thing this launcher ever plays is the mock source\'s test clip.');
  process.exit(1);
}
if (play && value('--data')) {
  console.error('--play uses a throw-away data directory, so that the mock plugin is never installed into a real one. Leave --data out.');
  process.exit(1);
}
const playWork = play && /^m\d{3}$/.test(value('--play') ?? '') ? value('--play') : 'm101';

// With --play the mock plugin is installed, so the data goes to a folder of its own that is removed at exit.
const throwAway = play ? fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'jfox-core-play-'))) : undefined;
const root = throwAway ?? path.resolve(value('--data') ?? path.join(os.tmpdir(), 'jfox-core-dev'));
let mock;
let core;
let stopping = false;
/** Closes the core, the mock and the throw-away folder, reports what failed, and always exits. */
const stop = async (code = 0) => {
  if (stopping) return;
  stopping = true;
  let exitCode = code;
  for (const [label, step] of [
    ['closing the core', () => core?.close()],
    ['closing the mock source', () => mock?.close()],
    ['removing the throw-away data directory', () => throwAway && fs.rmSync(throwAway, { recursive: true, force: true, maxRetries: 3 })],
  ]) {
    try {
      await step();
    } catch (error) {
      console.error(label + ' failed: ' + (error?.stack ?? error));
      exitCode ||= 1;
    }
  }
  process.exit(exitCode);
};

/**
 * --play: does over the loopback API what the app's player will do (install is the one
 * step a user would confirm by hand in the app; here it is this developer command).
 */
async function prepareClip(origin) {
  let cookie = '';
  const call = async (method, route, body) => {
    const response = await fetch(origin + route, {
      method,
      headers: { accept: 'application/json', ...(cookie ? { cookie } : {}), ...(body ? { 'content-type': 'application/json', origin } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const session = response.headers.getSetCookie().find((line) => line.startsWith('hp_session='));
    if (session) cookie = session.split(';')[0];
    const json = await response.json();
    if (!response.ok) throw Object.assign(new Error(`${method} ${route}: ${response.status} ${json?.error?.code ?? ''}`), { code: json?.error?.code });
    return json;
  };
  // The mock signs its stream addresses for 60 s by default; an hour is kinder to someone watching by hand.
  await mock.control('POST', '/state', { streamTtlSeconds: 3600, keyTtlSeconds: 3600 });
  const candidate = await call('POST', '/api/v1/source-packages/repository-preview', { url: mock.repositoryUrl, key: 'jfoxmock' });
  await call('POST', '/api/v1/source-packages/install', {
    source: candidate.source,
    candidateId: candidate.candidateId,
    expectedSha256: candidate.sha256,
    expectedVersion: candidate.version,
    expectedCurrentVersion: candidate.currentVersion,
    confirmed: true,
    requestKey: 'core-dev-play-' + process.pid,
  });
  const reader = await call('GET', `/api/v1/reader/jfoxmock/${playWork}/_`);
  const choices = (await call('GET', `/api/v1/works/jfoxmock/${playWork}/media-choices/_`)).items;
  const token = async (authorization) => (await call('POST', '/api/v1/media/tokens', authorization)).token;
  const streams = [{ label: 'HLS, both variants (AES-128)', format: 'hls', address: `${origin}/api/v1/media/${await token(reader.mediaAuthorization)}` }];
  for (const choice of choices) streams.push({ label: choice.label, format: choice.format ?? 'mp4', address: `${origin}/api/v1/media/${await token(choice.mediaAuthorization)}` });
  return { title: reader.title, cookie, streams };
}
process.on('SIGINT', () => void stop(0));
process.on('SIGTERM', () => void stop(0));

try {
  let proxyUrl = value('--proxy');
  if (flag('--mock')) {
    const { startMockSource } = await import('../../../tools/mock-source/src/index.mjs');
    mock = await startMockSource();
    // Test hook, in this development process only: trust the mock's CA and nothing else.
    tls.setDefaultCACertificates([mock.caCertPem]);
    proxyUrl = mock.proxyUrl;
  }
  core = await createCore({
    dataDir: path.join(root, 'data'),
    keyDir: path.join(root, 'keys'),
    network: { proxyUrl },
    staticFallback: (request, reply) =>
      reply
        .code(request.url.split('?')[0] === '/' ? 200 : 404)
        .type('text/html; charset=utf-8')
        .send('<!doctype html><meta charset="utf-8"><title>JFox core</title><p>JFox headless core (development launcher). There is no UI here; the API is under <code>/api/v1/</code>.</p>'),
  });
  const { origin } = await core.listen(value('--port') === undefined ? 0 : Number(value('--port')));
  console.log('JFox core listening on ' + origin);
  console.log('  WARNING       development tool: no gate cookie and no route allow-list. Any local program can call every');
  console.log('                upstream route on this port. The desktop app (pnpm app:dev) is the product path.');
  console.log('  node          ' + (process.versions.electron ? 'Electron ' + process.versions.electron + ' as Node ' + process.versions.node : 'Node ' + process.versions.node));
  console.log('  data          ' + root);
  console.log('  compatibility ' + core.compatibilityVersion + ' (plugin minAppVersion is judged against this)');
  console.log('  user agent    ' + core.userAgent);
  console.log('  proxy         ' + (proxyUrl ?? 'none (direct, pinned connections)'));
  console.log('  sources       ' + core.host.registry.list().length + ' installed');
  if (mock) {
    console.log('  mock          repository ' + mock.repositoryUrl + '   control ' + mock.controlUrl + '   token ' + mock.controlToken);
    console.log('');
    console.log('Try (the session cookie is kept in a jar file; writes need an Origin and a requestKey):');
    console.log("  curl -s -c jar -b jar " + origin + "/api/v1/sources");
    console.log("  curl -s -c jar -b jar -H 'origin: " + origin + "' -H 'content-type: application/json' -d '{\"url\":\"" + mock.repositoryUrl + "\"}' " + origin + '/api/v1/source-packages/repository');
  }
  if (play) {
    const clip = await prepareClip(origin);
    console.log('');
    console.log(`"${clip.title}" (${playWork}) through the media proxy. Tokens belong to this session cookie and last two hours:`);
    console.log('  ' + clip.cookie);
    for (const stream of clip.streams) console.log('  ' + stream.label.padEnd(30) + ' ' + stream.address);
    const hlsOptions = '-allowed_extensions ALL -extension_picky 0 ';
    console.log('Watch (ffplay talks to 127.0.0.1 only; -extension_picky needs ffmpeg 7.1 or later, leave it out on older ones):');
    for (const stream of clip.streams.slice(0, 1).concat(clip.streams.filter((item) => item.format !== 'hls').slice(0, 1))) {
      console.log(`  ffplay -headers 'Cookie: ${clip.cookie}' ${stream.format === 'hls' ? hlsOptions : ''}'${stream.address}'`);
    }
    console.log(`  curl -s -H 'Cookie: ${clip.cookie}' '${clip.streams[0].address}'        # the rewritten master playlist`);
  }
  console.log('Ctrl-C stops it.');
} catch (error) {
  console.error('could not start: ' + (error?.code ? error.code + ': ' : '') + (error?.message ?? error));
  await stop(1);
}

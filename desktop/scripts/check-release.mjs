#!/usr/bin/env node
// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// pnpm check:release - starts the built app as the owner will and checks it.
//
//   node scripts/check-release.mjs [--app <path>] [--idle <seconds>] [--keep]
//
// On macOS the app is JFox.app; on Windows it is the folder with JFox.exe, which is also what
// the installer puts on the computer (--app <that folder> checks an installed one).
//
// What it does, in order:
//   1. Takes the mock source's synthetic video (colour bars and beeps, one minute) and writes
//      two subtitle files with invented lines (Chinese and Japanese), in
//      desktop/.tmp/release-check/media.
//   2. Starts the app's executable with an empty throw-away data
//      directory (--user-data-dir, which Electron honours; the packaged app reads nothing
//      else from its command line) and the DevTools port on 127.0.0.1 (port chosen by the
//      system). The window opens on screen, as for the owner.
//   0. app.asar holds what the backend and the player need (the shared libraries, hls.js's
//      two served files and its licence) and not the hls.js package.
//   3. Over the DevTools protocol, in JFox's own window only (the app has no source
//      installed and no other page exists): the UI build is the one inside the app; on a
//      reload the window asks JFox's own catalogue route and gets 200, while upstream's
//      source list, internal in a packaged build, answers 404 to a request with the
//      window's own cookies (sent from here, not from the page); the
//      window's size; a screenshot of Home; idle memory of the whole process tree after
//      --idle seconds (default 20); then #/play/local: the video and both subtitle files
//      are handed to the page's own file input (DOM.setFileInputFiles), the page's own
//      Play buttons are pressed, and playback, the subtitle lines on the picture and the
//      dialogue band are checked; a screenshot of the player.
//   4. Quits the app (SIGTERM; on Windows its window is asked to close, as its X does; both
//      take the app's own quit path: before-quit, server, plugin runners and database closed) and checks that no process of it is left and
//      both ports are closed. The data directory is removed; anything the run left in
//      ~/Library for this app (the empty preferences file macOS writes) is removed too.
//
// Output: desktop/.tmp/release-check/{result.json, app.log, home.png, play-local-picker.png,
// play-local.png}. Exit code 0 only when every check passed.
//
// Rule 1 of desktop/README.md: nothing here touches a third-party page. The two element
// presses are on JFox's own buttons in JFox's own window (EXEMPT in lint-policy.mjs).
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { connect } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { desktopRoot, rel, walk } from './lib/fsx.mjs';

const args = process.argv.slice(2);
const option = (name) => {
  const at = args.indexOf('--' + name);
  return at >= 0 ? args[at + 1] : undefined;
};
const windows = process.platform === 'win32';
const wantedApp = option('app') ?? join(desktopRoot, windows ? 'release/win-x64' : 'release/mac-arm64/JFox.app');
if (!existsSync(wantedApp)) {
  console.error('no app at ' + wantedApp + ' (pnpm release:' + (windows ? 'windows' : 'mac') + ' first)');
  process.exit(1);
}
const appPath = realpathSync.native(wantedApp);
const idleSeconds = Number(option('idle') ?? 20);
const keep = args.includes('--keep');
const executable = join(appPath, windows ? 'JFox.exe' : 'Contents/MacOS/JFox');
const resources = join(appPath, windows ? 'resources' : 'Contents/Resources');
const out = join(desktopRoot, '.tmp/release-check');
const media = join(out, 'media');
const BUNDLE_ID = 'local.jfox.desktop';

const results = [];
const facts = {};
const check = (name, ok, detail) => {
  results.push({ name, ok: Boolean(ok), detail });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? '  ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : ''));
  return Boolean(ok);
};
const say = (line) => console.log('[check] ' + line);

rmSync(out, { recursive: true, force: true });
mkdirSync(media, { recursive: true });

// ---------------------------------------------------------------- 0. the archive

const asarFiles = new Set(
  createRequire(import.meta.url)('@electron/asar')
    .listPackage(join(resources, 'app.asar'), { isPack: false })
    .map((path) => path.replaceAll('\\', '/').replace(/^\//, '')),
);
const NEEDED = ['jfox/app/shared/codes/index.js', 'jfox/app/shared/codes/index.js.sha256', 'jfox/app/shared/names/index.js', 'jfox/app/shared/subtitle-core/index.js', 'jfox/vendor/hls/hls.min.js', 'jfox/vendor/hls/hls.worker.js', 'jfox/vendor/hls/LICENSE'];
check('app.asar holds the shared libraries and hls.js\'s two files with its licence', NEEDED.every((path) => asarFiles.has(path)), NEEDED.filter((path) => !asarFiles.has(path)));
check('app.asar does not hold the hls.js package', ![...asarFiles].some((path) => path.startsWith('jfox/node_modules/hls.js')), [...asarFiles].filter((path) => path.includes('node_modules/hls.js')).slice(0, 3));

// ---------------------------------------------------------------- helpers

function processes() {
  if (windows) {
    const query = 'Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,WorkingSetSize,CommandLine | ConvertTo-Json -Compress';
    const answer = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '[Console]::OutputEncoding = [Text.Encoding]::UTF8; ' + query], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, windowsHide: true }).stdout ?? '';
    return JSON.parse(answer).map((row) => ({ pid: row.ProcessId, ppid: row.ParentProcessId, rssKB: Math.round((row.WorkingSetSize ?? 0) / 1024), command: row.CommandLine ?? '' }));
  }
  const listing = spawnSync('ps', ['-axo', 'pid=,ppid=,rss=,command='], { encoding: 'utf8' }).stdout ?? '';
  return listing
    .split('\n')
    .map((line) => line.trim().match(/^(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/))
    .filter(Boolean)
    .map((match) => ({ pid: Number(match[1]), ppid: Number(match[2]), rssKB: Number(match[3]), command: match[4] }));
}
/** The process and all its descendants. */
function tree(rootPid) {
  const rows = processes();
  const members = new Set([rootPid]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const row of rows) {
      if (!members.has(row.pid) && members.has(row.ppid)) {
        members.add(row.pid);
        grew = true;
      }
    }
  }
  return rows.filter((row) => members.has(row.pid));
}
/** Every process started from this app bundle or using this data directory. */
const ofThisApp = (userData) => processes().filter((row) => (row.command.includes(windows ? executable : appPath + '/Contents/') || (userData && row.command.includes(userData))) && !row.command.includes('check-release'));
const kind = (command) => (command.includes('--type=') ? command.match(/--type=([a-z-]+)/)[1] + (command.match(/--utility-sub-type=([\w.]+)/)?.[1] ? ' ' + command.match(/--utility-sub-type=([\w.]+)/)[1].replace(/\.mojom\.\w+$/, '') : '') : command.includes('ELECTRON_RUN_AS_NODE') || command.includes('--permission') ? 'plugin runner' : 'main');

/** Total physical footprint (MiB) of the given processes, as Activity Monitor counts memory. */
function footprint(pids) {
  if (windows) return {};
  const result = spawnSync('footprint', ['--noCategories', '-f', 'bytes', ...pids.flatMap((pid) => ['-p', String(pid)])], { encoding: 'utf8' });
  const text = (result.stdout ?? '') + (result.stderr ?? '');
  const total = text.match(/Footprint:\s*(\d+)\s*B/gi);
  if (!total) return { text: text.trim().split('\n').slice(-3).join(' | ') };
  const values = total.map((line) => Number(line.match(/(\d+)/)[1]));
  return { totalMiB: Math.round((Math.max(...values) / 1048576) * 10) / 10, raw: text.trim().split('\n').filter((line) => /footprint/i.test(line)).slice(-4) };
}

/** Every Internet socket (TCP and UDP, any state) of the given processes, from lsof (Windows: netstat). */
function internetSockets(pids) {
  if (windows) {
    const listing = spawnSync('netstat', ['-ano'], { encoding: 'utf8', windowsHide: true }).stdout ?? '';
    return listing
      .split('\n')
      .map((line) => line.trim().split(/\s+/))
      .filter((columns) => /^(?:TCP|UDP)$/.test(columns[0]) && pids.includes(Number(columns.at(-1))))
      .map((columns) => ({ pid: Number(columns.at(-1)), protocol: columns[0], state: columns.length > 4 ? columns[3] : '', name: columns[1] + (/^(?:0\.0\.0\.0:0|\[::\]:0|\*:\*)$/.test(columns[2]) ? '' : '->' + columns[2]) }));
  }
  const listing = spawnSync('lsof', ['-nP', '-a', '-p', pids.join(','), '-i'], { encoding: 'utf8' }).stdout ?? '';
  return listing
    .split('\n')
    .slice(1)
    .filter(Boolean)
    .map((line) => line.trim().split(/\s+/))
    .map((columns) => ({ pid: Number(columns[1]), protocol: columns[7], name: columns.slice(8).join(' ') }));
}
/** True when every address in an lsof NAME (local, and remote after ->) is the loopback address. */
const loopbackOnly = (name) => name.replace(/\s*\(.*\)$/, '').split('->').every((end) => /^(?:127\.0\.0\.1|\[::1\]):\d+$/.test(end));

const portOpen = (port) =>
  new Promise((resolve) => {
    const socket = connect({ host: '127.0.0.1', port });
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('error', () => resolve(false));
  });

/** A minimal DevTools-protocol client over Node's own WebSocket. */
class Cdp {
  static open(url) {
    return new Promise((resolve, reject) => {
      const socket = new WebSocket(url);
      socket.addEventListener('open', () => resolve(new Cdp(socket)), { once: true });
      socket.addEventListener('error', () => reject(new Error('cannot connect to ' + url)), { once: true });
    });
  }
  constructor(socket) {
    this.socket = socket;
    this.next = 0;
    this.pending = new Map();
    this.listeners = new Set();
    socket.addEventListener('message', (event) => {
      const message = JSON.parse(String(event.data));
      if (message.id !== undefined && this.pending.has(message.id)) {
        const { resolve, reject, method } = this.pending.get(message.id);
        this.pending.delete(message.id);
        if (message.error) reject(new Error(method + ': ' + message.error.message));
        else resolve(message.result);
      } else if (message.method) {
        for (const listener of this.listeners) listener(message);
      }
    });
  }
  send(method, params = {}, sessionId) {
    const id = ++this.next;
    this.socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, method });
      setTimeout(() => {
        if (this.pending.delete(id)) reject(new Error(method + ' timed out'));
      }, 30_000).unref();
    });
  }
  close() {
    this.socket.close();
  }
}

// ---------------------------------------------------------------- 1. test media

const clip = join(media, 'jfox-check-clip.mp4');
cpSync(join(desktopRoot, 'tools/mock-source/media/mp4/720p.mp4'), clip);
// Invented lines. Cue n runs from START[n] to END[n] seconds.
const CUES = [
  [1.0, 3.5, '灯还亮着，我们再等一会儿。', 'まだ明かりがついている。もう少し待とう。'],
  [4.5, 7.0, '末班车已经开走了。', '終電はもう出てしまった。'],
  [8.0, 10.5, '明天早上七点在这里见。', '明日の朝七時にここで会おう。'],
  [12.0, 15.0, '雨好像停了。', '雨はやんだみたいだ。'],
  [17.0, 20.0, '谢谢你陪我走这一段路。', '一緒に歩いてくれてありがとう。'],
];
const stamp = (seconds) => {
  const ms = Math.round(seconds * 1000);
  const pad = (value, width = 2) => String(value).padStart(width, '0');
  return pad(Math.floor(ms / 3600000)) + ':' + pad(Math.floor(ms / 60000) % 60) + ':' + pad(Math.floor(ms / 1000) % 60) + ',' + pad(ms % 1000, 3);
};
const srt = (column) => CUES.map((cue, index) => index + 1 + '\n' + stamp(cue[0]) + ' --> ' + stamp(cue[1]) + '\n' + cue[column] + '\n').join('\n');
const zhFile = join(media, 'jfox-check-clip.zh.srt');
const jaFile = join(media, 'jfox-check-clip.ja.srt');
writeFileSync(zhFile, srt(2));
writeFileSync(jaFile, srt(3));
say('test media: ' + rel(clip) + ' (' + Math.round(statSync(clip).size / 1024) + ' KiB, 60 s, 1280x720 H.264/AAC), two .srt files with ' + CUES.length + ' lines each');

// ---------------------------------------------------------------- 2. launch

// Where a run without its own data directory would write.
const library = windows ? { AppData: join(process.env.APPDATA ?? homedir(), 'JFox') } : {
  'Application Support': join(homedir(), 'Library/Application Support/JFox'),
  Caches: join(homedir(), 'Library/Caches/' + BUNDLE_ID),
  CachesByName: join(homedir(), 'Library/Caches/JFox'),
  Preferences: join(homedir(), 'Library/Preferences/' + BUNDLE_ID + '.plist'),
  'Saved Application State': join(homedir(), 'Library/Saved Application State/' + BUNDLE_ID + '.savedState'),
  HTTPStorages: join(homedir(), 'Library/HTTPStorages/' + BUNDLE_ID),
};
const before = Object.fromEntries(Object.entries(library).map(([name, path]) => [name, existsSync(path)]));
const already = ofThisApp();
if (!check('no process of this app runs before the check', already.length === 0, already.map((row) => row.pid))) process.exit(1);

const userData = realpathSync.native(mkdtempSync(join(tmpdir(), 'jfox-release-check-')));
check('throw-away data directory is empty before launch', walk(userData).length === 0, userData);

const started = performance.now();
const environment = { ...process.env };
// Set by `pnpm electron-node`; it would start a bare Node instead of the app.
delete environment.ELECTRON_RUN_AS_NODE;
const child = spawn(executable, ['--user-data-dir=' + userData, '--remote-debugging-port=0'], { stdio: ['ignore', 'pipe', 'pipe'], detached: true, env: environment });
let log = '';
let readyLine;
let devtoolsUrl;
/** Reads a stream line by line (a chunk may end in the middle of a line). */
const lines = () => {
  let partial = '';
  return (chunk) => {
    log += chunk;
    const parts = (partial + chunk).split('\n');
    partial = parts.pop() ?? '';
    for (const line of parts) {
      if (line.startsWith('JFOX_APP_READY ')) readyLine ??= { at: performance.now() - started, ...JSON.parse(line.slice('JFOX_APP_READY '.length)) };
      const match = line.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (match) devtoolsUrl ??= match[1];
    }
  };
};
child.stdout.setEncoding('utf8').on('data', lines());
child.stderr.setEncoding('utf8').on('data', lines());
let exited;
const exit = new Promise((resolve) => child.once('exit', (code, signal) => resolve((exited = { code, signal, at: performance.now() }))));
const killAll = () => {
  for (const row of ofThisApp(userData)) {
    try {
      process.kill(row.pid, 'SIGKILL');
    } catch {}
  }
};
process.on('exit', () => {
  if (!exited) killAll();
});
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => process.exit(130));

for (let waited = 0; (!readyLine || !devtoolsUrl) && !exited && waited < 60_000; waited += 100) await sleep(100);
writeFileSync(join(out, 'app.log'), log);
if (!check('the app starts (self-tests pass, JFOX_APP_READY)', readyLine && devtoolsUrl, readyLine ? { startupMs: Math.round(readyLine.at), origin: readyLine.origin } : log.split('\n').slice(-8).join(' | '))) {
  killAll();
  process.exit(1);
}
const selfTests = log.split('\n').filter((line) => line.startsWith('self-test '));
check('four startup self-tests pass (runner lock, sqlite, runner under the production fuses, volume key)', selfTests.length === 4 && selfTests.every((line) => line.includes(' PASS ')), selfTests.map((line) => line.replace(/\s+/g, ' ').slice(0, 110)));
check('userData is the throw-away directory', readyLine.userData === userData, readyLine.userData);
const mainPid = child.pid;
const origin = readyLine.origin;
const appPort = Number(new URL(origin).port);
const devtoolsPort = Number(new URL(devtoolsUrl).port);

const sockets = internetSockets([mainPid])
  .filter((socket) => socket.protocol === 'TCP' && (windows ? socket.name.indexOf('->') < 0 : / \(LISTEN\)$/.test(socket.name)))
  .map((socket) => socket.name.replace(/ \(LISTEN\)$/, ''));
facts.listening = sockets;
check('every listening socket of the app is on 127.0.0.1 (app server and DevTools port)', sockets.length >= 2 && sockets.every((address) => address.startsWith('127.0.0.1:')) && sockets.includes('127.0.0.1:' + appPort) && sockets.includes('127.0.0.1:' + devtoolsPort), sockets);

// ---------------------------------------------------------------- 3. the window

const buildInfo = existsSync(join(desktopRoot, 'release/build-info.json')) ? JSON.parse(readFileSync(join(desktopRoot, 'release/build-info.json'), 'utf8')) : {};
let cdp;
try {
  cdp = await Cdp.open(devtoolsUrl);
  let page;
  for (let waited = 0; !page && waited < 20_000; waited += 200) {
    const { targetInfos } = await cdp.send('Target.getTargets');
    page = targetInfos.find((target) => target.type === 'page' && target.url.startsWith(origin + '/'));
    if (!page) await sleep(200);
  }
  const { targetInfos: allTargets } = await cdp.send('Target.getTargets');
  facts.targets = allTargets.map((target) => ({ type: target.type, url: target.url.replace(/#.*$/, '') }));
  check('one window, on the app origin, and no other page', page && allTargets.filter((target) => target.type === 'page').length === 1, facts.targets);
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId: page.targetId, flatten: true });
  cdp.sessionId = sessionId;
  const problems = [];
  cdp.listeners.add((message) => {
    if (message.sessionId !== sessionId) return;
    if (message.method === 'Runtime.exceptionThrown') problems.push('exception: ' + (message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text).slice(0, 200));
    if (message.method === 'Runtime.consoleAPICalled' && (message.params.type === 'error' || message.params.type === 'assert')) problems.push('console.' + message.params.type + ': ' + message.params.args.map((arg) => arg.value ?? arg.description ?? '').join(' ').slice(0, 200));
    if (message.method === 'Log.entryAdded' && message.params.entry.level === 'error') problems.push('log: ' + message.params.entry.text.slice(0, 200) + (message.params.entry.url ? ' ' + message.params.entry.url : ''));
  });
  await cdp.send('Runtime.enable', {}, sessionId);
  await cdp.send('Log.enable', {}, sessionId);
  await cdp.send('Page.enable', {}, sessionId);
  await cdp.send('DOM.enable', {}, sessionId);

  const evaluate = async (expression) => {
    const reply = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId);
    if (reply.exceptionDetails) throw new Error('page script failed: ' + (reply.exceptionDetails.exception?.description ?? reply.exceptionDetails.text));
    return reply.result.value;
  };
  const waitFor = async (label, expression, timeoutMs = 15_000) => {
    const until = performance.now() + timeoutMs;
    for (;;) {
      const value = await evaluate(expression);
      if (value) return value;
      if (performance.now() > until) throw new Error('timed out waiting for ' + label);
      await sleep(150);
    }
  };
  const screenshot = async (name) => {
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' }, sessionId);
    writeFileSync(join(out, name), Buffer.from(data, 'base64'));
    return rel(join(out, name));
  };

  const home = await waitFor(
    'the UI to render',
    `(() => { const root = document.getElementById('root'); if (!root || root.children.length === 0 || document.body.innerText.trim().length < 20) return null;
       return { title: document.title, script: document.querySelector('script[src*="assets/app-"]')?.getAttribute('src'), bridge: window.jfoxDesktop ?? null, hash: location.hash, visibility: document.visibilityState,
                text: document.body.innerText.replace(/\\s+/g, ' ').slice(0, 160), viewport: [innerWidth, innerHeight] }; })()`,
    30_000,
  );
  facts.uiMs = Math.round(performance.now() - started);
  facts.home = home;
  check('the window shows the UI build that is inside the app', home.script && buildInfo.ui?.script && home.script.endsWith(buildInfo.ui.script), { served: home.script, built: buildInfo.ui?.script, uiShownMs: facts.uiMs });
  check('the preload bridge is the frozen {shell, platform, version}', home.bridge && home.bridge.shell === 'electron' && home.bridge.platform === process.platform && home.bridge.version === buildInfo.versions?.app, home.bridge);
  check('the window is visible', home.visibility === 'visible', home.visibility);
  // Electron has no Browser.getWindowForTarget; the page sees its window's outer size and place.
  facts.window = await evaluate('({ width: outerWidth, height: outerHeight, x: screenX, y: screenY, screen: [screen.availWidth, screen.availHeight] })');
  check('the window is open at no less than the 960 x 600 minimum', facts.window.width >= 960 && facts.window.height >= 600, facts.window);
  await sleep(2_500);
  facts.screenshots = { home: await screenshot('home.png') };

  // ---------------------------------------------------------------- the backend the window talks to

  // What the window asks while it loads: watched over a reload.
  const answered = [];
  cdp.listeners.add((message) => {
    if (message.sessionId === sessionId && message.method === 'Network.responseReceived') answered.push({ url: message.params.response.url, status: message.params.response.status });
  });
  await cdp.send('Network.enable', {}, sessionId);
  await cdp.send('Page.reload', {}, sessionId);
  await waitFor('the UI to render after the reload', "document.getElementById('root')?.children.length > 0 && document.body.innerText.trim().length >= 20", 30_000);
  for (let waited = 0; waited < 10_000 && !answered.some((item) => item.url === origin + '/api/v1/jfox/catalog'); waited += 200) await sleep(200);
  await cdp.send('Network.disable', {}, sessionId);
  const catalog = answered.find((item) => item.url === origin + '/api/v1/jfox/catalog');
  facts.jfoxRequests = answered.filter((item) => item.url.startsWith(origin + '/api/')).map((item) => item.url.slice(origin.length) + ' ' + item.status);
  check('the window asked JFox\'s catalogue route (R1) and got 200', catalog?.status === 200, facts.jfoxRequests);
  // Asked with the window's own cookies, from here: a 404 in the page would be a console error.
  await cdp.send('Network.enable', {}, sessionId);
  const { cookies } = await cdp.send('Network.getCookies', { urls: [origin + '/'] }, sessionId);
  await cdp.send('Network.disable', {}, sessionId);
  const cookie = cookies.map((item) => item.name + '=' + item.value).join('; ');
  const sources = await Promise.all(['/api/v1/sources', '/api/v1/jfox/sources'].map(async (path) => {
    const response = await fetch(origin + path, { headers: { cookie, accept: 'application/json' } });
    return { path, status: response.status, body: await response.json() };
  }));
  check("upstream's source list is not open to the window in a packaged build (404), JFox's is (200)", sources[0].status === 404 && sources[0].body.error?.causeCategory === 'not_found' && sources[1].status === 200 && Array.isArray(sources[1].body.sources), sources.map((item) => item.path + ' ' + item.status));

  // ---------------------------------------------------------------- idle memory

  say('idle for ' + idleSeconds + ' s on Home, then measuring memory');
  await sleep(idleSeconds * 1000);
  const idleTree = tree(mainPid);
  const idleFootprint = footprint(idleTree.map((row) => row.pid));
  facts.idleMemory = {
    afterSeconds: idleSeconds,
    rssMiBTotal: Math.round(idleTree.reduce((sum, row) => sum + row.rssKB, 0) / 102.4) / 10,
    footprint: idleFootprint,
    processes: idleTree.map((row) => ({ pid: row.pid, kind: kind(row.command), rssMiB: Math.round(row.rssKB / 102.4) / 10 })),
  };
  facts.socketsIdle = internetSockets(idleTree.map((row) => row.pid));
  check('idle memory recorded', facts.idleMemory.rssMiBTotal > 0, { rssMiB: facts.idleMemory.rssMiBTotal, footprintMiB: idleFootprint.totalMiB, processes: facts.idleMemory.processes.map((row) => row.kind + ' ' + row.rssMiB) });

  // ---------------------------------------------------------------- 4. #/play/local

  await cdp.send('Page.navigate', { url: origin + '/#/play/local' }, sessionId);
  await waitFor('the local player picker', `location.hash === '#/play/local' && Boolean(document.querySelector('input[type=file]'))`);
  const { root } = await cdp.send('DOM.getDocument', { depth: 0 }, sessionId);
  const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: 'input[type=file]' }, sessionId);
  await cdp.send('DOM.setFileInputFiles', { nodeId, files: [clip, zhFile, jaFile] }, sessionId);
  const staged = await waitFor(
    'the three files to be laid out',
    // The video is named by its title (the file name without .mp4); each subtitle file by its name and its count of lines.
    `(() => { const text = document.body.innerText; const ready = text.includes('jfox-check-clip') && text.includes('jfox-check-clip.zh.srt') && text.includes('jfox-check-clip.ja.srt') && (text.match(/5\\s*lines/g) || []).length >= 2 && !text.includes('Reading');
       const play = [...document.querySelectorAll('button')].find((button) => button.textContent.trim() === 'Play');
       return ready && play && !play.disabled ? text.replace(/\\s+/g, ' ').slice(0, 400) : null; })()`,
  );
  check('the page took the video and both subtitle files through its own file input (5 lines read from each)', Boolean(staged), staged.slice(0, 200));
  facts.screenshots.picker = await screenshot('play-local-picker.png');

  // JFox's own Play button (lint EXEMPT: JFox's own window, never a source page).
  await evaluate(`(() => { [...document.querySelectorAll('button')].find((button) => button.textContent.trim() === 'Play').click(); return true; })()`);
  // The player, not the picker's preview: its seek slider (the dialogue band) and a video playing a blob: address.
  await waitFor('the player', `Boolean(document.querySelector('[role="slider"][aria-label="Position"]') && document.querySelector('video') && (document.querySelector('video').currentSrc || '').startsWith('blob:'))`);
  await sleep(500);
  const startedPaused = await evaluate(`document.querySelector('video').paused`);
  if (startedPaused) {
    // No real user activation in a scripted run, so the player waits for its own play control.
    await waitFor('the player play control', `Boolean(document.querySelector('button[aria-label="Play"]'))`);
    await evaluate(`(() => { document.querySelector('button[aria-label="Play"]').click(); return true; })()`);
  }

  const SAMPLE = `(() => {
    const video = document.querySelector('video');
    if (!video) return null;
    const box = video.getBoundingClientRect();
    const quality = video.getVideoPlaybackQuality ? video.getVideoPlaybackQuality() : {};
    const shown = [...document.querySelectorAll('p[lang]')]
      .filter((p) => { const r = p.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.top >= box.top && r.bottom <= box.bottom + 2 && r.left >= box.left - 2 && r.right <= box.right + 2 && getComputedStyle(p).visibility !== 'hidden'; })
      .map((p) => [p.lang, p.textContent.trim()]);
    const band = document.querySelector('[role="slider"][aria-label="Position"]');
    // The band paints its dialogue runs as a gradient on an element inside the seek slider.
  const painted = band ? [...band.querySelectorAll('*')].map((element) => getComputedStyle(element).backgroundImage).filter((image) => image.includes('gradient')) : [];
    return { t: video.currentTime, paused: video.paused, ready: video.readyState, error: video.error ? video.error.code : null, size: [video.videoWidth, video.videoHeight], duration: video.duration,
      frames: quality.totalVideoFrames ?? null, dropped: quality.droppedVideoFrames ?? null, corrupted: quality.corruptedVideoFrames ?? null, shown,
      band: band ? { now: band.getAttribute('aria-valuenow'), max: band.getAttribute('aria-valuemax'), painted: painted.length, colourStops: painted.reduce((count, image) => count + (image.match(/rgba?\\(/g) || []).length, 0) } : null };
  })()`;
  const samples = [];
  const seen = new Map();
  let playerShot;
  const playUntil = performance.now() + 22_000;
  while (performance.now() < playUntil) {
    const sample = await evaluate(SAMPLE);
    if (sample) {
      samples.push(sample);
      for (const [language, text] of sample.shown) seen.set(language + ' ' + text, (seen.get(language + ' ' + text) ?? 0) + 1);
      if (!playerShot && sample.t > 8.6 && sample.t < 9.8 && sample.shown.length >= 2) playerShot = await screenshot('play-local.png');
    }
    await sleep(200);
  }
  if (!playerShot) playerShot = await screenshot('play-local.png');
  facts.screenshots.player = playerShot;
  const last = samples.at(-1) ?? {};
  const first = samples[0] ?? {};
  facts.playback = { first: { ...first, shown: undefined }, last: { ...last, shown: undefined }, samples: samples.length, seen: Object.fromEntries(seen) };
  check('the synthetic video plays (time advances, no error, 1280 x 720 decoded)', last.t - first.t > 8 && !last.paused && last.error === null && last.size?.[0] === 1280 && last.size?.[1] === 720 && last.ready >= 3, { from: first.t, to: last.t, frames: last.frames, dropped: last.dropped, corrupted: last.corrupted });
  const expected = CUES.filter((cue) => cue[1] < last.t);
  const missing = expected.flatMap((cue) => [['zh', cue[2]], ['ja', cue[3]]]).filter(([language, text]) => !seen.has(language + ' ' + text));
  check('both subtitle lines appear on the picture at their times', expected.length === CUES.length && missing.length === 0, { cuesPassed: expected.length, missing });
  // Out of a cue (3.5-4.5 s, 7.0-8.0 s ...) the picture carries no line from the files.
  const strays = samples.filter((sample) => !CUES.some((cue) => sample.t >= cue[0] - 0.25 && sample.t <= cue[1] + 0.25) && sample.shown.some(([, text]) => CUES.some((cue) => cue[2] === text || cue[3] === text)));
  check('no line is shown outside its time', strays.length === 0, strays.slice(0, 2).map((sample) => ({ t: sample.t, shown: sample.shown })));
  check('the dialogue band is drawn from the subtitle files', last.band && Number(last.band.max) >= 23 && last.band.painted >= 1 && last.band.colourStops >= 2, last.band);
  check('no page error or console error during the run', problems.length === 0, problems.slice(0, 6));

  // Memory while playing, for comparison.
  const playingTree = tree(mainPid);
  facts.socketsPlaying = internetSockets(playingTree.map((row) => row.pid));
  const outside = [...facts.socketsIdle, ...facts.socketsPlaying].filter((socket) => !loopbackOnly(socket.name));
  check('no socket of any app process leaves 127.0.0.1 (TCP and UDP, idle and after playback)', outside.length === 0, outside.length ? outside.slice(0, 5) : [...new Set([...facts.socketsIdle, ...facts.socketsPlaying].map((socket) => socket.protocol + ' ' + socket.name.replace(/:\d+/g, ':*')))]);
  facts.playingMemory = { rssMiBTotal: Math.round(playingTree.reduce((sum, row) => sum + row.rssKB, 0) / 102.4) / 10, footprint: footprint(playingTree.map((row) => row.pid)) };

} catch (error) {
  // Keep what the window showed when a step failed.
  let shown = '';
  try {
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' }, cdp.sessionId);
    writeFileSync(join(out, 'failure.png'), Buffer.from(data, 'base64'));
    shown = (await cdp.send('Runtime.evaluate', { expression: 'location.hash + " | " + document.body.innerText.replace(/\\s+/g, " ").slice(0, 600)', returnByValue: true }, cdp.sessionId)).result.value;
  } catch {}
  check('the window checks ran to the end', false, { error: String(error?.message ?? error), shown });
}

// ---------------------------------------------------------------- 5. quit

cdp?.close();
const quitAt = performance.now();
// Windows has no signals: without /F, taskkill asks the window to close.
if (windows) spawnSync('taskkill', ['/pid', String(mainPid)], { windowsHide: true });
else process.kill(mainPid, 'SIGTERM');
const quitTimer = sleep(25_000).then(() => 'timeout');
const outcome = await Promise.race([exit, quitTimer]);
await sleep(1_500);
const leftovers = ofThisApp(userData);
check('the app quits on its own quit path within 25 s', outcome !== 'timeout' && exited && exited.code === 0, exited ? { code: exited.code, signal: exited.signal, quitMs: Math.round(exited.at - quitAt) } : 'still running');
check('no process of the app is left (main, helpers, plugin runners)', leftovers.length === 0, leftovers.map((row) => row.pid + ' ' + row.command.slice(0, 120)));
const portsOpen = { app: await portOpen(appPort), devtools: await portOpen(devtoolsPort) };
check('the app port and the DevTools port are closed', !portsOpen.app && !portsOpen.devtools, portsOpen);
if (leftovers.length) killAll();
writeFileSync(join(out, 'app.log'), log);
check('the app log has no startup failure', !/JFOX_STARTUP_FAILED|unhandled rejection/i.test(log), log.split('\n').filter((line) => /error|fail/i.test(line)).slice(0, 5));

// ---------------------------------------------------------------- 6. size, clean-up

facts.size = { appMB: buildInfo.sizes?.appMB, dmgMB: buildInfo.sizes?.dmgMB, appAsarMB: buildInfo.sizes?.appAsarMB, runnerMB: buildInfo.sizes?.runnerMB, uiMB: buildInfo.sizes?.uiMB };
const created = Object.entries(library)
  .filter(([name, path]) => !before[name] && existsSync(path))
  .map(([name, path]) => ({ name, path }));
facts.leftInLibrary = created.map((item) => item.path.replace(homedir(), '~'));
for (const item of created) {
  if (item.name === 'Preferences') spawnSync('defaults', ['delete', BUNDLE_ID], { stdio: 'ignore' });
  rmSync(item.path, { recursive: true, force: true });
}
// Windows keeps a file of a program that has just ended for a moment longer.
if (!keep) rmSync(userData, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
check('the throw-away data directory is removed', keep || !existsSync(userData), keep ? 'kept: ' + userData : userData);

const failed = results.filter((item) => !item.ok);
writeFileSync(join(out, 'result.json'), JSON.stringify({ checkedAt: new Date().toISOString(), app: appPath, passed: results.length - failed.length, failed: failed.length, results, facts }, null, 2) + '\n');
say((failed.length ? failed.length + ' of ' + results.length + ' checks FAILED' : 'all ' + results.length + ' checks passed') + '; ' + rel(join(out, 'result.json')));
process.exit(failed.length ? 1 : 0);

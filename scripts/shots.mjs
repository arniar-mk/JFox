#!/usr/bin/env node
// @ts-check
/*
 * pnpm shots [name...] [options]
 *
 * Builds the UI and renders routes in headless Chrome at 1440x900 (desktop)
 * and 390x844 (phone) into apps/ui/.shots/<name>-desktop.png and
 * <name>-phone.png.
 *
 *   pnpm shots                    every registered route
 *   pnpm shots home find          only these
 *   pnpm shots t231=#/title/JFX-231   an ad-hoc hash under a name of your choice
 *                                 (a leading ?query goes before the hash)
 *
 * A screen registers its own states without touching this file: put a
 * shots.json next to it (apps/ui/src/screens/<name>/shots.json), mapping a
 * name to a hash or to a state:
 *
 *   {
 *     "title-episodic": "?kinds=all&kind=animation#/title/ani-yoru-no-eki",
 *     "find-focus": { "hash": "#/find", "focus": "input[type=search]" }
 *   }
 *
 * A state may scroll (`scrollTo`: a selector, or `scrollY`: px), then `click`,
 * `hover` or `focus` a selector, `type` text into what has focus and `press`
 * keys (e.g. ["Tab", "Tab"]; Enter and Space activate a button as a real key
 * does), in that order; then `scrollAfter` brings a selector into view (for
 * content an action added) and `wait` waits that many ms in real time,
 * before the picture is taken. `only: "desktop"` (or "phone") shoots one
 * viewport. `clock: "pause"` stops the page's clock once it has loaded:
 * timers no longer fire and Date.now() stands still, so a toast stays up
 * and times do not drift (otherwise time runs ahead as fast as it can after
 * the 4000 ms budget). Every state starts with empty storage.
 *
 * `sideways: true` also shoots a phone held sideways (844x390,
 * <name>-sideways.png): for the player, whose layout differs there.
 *
 * Options:
 *   --full        also capture the whole scroll height (<name>-<viewport>-full.png)
 *   --clip=x,y,w,h  also capture one region, in CSS px (<name>-<viewport>-clip.png);
 *                 combine with --scale=2 to inspect details
 *   --scale=2     device pixel ratio (default 1). Judge the translucent material at 1:
 *                 without a GPU, Chrome can skip backdrop blur at higher ratios
 *   --only=phone  one viewport only (desktop | phone | sideways); `sideways` asked
 *                 for by name shoots every state it is given
 *   --phone=360x740  the phone's size (default 390x844); `sideways` is the same phone turned
 *   --dist=<dir>  screenshot an existing build instead of building
 *   --list        print the registered routes and exit
 *
 * Uncaught exceptions, console errors and content wider than the viewport
 * are printed under a page's screenshot and make the run exit with 1.
 *
 * Safe to run several at once: every run builds into, and gives Chrome a
 * profile in, its own directory named after the process id.
 *
 * Chrome runs with --headless=new --disable-gpu --hide-scrollbars
 * --no-first-run and is driven over the DevTools protocol instead of with
 * --screenshot: a headless window cannot be narrower than 500px and its inner
 * size differs from --window-size, so only the protocol gives an exact
 * 390x844 viewport. The 4000 ms virtual-time budget is applied through the
 * protocol as well (the --virtual-time-budget flag stalls protocol-driven
 * pages, so it is not passed on the command line).
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
/*
 * Where a run keeps its build and its browser profile: the first of these
 * that can be written to. JFOX_SHOTS_TMP names one; the second is the scratch
 * directory of the sessions this repository is developed in.
 */
const SCRATCH_CANDIDATES = [
  process.env.JFOX_SHOTS_TMP,
  '/private/tmp/claude-501/s/162035717781/scratchpad',
  tmpdir(),
  resolve(dirname(fileURLToPath(import.meta.url)), '..', 'node_modules', '.cache'),
];
const VIRTUAL_TIME_BUDGET_MS = 4000;

/**
 * @typedef {{ hash: string, scrollTo?: string, scrollY?: number, click?: string, hover?: string, focus?: string, type?: string, press?: string[], scrollAfter?: string, wait?: number, only?: 'desktop' | 'phone' | 'sideways', sideways?: boolean, clock?: 'pause' }} State
 */

/**
 * The routes of the app and the states of the shell. A screen's own states
 * live in its shots.json (see above), not here.
 * @type {Record<string, string | State>}
 */
const ROUTES = {
  home: '#/',
  find: '#/find?q=2024 年以后、剧情向、有中文字幕',
  title: '#/title/JFX-204',
  play: { hash: '#/play/JFX-204?t=2568.4', sideways: true },
  /** The player for a video file of the user's own, before anything is chosen. */
  'play-local': '#/play/local',
  library: '#/library',
  subtitles: '#/subtitles',
  sources: '#/sources',
  phone: '#/phone',
  settings: '#/settings',
  kit: '#/_kit',
  /** Phase 2 preview: two content kinds, so the kind switch shows. */
  kinds: '?kinds=all#/',
  /** The search field with keyboard focus: one ring, on the capsule. */
  focus: { hash: '#/', focus: 'header input[type=search]' },
  /** Form fields in the gallery, reached with the keyboard. */
  'kit-focus': { hash: '#/_kit', scrollTo: '#kit-fields', focus: '#kit-fields input', press: ['Tab', 'Tab'] },
  /** The lock screen, instead of the app. */
  lock: '?lock=1#/',
  /** The other languages (every other state shows English, as a new user sees it). */
  zh: '?lang=zh-CN#/',
  es: '?lang=es#/',
  /** Inside the desktop shell on macOS: room for the window buttons at the top left of the sidebar. */
  shell: '?shell=darwin#/',
  /** ... and on Windows: the same at the top right, beside the top bar. */
  'shell-windows': '?shell=win32#/',
};

/* `screen`: the display the window is on. A desktop window is smaller than its screen; a phone's fills it. */
const VIEWPORTS = {
  desktop: { width: 1440, height: 900, mobile: false, screen: { width: 1728, height: 1117 } },
  phone: { width: 390, height: 844, mobile: true, screen: { width: 390, height: 844 } },
  sideways: { width: 844, height: 390, mobile: true, screen: { width: 844, height: 390 } },
};

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const uiDir = join(root, 'apps', 'ui');
const outDir = join(uiDir, '.shots');

/* States registered by the screens themselves. */
const screensDir = join(uiDir, 'src', 'screens');
for (const screen of readdirSync(screensDir).sort()) {
  const file = join(screensDir, screen, 'shots.json');
  if (screen.startsWith('.') || !existsSync(file)) continue;
  let states;
  try {
    states = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    console.error(`${file} is not valid JSON: ${error instanceof Error ? error.message : error}`);
    process.exit(2);
  }
  for (const [name, state] of Object.entries(states)) {
    if (name in ROUTES) {
      console.error(`${file}: the name "${name}" is already registered.`);
      process.exit(2);
    }
    const ok =
      typeof state === 'string' ||
      (typeof state === 'object' && state !== null && typeof (/** @type {any} */ (state).hash) === 'string');
    if (!ok) {
      console.error(`${file}: "${name}" must be a hash or an object with a "hash".`);
      process.exit(2);
    }
    ROUTES[name] = /** @type {string | State} */ (state);
  }
}

/** @param {string | State} entry @returns {State} */
const toState = (entry) => (typeof entry === 'string' ? { hash: entry } : entry);

/* ------------------------------------------------------------------ arguments */

const args = process.argv.slice(2);
const flags = new Map();
/** @type {Array<[name: string, state: State]>} */
const targets = [];
for (const arg of args) {
  if (arg.startsWith('--')) {
    const [key, value = 'true'] = arg.slice(2).split('=');
    flags.set(key, value);
  } else if (arg.includes('=')) {
    const at = arg.indexOf('=');
    targets.push([arg.slice(0, at), { hash: arg.slice(at + 1) }]);
  } else if (arg in ROUTES) {
    targets.push([arg, toState(/** @type {string | State} */ (ROUTES[arg]))]);
  } else {
    console.error(`Unknown route "${arg}". Registered: ${Object.keys(ROUTES).join(', ')}`);
    process.exit(2);
  }
}
if (flags.has('list')) {
  for (const [name, entry] of Object.entries(ROUTES)) {
    const { hash, ...actions } = toState(entry);
    console.log(`${name.padEnd(18)} ${hash}${Object.keys(actions).length > 0 ? `  ${JSON.stringify(actions)}` : ''}`);
  }
  process.exit(0);
}
if (targets.length === 0)
  targets.push(
    ...Object.entries(ROUTES).map(([name, entry]) => /** @type {[string, State]} */ ([name, toState(entry)])),
  );

const scale = Math.min(3, Math.max(1, Number(flags.get('scale') ?? 1) || 1));
const full = flags.has('full');
const only = flags.get('only');
const clip = flags.has('clip') ? String(flags.get('clip')).split(',').map(Number) : null;
if (clip && (clip.length !== 4 || clip.some((n) => !Number.isFinite(n)))) {
  console.error('--clip needs four numbers: x,y,width,height');
  process.exit(2);
}
const phone = /^(\d{3,4})x(\d{3,4})$/.exec(String(flags.get('phone') ?? ''));
if (flags.has('phone') && !phone) {
  console.error('--phone needs a size: 360x740');
  process.exit(2);
}
if (phone) {
  const size = { width: Number(phone[1]), height: Number(phone[2]) };
  const turned = { width: size.height, height: size.width };
  Object.assign(VIEWPORTS.phone, size, { screen: size });
  Object.assign(VIEWPORTS.sideways, turned, { screen: turned });
}
const viewports = Object.entries(VIEWPORTS).filter(([name]) => !only || only === name);
if (viewports.length === 0) {
  console.error(`Unknown viewport "${only}". Use desktop, phone or sideways.`);
  process.exit(2);
}

/* ---------------------------------------------------------------------- build */

/** @returns {string} */
function makeWorkDir() {
  for (const base of SCRATCH_CANDIDATES) {
    if (!base) continue;
    const dir = join(base, `jfox-shots-${process.pid}`);
    try {
      // An explicit choice may be created; the others must already be there.
      if (base !== process.env.JFOX_SHOTS_TMP && !existsSync(base)) continue;
      mkdirSync(join(dir, 'profile'), { recursive: true });
      return dir;
    } catch {
      // Not writable from here: try the next one.
    }
  }
  console.error('No writable temporary directory. Set JFOX_SHOTS_TMP to one.');
  process.exit(1);
}

const workDir = makeWorkDir();
const profileDir = join(workDir, 'profile');
mkdirSync(outDir, { recursive: true });

let distDir = flags.get('dist') ? resolve(String(flags.get('dist'))) : join(workDir, 'dist');
if (!flags.get('dist')) {
  const vite = join(root, 'node_modules', 'vite', 'bin', 'vite.js');
  const built = spawnSync(
    process.execPath,
    [vite, 'build', '--outDir', distDir, '--emptyOutDir', '--logLevel', 'warn'],
    {
      cwd: uiDir,
      stdio: 'inherit',
    },
  );
  if (built.status !== 0) {
    rmSync(workDir, { recursive: true, force: true });
    console.error('The UI did not build; no screenshots were taken.');
    process.exit(built.status ?? 1);
  }
}
const indexFile = join(distDir, 'index.html');
if (!existsSync(indexFile)) {
  console.error(`No index.html in ${distDir}.`);
  process.exit(1);
}
const baseUrl = pathToFileURL(indexFile).href;

/* --------------------------------------------------------------------- chrome */

if (!existsSync(CHROME)) {
  console.error(`Chrome was not found at ${CHROME}.`);
  process.exit(1);
}
const chrome = spawn(
  CHROME,
  [
    '--headless=new',
    '--disable-gpu',
    '--hide-scrollbars',
    '--no-first-run',
    `--user-data-dir=${profileDir}`,
    '--remote-debugging-port=0',
    '--no-default-browser-check',
    '--disable-extensions',
    '--disable-background-networking',
    'about:blank',
  ],
  { stdio: 'ignore' },
);

let finished = false;
function cleanup() {
  if (finished) return;
  finished = true;
  try {
    chrome.kill('SIGKILL');
  } catch {
    // already gone
  }
  rmSync(workDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
process.on('exit', cleanup);
for (const signal of /** @type {const} */ (['SIGINT', 'SIGTERM'])) {
  process.on(signal, () => {
    cleanup();
    process.exit(130);
  });
}

async function devtoolsEndpoint() {
  const portFile = join(profileDir, 'DevToolsActivePort');
  for (let i = 0; i < 300; i++) {
    if (existsSync(portFile)) {
      const [port, path] = readFileSync(portFile, 'utf8').trim().split('\n');
      if (port && path) return `ws://127.0.0.1:${port}${path}`;
    }
    if (chrome.exitCode !== null) throw new Error('Chrome exited before it was ready.');
    await sleep(50);
  }
  throw new Error('Chrome did not open its DevTools port in time.');
}

/** A minimal DevTools protocol client over the built-in WebSocket. */
class Protocol {
  /** @param {WebSocket} socket */
  constructor(socket) {
    this.socket = socket;
    this.nextId = 0;
    /** @type {Map<number, { resolve: (value: any) => void, reject: (error: Error) => void }>} */
    this.pending = new Map();
    /** @type {Set<(message: any) => void>} */
    this.listeners = new Set();
    socket.addEventListener('message', (event) => {
      const message = JSON.parse(String(event.data));
      if (message.id !== undefined) {
        const waiter = this.pending.get(message.id);
        this.pending.delete(message.id);
        if (message.error) waiter?.reject(new Error(`${message.error.message}`));
        else waiter?.resolve(message.result);
      } else {
        this.listeners.forEach((listener) => listener(message));
      }
    });
  }

  /** @param {string} url */
  static async connect(url) {
    const socket = new WebSocket(url);
    await new Promise((ok, fail) => {
      socket.addEventListener('open', ok, { once: true });
      socket.addEventListener('error', () => fail(new Error('Could not connect to Chrome.')), { once: true });
    });
    return new Protocol(socket);
  }

  /**
   * @param {string} method
   * @param {Record<string, unknown>} [params]
   * @param {string} [sessionId]
   * @returns {Promise<any>}
   */
  send(method, params = {}, sessionId) {
    const id = ++this.nextId;
    this.socket.send(JSON.stringify({ id, method, params, sessionId }));
    return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }));
  }

  /**
   * @param {string} method
   * @param {string} sessionId
   * @param {number} timeoutMs
   */
  once(method, sessionId, timeoutMs) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.listeners.delete(listener);
        reject(new Error(`Timed out waiting for ${method}.`));
      }, timeoutMs);
      /** @param {any} message */
      const listener = (message) => {
        if (message.method === method && message.sessionId === sessionId) {
          clearTimeout(timer);
          this.listeners.delete(listener);
          resolve(message.params);
        }
      };
      this.listeners.add(listener);
    });
  }
}

const KEY_CODES = {
  Tab: 9,
  Enter: 13,
  Escape: 27,
  ' ': 32,
  ArrowLeft: 37,
  ArrowUp: 38,
  ArrowRight: 39,
  ArrowDown: 40,
  Home: 36,
  End: 35,
};

/**
 * Brings the page into the state to photograph: scroll, click, hover, focus, keys.
 * @param {(method: string, params?: Record<string, unknown>) => Promise<any>} page
 * @param {State} state
 */
async function act(page, state) {
  /** @param {string} expression */
  const run = async (expression) => {
    const { result, exceptionDetails } = await page('Runtime.evaluate', { expression, returnByValue: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  };
  /** @param {string} selector @param {string} what */
  const must = async (selector, what) => {
    const found = await run(`document.querySelector(${JSON.stringify(selector)}) !== null`);
    if (!found) throw new Error(`${what}: nothing matches ${selector}`);
  };
  if (state.scrollTo) {
    await must(state.scrollTo, 'scrollTo');
    await run(`document.querySelector(${JSON.stringify(state.scrollTo)}).scrollIntoView({ block: 'start' })`);
  }
  if (typeof state.scrollY === 'number') await run(`window.scrollTo(0, ${state.scrollY})`);
  if (state.click) {
    await must(state.click, 'click');
    await run(`document.querySelector(${JSON.stringify(state.click)}).click()`);
  }
  if (state.hover) {
    await must(state.hover, 'hover');
    const box = await run(
      `(() => { const r = document.querySelector(${JSON.stringify(state.hover)}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`,
    );
    await page('Input.dispatchMouseEvent', { type: 'mouseMoved', x: box.x, y: box.y });
  }
  if (state.focus) {
    await must(state.focus, 'focus');
    await run(`document.querySelector(${JSON.stringify(state.focus)}).focus()`);
  }
  if (typeof state.type === 'string') await page('Input.insertText', { text: state.type });
  for (const key of state.press ?? []) {
    const code = /** @type {Record<string, number>} */ (KEY_CODES)[key] ?? 0;
    const event = { key, code: key === ' ' ? 'Space' : key, windowsVirtualKeyCode: code, nativeVirtualKeyCode: code };
    // With its text, Enter and Space go through keypress and activate a button, as typed keys do.
    const text = key === 'Enter' ? '\r' : key === ' ' ? ' ' : undefined;
    await page('Input.dispatchKeyEvent', {
      type: text ? 'keyDown' : 'rawKeyDown',
      ...event,
      ...(text ? { text } : {}),
    });
    await page('Input.dispatchKeyEvent', { type: 'keyUp', ...event });
    // A key often opens something (a menu) that the next key acts on: let it settle first.
    await sleep(40);
  }
  if (state.scrollAfter) {
    await must(state.scrollAfter, 'scrollAfter');
    await run(`document.querySelector(${JSON.stringify(state.scrollAfter)}).scrollIntoView({ block: 'center' })`);
  }
  const acted =
    state.scrollTo ||
    typeof state.scrollY === 'number' ||
    state.click ||
    state.hover ||
    state.focus ||
    typeof state.type === 'string' ||
    state.scrollAfter ||
    (state.press ?? []).length > 0;
  // Effects, observers and (reduced) transitions settle in real time.
  if (acted) await sleep(350);
  if (typeof state.wait === 'number' && state.wait > 0) await sleep(Math.min(state.wait, 10_000));
}

/**
 * @param {Protocol} cdp
 * @param {State} state
 * @param {{ width: number, height: number, mobile: boolean, screen: { width: number, height: number } }} viewport
 * @param {string} file
 */
async function capture(cdp, state, viewport, file) {
  const { hash } = state;
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  /** @type {(method: string, params?: Record<string, unknown>) => Promise<any>} */
  const page = (method, params) => cdp.send(method, params, sessionId);
  /** @type {string[]} */
  const problems = [];
  /** @param {any} message */
  const watch = (message) => {
    if (message.sessionId !== sessionId) return;
    if (message.method === 'Runtime.exceptionThrown') {
      const details = message.params.exceptionDetails;
      problems.push(details.exception?.description ?? details.text);
    } else if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') {
      problems.push(message.params.args.map((/** @type {any} */ a) => a.value ?? a.description ?? '').join(' '));
    }
  };
  cdp.listeners.add(watch);
  try {
    await page('Page.enable');
    await page('Runtime.enable');
    await page('Emulation.setDeviceMetricsOverride', {
      width: viewport.width,
      height: viewport.height,
      deviceScaleFactor: scale,
      mobile: viewport.mobile,
      screenWidth: viewport.screen.width,
      screenHeight: viewport.screen.height,
    });
    if (viewport.mobile) await page('Emulation.setTouchEmulationEnabled', { enabled: true });
    await page('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
    });

    // Every state starts from empty storage: what one state changed (a passcode, an import, a removal)
    // never shows up in the next one, whatever the order.
    await page('Page.addScriptToEvaluateOnNewDocument', {
      source: 'try { localStorage.clear(); sessionStorage.clear(); } catch {}',
    });
    const loaded = cdp.once('Page.loadEventFired', sessionId, 20_000);
    await page('Page.navigate', { url: `${baseUrl}${encodeURI(hash)}` });
    await loaded;

    // Let timers, effects and observers run for the budget, as
    // --virtual-time-budget=4000 does for a --screenshot run.
    const expired = cdp.once('Emulation.virtualTimeBudgetExpired', sessionId, 20_000);
    await page('Emulation.setVirtualTimePolicy', {
      policy: 'pauseIfNetworkFetchesPending',
      budget: VIRTUAL_TIME_BUDGET_MS,
    });
    await expired;
    await page('Emulation.setVirtualTimePolicy', { policy: state.clock === 'pause' ? 'pause' : 'advance' });
    await sleep(120);
    await act(page, state);

    // The page must fit its viewport: content wider than the window is a layout bug, even where it is clipped.
    const fit = await page('Runtime.evaluate', {
      expression: 'Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - window.innerWidth',
      returnByValue: true,
    });
    if (fit.result.value > 1) problems.push(`content is ${fit.result.value}px wider than the viewport`);

    const shot = await page('Page.captureScreenshot', { format: 'png' });
    writeFileSync(file, Buffer.from(shot.data, 'base64'));

    if (clip) {
      const [x, y, width, height] = clip;
      const region = await page('Page.captureScreenshot', {
        format: 'png',
        captureBeyondViewport: true,
        clip: { x, y, width, height, scale: 1 },
      });
      writeFileSync(file.replace(/\.png$/, '-clip.png'), Buffer.from(region.data, 'base64'));
    }

    if (full) {
      const { cssContentSize } = await page('Page.getLayoutMetrics');
      const height = Math.min(12_000, Math.ceil(cssContentSize.height));
      const whole = await page('Page.captureScreenshot', {
        format: 'png',
        captureBeyondViewport: true,
        clip: { x: 0, y: 0, width: viewport.width, height, scale: 1 },
      });
      writeFileSync(file.replace(/\.png$/, '-full.png'), Buffer.from(whole.data, 'base64'));
    }
  } finally {
    cdp.listeners.delete(watch);
    await cdp.send('Target.closeTarget', { targetId }).catch(() => undefined);
  }
  return problems;
}

let failed = false;
try {
  const cdp = await Protocol.connect(await devtoolsEndpoint());
  for (const [name, state] of targets) {
    for (const [viewportName, viewport] of viewports) {
      if (
        state.only ? state.only !== viewportName : viewportName === 'sideways' && !state.sideways && only !== 'sideways'
      )
        continue;
      const file = join(outDir, `${name}-${viewportName}.png`);
      const problems = await capture(cdp, state, viewport, file);
      console.log(file);
      for (const problem of problems) {
        failed = true;
        console.error(`  error on ${name} (${viewportName}): ${problem.split('\n')[0]}`);
      }
    }
  }
  await cdp.send('Browser.close').catch(() => undefined);
  // A page that throws or logs an error fails the run, after every shot is taken.
  if (failed) process.exitCode = 1;
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  cleanup();
}

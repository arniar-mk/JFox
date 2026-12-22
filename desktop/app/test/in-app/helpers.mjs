// Shared by the in-app suites (app/test/in-app/*.test.mjs). They run INSIDE the main
// process of the running app (app/src/harness.ts) and reach it from both sides: over real
// loopback HTTP, through the gate, the allow-list and the CSP hook, and through the
// objects behind it (the shell, its windows, the core).
import http from 'node:http';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const harness = globalThis.__jfoxAppHarness;
if (!harness) throw new Error('these suites run inside the app: pnpm test:app');
export const { shell, electron, parameters } = harness;

export const appRoot = fileURLToPath(new URL('../../', import.meta.url)).replace(/[\\/]$/, '');
export const desktopRoot = dirname(appRoot);
/** Where the suites put what a person should look at afterwards (desktop/.tmp is ignored by git). */
export const outputDir = typeof parameters.outputDir === 'string' ? parameters.outputDir : join(desktopRoot, '.tmp', 'm5');

export const backend = () => {
  if (!shell.backend) throw new Error('the backend is not running');
  return shell.backend;
};
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
export const gateCookie = () => harness.gate.cookie + '=' + harness.gate.value;

/**
 * One HTTP request to the app's loopback port with exactly the given headers (Node's own
 * client: fetch would not let a test choose the Host header). Nothing is added: no gate
 * cookie, no Origin, unless the caller passes them.
 */
export function raw({ method = 'GET', path = '/', headers = {}, body } = {}) {
  const { port } = backend();
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body);
    const request = http.request(
      { host: '127.0.0.1', port, method, path, agent: false, setHost: false, headers: { host: '127.0.0.1:' + port, ...headers, ...(payload !== undefined ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) } : {}) } },
      (response) => {
        const chunks = [];
        response.on('data', (chunk) => chunks.push(chunk));
        response.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json;
          try {
            json = text ? JSON.parse(text) : undefined;
          } catch {
            json = undefined;
          }
          resolve({ status: response.statusCode, headers: response.headers, text, json, cookies: response.headers['set-cookie'] ?? [] });
        });
        response.on('error', reject);
      },
    );
    request.on('error', reject);
    if (payload !== undefined) request.write(payload);
    request.end();
  });
}

/** True when a response sets upstream's session cookie. */
export const setsSession = (response) => response.cookies.some((line) => line.startsWith('hp_session='));

/**
 * A caller of JFox's own routes over real HTTP, as the UI's window calls them: the gate
 * cookie, the session cookie upstream gives it, the app's Origin on writes. A session of
 * the test's own (the window has another).
 */
/** `headers`: sent with every request, as the interface sends its language (`x-jfox-locale`). */
export function jfoxSession(headers = {}) {
  let session = '';
  const call = async (method, path, body) => {
    const cookie = gateCookie() + (session ? '; hp_session=' + session : '');
    const write = !['GET', 'HEAD'].includes(method);
    const response = await raw({ method, path, headers: { ...headers, cookie, ...(write ? { origin: backend().origin } : {}) }, body });
    const set = response.cookies.find((line) => line.startsWith('hp_session='));
    if (set) session = set.split(';')[0].slice('hp_session='.length);
    return response;
  };
  return {
    call,
    get: (path) => call('GET', path),
    post: (path, body = {}) => call('POST', path, body),
    delete: (path) => call('DELETE', path),
  };
}

/** Removes every installed source through JFox's own routes (R12, R16). */
export async function removeEverySource(api) {
  const listed = await api.get('/api/v1/jfox/sources');
  if (listed.status !== 200) throw new Error('R12 answered ' + listed.status + ' ' + listed.text);
  for (const source of listed.json.sources) {
    const removed = await api.delete('/api/v1/jfox/sources/' + encodeURIComponent(source.id));
    if (removed.status !== 204) throw new Error('R16 of ' + source.id + ' answered ' + removed.status + ' ' + removed.text);
  }
}

/** Inspects the mock repository and installs `ids` through JFox's own routes (R17, R18). */
export async function installThroughJfox(api, ids) {
  const mock = shell.mock;
  if (!mock) throw new Error('these suites need the app started with --jfox-mock');
  const inspected = await api.post('/api/v1/jfox/repositories/inspect', { address: mock.repositoryUrl });
  if (inspected.status !== 200) throw new Error('R17 answered ' + inspected.status + ' ' + inspected.text);
  const installed = await api.post('/api/v1/jfox/repositories/install', { address: mock.repositoryUrl, ids });
  if (installed.status !== 200) throw new Error('R18 answered ' + installed.status + ' ' + installed.text);
  return { inspected: inspected.json, installed: installed.json };
}

/** Runs code in a window of the app and returns its (JSON-able) result. */
export async function inPage(window, code) {
  return window.webContents.executeJavaScript(code, true);
}

/** Waits until `check()` returns a truthy value, or throws after `timeoutMs`. */
export async function until(check, { timeoutMs = 15_000, intervalMs = 100, label = 'condition' } = {}) {
  const started = Date.now();
  let last;
  while (Date.now() - started < timeoutMs) {
    last = await check();
    if (last) return last;
    await sleep(intervalMs);
  }
  throw new Error('timed out waiting for ' + label + ' (last value: ' + JSON.stringify(last) + ')');
}

export function writeOutput(name, content) {
  const file = join(outputDir, name);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, typeof content === 'string' || Buffer.isBuffer(content) ? content : JSON.stringify(content, null, 2) + '\n');
  return file;
}

/** The debug window, loaded and ready (it is opened at start in mock mode). */
export async function debugPage() {
  if (!shell.debugWindow || shell.debugWindow.isDestroyed()) await shell.showDebug();
  const window = shell.debugWindow;
  await until(() => inPage(window, 'Boolean(window.jfoxDebug && window.jfoxDebug.ready)'), { label: 'the debug page script' });
  await inPage(window, 'window.jfoxDebug.ready.then(() => true)');
  return window;
}

/** Calls one action of the debug page (the function its button calls) and returns the result. */
export async function debugAction(window, name, given = {}) {
  const code =
    'Promise.resolve().then(() => window.jfoxDebug.actions[' + JSON.stringify(name) + '](' + JSON.stringify(given) + '))' +
    '.then((value) => JSON.parse(JSON.stringify(value ?? null)), (error) => ({ __error: { message: error.message, status: error.status ?? null, code: error.code ?? null } }))';
  return inPage(window, code);
}

/** Makes sure the mock plugin is installed and enabled, through the debug page's own actions. */
export async function ensureMockSource(window, key = 'jfoxmock') {
  const mock = shell.mock;
  if (!mock) throw new Error('these suites need the app started with --jfox-mock');
  const sources = await debugAction(window, 'refreshSources');
  const found = sources.find((item) => item.source === key);
  if (found?.enabled) return;
  if (!found) {
    await debugAction(window, 'listRepository', { url: mock.repositoryUrl });
    const preview = await debugAction(window, 'preview', { key });
    if (preview?.__error) throw new Error('preview failed: ' + JSON.stringify(preview.__error));
    const installed = await debugAction(window, 'install');
    if (installed?.__error) throw new Error('install failed: ' + JSON.stringify(installed.__error));
  } else {
    await debugAction(window, 'setEnabled', { source: key, enabled: 'true' });
  }
}

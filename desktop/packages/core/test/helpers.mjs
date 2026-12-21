// Shared by the core's tests.
//
// Every test file starts its own mock source (tools/mock-source) on ports the system
// chooses, points the core at it on route P - the mock's CONNECT router is given to the
// core as its HTTP proxy, exactly as a user would enter a proxy - and talks to the core
// over real loopback HTTP. No real site is contacted: the router refuses every host that
// is not one of the mock's, and the tests assert on its log.
//
// The two things a test does that the shipped app never does are done here, in the test
// process, and not by the core: trusting the mock's throw-away CA, and starting the mock.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import tls from 'node:tls';
import { fileURLToPath } from 'node:url';
import { createRoutePClient, startMockSource } from '../../../tools/mock-source/src/index.mjs';

export { createCore, CoreConfigError, CoreVolumeError, PLUGIN_COMPATIBILITY_VERSION, RESERVED_PORT, resolvePaths, prepareVolume, closeOfficialPaths } from '../dist/index.js';
export { UPDATE_PERMISSION_DELTA } from '../../../tools/mock-source/src/index.mjs';

export const desktopRoot = fileURLToPath(new URL('../../../', import.meta.url)).replace(/[\\/]$/, '');
export const SITE = 'https://site.jfox-mock.test';
export const CDN = 'https://cdn.jfox-mock.test';
export const CDN2 = 'https://cdn2.jfox-mock.test';
export const OTHER = 'https://other.jfox-mock.test';
/** The mock's committed test media (colour bars and beeps) and the list of their hashes. */
export const mediaDir = path.join(desktopRoot, 'tools', 'mock-source', 'media');
export const mediaManifest = JSON.parse(fs.readFileSync(path.join(mediaDir, 'manifest.json'), 'utf8'));

/** 'Electron 45.7.0 as Node 24.23.0' or 'Node 25.6.1': which Node this test process is. */
export const runtimeLabel = process.versions.electron ? `Electron ${process.versions.electron} as Node ${process.versions.node}` : `Node ${process.versions.node}`;

/** A fresh, empty place for one core: <tmp>/jfox-core-XXXXXX/{data,keys}. Removed by remove(). */
export function makeDirs(label = 'core') {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), `jfox-${label}-`)));
  return {
    root,
    dataDir: path.join(root, 'data'),
    keyDir: path.join(root, 'keys'),
    remove: () => fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 }),
  };
}

/** Starts the mock and makes this process trust its throw-away CA (and nothing else). */
export async function startMock() {
  const mock = await startMockSource();
  tls.setDefaultCACertificates([mock.caCertPem]);
  return mock;
}

/** Core settings for route P: the mock's router is the instance proxy. */
export const routeP = (mock) => ({ proxyUrl: mock.proxyUrl });

/**
 * A client of the test's own that talks to the mock's hosts directly (through the
 * router, like any other visitor), without the core in between. It sends only the
 * headers a test gives it, which is how "a direct request" to a media host is made.
 */
export const directClient = (mock) => createRoutePClient({ routerPort: mock.routerPort, ca: mock.caCertPem });

/**
 * A small HTTP client for the core's loopback server. It keeps the session cookie the
 * way the UI's window will, and sends an Origin on writes like a browser does.
 */
export function apiClient(origin) {
  const cookies = new Map();
  let counter = 0;
  const send = async (method, route, body, headers) => {
    if (cookies.size) headers.cookie = [...cookies].map(([name, value]) => `${name}=${value}`).join('; ');
    const write = !['GET', 'HEAD'].includes(method);
    if (write && headers.origin === undefined) headers.origin = origin;
    let payload;
    if (body !== undefined) {
      headers['content-type'] = 'application/json';
      payload = JSON.stringify(body);
    }
    const response = await fetch(origin + route, { method, headers, body: payload, redirect: 'manual' });
    for (const line of response.headers.getSetCookie()) {
      const pair = line.split(';')[0];
      const at = pair.indexOf('=');
      cookies.set(pair.slice(0, at), pair.slice(at + 1));
    }
    return response;
  };
  const request = async (method, route, body, extraHeaders = {}) => {
    const response = await send(method, route, body, { accept: 'application/json', ...extraHeaders });
    const text = await response.text();
    let json;
    try {
      json = text ? JSON.parse(text) : undefined;
    } catch {}
    return { status: response.status, headers: response.headers, text, json, error: json?.error };
  };
  return {
    origin,
    cookies,
    request,
    get: (route, headers) => request('GET', route, undefined, headers),
    post: (route, body = {}, headers) => request('POST', route, body, headers),
    patch: (route, body = {}, headers) => request('PATCH', route, body, headers),
    delete: (route, body, headers) => request('DELETE', route, body, headers),
    /**
     * A media request with this client's session: the body as bytes. Only the given
     * headers are sent (plus the cookie), as a video element or hls.js would.
     */
    async bytes(route, { method = 'GET', headers = {} } = {}) {
      const response = await send(method, route, undefined, { ...headers });
      const bytes = Buffer.from(await response.arrayBuffer());
      return {
        status: response.status,
        headers: response.headers,
        bytes,
        get text() {
          return bytes.toString('utf8');
        },
        /** The error object of a refused request, as in request(); undefined for media bytes. */
        get error() {
          try {
            return JSON.parse(bytes.toString('utf8')).error;
          } catch {
            return undefined;
          }
        },
      };
    },
    /** A fresh idempotency key; upstream requires one on every source write. */
    key: (label = 'k') => `test-${label}-${process.pid}-${++counter}`,
  };
}

/** Preview of one repository entry and, unless told otherwise, its confirmed installation. */
export async function previewFromRepository(api, mock, key) {
  return api.post('/api/v1/source-packages/repository-preview', { url: mock.repositoryUrl, key });
}

export async function installFromRepository(api, mock, key) {
  const preview = await previewFromRepository(api, mock, key);
  if (preview.status !== 200) throw new Error(`preview of ${key} failed: ${preview.status} ${preview.text}`);
  const candidate = preview.json;
  const installed = await api.post('/api/v1/source-packages/install', {
    source: candidate.source,
    candidateId: candidate.candidateId,
    expectedSha256: candidate.sha256,
    expectedVersion: candidate.version,
    expectedCurrentVersion: candidate.currentVersion,
    confirmed: true,
    requestKey: api.key('install-' + key),
  });
  if (installed.status !== 200) throw new Error(`install of ${key} failed: ${installed.status} ${installed.text}`);
  return { candidate, installed: installed.json };
}

/** The mock's request log (what really arrived at the mock's hosts). */
export const mockRequests = async (mock, query = '') => (await mock.control('GET', '/log?kind=request' + query)).entries;

/** Processes of this machine whose command line contains `needle` (the data directory of a test). */
export function processesMentioning(needle) {
  if (process.platform === 'win32') return [];
  const listing = spawnSync('ps', ['-axo', 'pid=,command='], { encoding: 'utf8' }).stdout ?? '';
  return listing.split('\n').filter((line) => line.includes(needle) && !line.includes('ps -axo'));
}

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

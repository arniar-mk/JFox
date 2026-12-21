// Shared by the kit's tests. Every test file starts its own mock on its own ports and
// closes it again; nothing is left running.
import { createHash } from 'node:crypto';
import http from 'node:http';
import tls from 'node:tls';
import { createRoutePClient, startMockSource } from '../src/index.mjs';

export const SITE = 'https://site.jfox-mock.test';
export const CDN = 'https://cdn.jfox-mock.test';
export const CDN2 = 'https://cdn2.jfox-mock.test';
export const IMG = 'https://img.jfox-mock.test';
export const REPO = 'https://repo.jfox-mock.test';
export const LOGIN = 'https://login.jfox-mock.test';
export const WIDGET = 'https://widget.jfox-mock.test';
export const OTHER = 'https://other.jfox-mock.test';
/** What the site's own pages send to the media and image hosts. */
export const REFERER = { referer: `${SITE}/` };

export const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Starts a mock and a route P client for it. */
export async function startKit() {
  const mock = await startMockSource();
  const client = createRoutePClient({ routerPort: mock.routerPort, ca: mock.caCertPem });
  /** A second, independent client: its own cookie jar, like another visitor. */
  const newClient = () => createRoutePClient({ routerPort: mock.routerPort, ca: mock.caCertPem });
  return { mock, client, newClient };
}

/** One raw CONNECT to the router. Resolves with the status line code and closes the socket. */
export function rawConnect(routerPort, target) {
  return new Promise((resolve, reject) => {
    const request = http.request({ host: '127.0.0.1', port: routerPort, method: 'CONNECT', path: target, headers: { host: target }, agent: false });
    request.once('connect', (response, socket) => {
      socket.destroy();
      resolve(response.statusCode);
    });
    request.once('response', (response) => {
      response.resume();
      resolve(response.statusCode);
    });
    request.once('error', reject);
    request.end();
  });
}

/** TLS straight to the mock's listener (no router), to look at the certificate it presents. */
export function directTls(port, servername, options = {}) {
  return new Promise((resolve, reject) => {
    const socket = tls.connect({ host: '127.0.0.1', port, servername, ...options }, () => resolve(socket));
    socket.once('error', reject);
  });
}

/** Cookie names set by a response. */
export const setCookieNames = (response) => (response.headers['set-cookie'] ?? []).map((line) => line.slice(0, line.indexOf('=')));
export const countMatches = (text, pattern) => (text.match(pattern) ?? []).length;

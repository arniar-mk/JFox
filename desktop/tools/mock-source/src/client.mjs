// A small HTTPS client that reaches the mock the way upstream's plugin host does on
// route P: "CONNECT name:443" to the router, then TLS through the tunnel with the
// real host name as server name, HTTP/1.1, and certificate checks against the
// throw-away CA only. Used by this kit's tests; other test suites may use it too.
import http from 'node:http';
import tls from 'node:tls';

function connectTunnel(routerPort, authority, timeoutMs) {
  return new Promise((resolve, reject) => {
    const request = http.request({ host: '127.0.0.1', port: routerPort, method: 'CONNECT', path: authority, headers: { host: authority }, agent: false, timeout: timeoutMs });
    request.once('connect', (response, socket, head) => {
      if (response.statusCode !== 200 || head.length) {
        socket.destroy();
        reject(Object.assign(new Error(`router refused CONNECT ${authority}: ${response.statusCode}`), { code: 'ROUTER_REFUSED', statusCode: response.statusCode }));
        return;
      }
      resolve(socket);
    });
    request.once('response', (response) => {
      response.resume();
      reject(Object.assign(new Error(`router answered ${response.statusCode}`), { code: 'ROUTER_REFUSED', statusCode: response.statusCode }));
    });
    request.once('timeout', () => request.destroy(new Error('router timeout')));
    request.once('error', reject);
    request.end();
  });
}

function secure(socket, servername, ca) {
  return new Promise((resolve, reject) => {
    // `ca` replaces the default trust list: only the mock's CA is accepted.
    const stream = tls.connect({ socket, servername, ca, rejectUnauthorized: true, ALPNProtocols: ['http/1.1'], minVersion: 'TLSv1.2' });
    stream.once('secureConnect', () => resolve(stream));
    stream.once('error', reject);
  });
}

/**
 * createRoutePClient({routerPort, ca}) -> {request, get, getJson, jar}
 *
 * request(url, {method, headers, body, followRedirects, maxRedirects, cookies})
 *   -> {status, headers, body: Buffer, text(), json(), url, redirects: [...]}
 * Redirects are not followed unless asked. `cookies: true` uses the client's own tiny
 * cookie jar (name=value per host; enough for the mock's host-only cookies).
 */
export function createRoutePClient({ routerPort, ca, timeoutMs = 15000 }) {
  const jar = new Map();
  const cookieLine = (host) => [...(jar.get(host) ?? new Map())].map(([name, value]) => `${name}=${value}`).join('; ');
  const store = (host, setCookie = []) => {
    const cookies = jar.get(host) ?? new Map();
    for (const line of setCookie) {
      const [pair, ...attributes] = line.split(';');
      const at = pair.indexOf('=');
      const name = pair.slice(0, at).trim();
      const value = pair.slice(at + 1).trim();
      if (attributes.some((a) => /^\s*max-age=0\s*$/i.test(a)) || value === '') cookies.delete(name);
      else cookies.set(name, value);
    }
    jar.set(host, cookies);
  };

  async function once(url, { method = 'GET', headers = {}, body } = {}) {
    const target = new URL(url);
    if (target.protocol !== 'https:' || target.port) throw new Error('route P carries https on the default port only');
    const tunnel = await connectTunnel(routerPort, `${target.hostname}:443`, timeoutMs);
    const stream = await secure(tunnel, target.hostname, ca);
    return new Promise((resolve, reject) => {
      const payload = body === undefined ? undefined : Buffer.isBuffer(body) ? body : Buffer.from(String(body));
      const request = http.request({
        createConnection: () => stream,
        host: target.hostname,
        path: target.pathname + target.search,
        method,
        headers: { host: target.hostname, connection: 'close', ...(payload ? { 'content-length': payload.length } : {}), ...headers },
        timeout: timeoutMs,
      });
      request.once('response', (response) => {
        const chunks = [];
        response.on('data', (chunk) => chunks.push(chunk));
        response.on('end', () => {
          stream.destroy();
          const bytes = Buffer.concat(chunks);
          resolve({ status: response.statusCode, headers: response.headers, body: bytes, url: target.href, text: () => bytes.toString('utf8'), json: () => JSON.parse(bytes.toString('utf8')) });
        });
        response.on('error', reject);
      });
      request.once('timeout', () => request.destroy(new Error('request timeout')));
      request.once('error', (error) => {
        stream.destroy();
        reject(error);
      });
      request.end(payload);
    });
  }

  async function request(url, options = {}) {
    const { followRedirects = false, maxRedirects = 5, cookies = false } = options;
    let current = url;
    let method = options.method ?? 'GET';
    let body = options.body;
    const redirects = [];
    for (;;) {
      const host = new URL(current).hostname;
      const headers = { ...options.headers };
      if (cookies && cookieLine(host)) headers.cookie = cookieLine(host);
      const response = await once(current, { method, headers, body });
      if (cookies) store(host, response.headers['set-cookie']);
      if (!followRedirects || ![301, 302, 303, 307, 308].includes(response.status) || !response.headers.location) {
        return { ...response, redirects };
      }
      if (redirects.length >= maxRedirects) throw Object.assign(new Error('too many redirects'), { code: 'TOO_MANY_REDIRECTS', redirects });
      redirects.push({ status: response.status, from: current, to: new URL(response.headers.location, current).href });
      current = new URL(response.headers.location, current).href;
      if (response.status === 303 || ((response.status === 301 || response.status === 302) && method === 'POST')) {
        method = 'GET';
        body = undefined;
      }
    }
  }

  return {
    jar,
    request,
    get: (url, options) => request(url, { ...options, method: 'GET' }),
    getJson: async (url, options) => (await request(url, { ...options, method: 'GET' })).json(),
  };
}

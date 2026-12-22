// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// The door for phones: a small HTTP server on one address of the home network, in front of
// the loopback application. It is the only part of JFox another machine can reach.
//
// Every request passes these checks, in this order:
//
//   L1 peer      the other end is on a private network, else the connection is closed.
//   L2 Host      exactly <address>:<port>, else 403. A page elsewhere that resolves its own
//                name to this computer (DNS rebinding) sends its own name.
//   L3 Origin    on anything but GET and HEAD exactly this origin, else 403.
//   L4 device    the cookie of a paired device. Without one there is only the pairing page
//                and the two requests it makes; everything else is 401.
//   L5 routes    the interface's files, and of the API what the loopback application's own
//                table opens to its window, minus the routes meant for the computer
//                (sources, the passcode, phone access, network, updates). Else 404.
//
// What passes is sent on to 127.0.0.1 as a new request: the device's cookie, Host, Origin
// and every header not named in FORWARDED stay here. The loopback application gets its gate
// cookie, an upstream session that belongs to this device alone (kept here, never sent to
// the phone), and the device's id under a per-launch secret, with which it refuses the
// computer's routes a second time and answers what differs for a phone (hooks.deviceOf).
//
// Plain HTTP, as every home device that has no certificate: what is watched can be read by
// whoever can listen on that network.
//
// This module does not import 'electron'.
import { Agent, createServer, request as httpRequest, type IncomingHttpHeaders, type IncomingMessage, type OutgoingHttpHeaders, type Server, type ServerResponse } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { RouteTable } from '../routes.js';
import { cookieValues, DEVICE_HEADER, JFOX_CSP, SESSION_COOKIE } from '../shell-hooks.js';
import { lookOf, type DeviceState } from './devices.js';
import { isHomePeer } from './network.js';

/** The cookie a device is known by. */
export const DEVICE_COOKIE = 'jfox_device';
/** Browsers keep a cookie 400 days at most; it is renewed whenever the page is opened. */
const COOKIE_SECONDS = 400 * 24 * 60 * 60;
/** Tells the interface that this device is not paired (any more), apart from any other 401. */
export const UNPAIRED_HEADER = 'x-jfox-unpaired';

/** Request headers that go on to the loopback application; the rest stay here. */
const FORWARDED = ['accept', 'accept-language', 'content-type', 'content-length', 'if-modified-since', 'if-none-match', 'if-range', 'last-event-id', 'range', 'x-jfox-locale'] as const;
/** Answer headers that belong to one connection, and the session cookie: they stay here. */
const WITHHELD = new Set(['connection', 'keep-alive', 'proxy-connection', 'set-cookie', 'te', 'trailer', 'transfer-encoding', 'upgrade']);
/** The interface names its built files by their content, so a phone need not fetch them again. */
const BUILT_FILE = /^\/assets\/[^/]+\.[a-z0-9]+$/i;
/** The pairing page's own files, for anyone. */
const PAIR_FILES: Readonly<Record<string, string>> = {
  'pair.js': 'text/javascript; charset=utf-8',
  'pair.css': 'text/css; charset=utf-8',
  // Both pages name these two: what a phone puts on its Home Screen, fetched without a cookie.
  'app.webmanifest': 'application/manifest+json; charset=utf-8',
  'icon.png': 'image/png',
};
/** The code in an address the phone opened: `/K7M2QX`. */
const CODE_PATH = /^\/([a-z0-9]{6})$/i;
const MAX_PAIR_BODY = 1024;
/** Wrong codes in a minute, from everyone together, before nobody is answered for the rest of it. */
export const WRONG_CODES = 20;

export interface ListenerTarget {
  /** The loopback application's port. */
  readonly port: number;
  /** `jfox_gate=<secret>`. */
  readonly gateCookie: string;
  /** The per-launch secret of DEVICE_HEADER. */
  readonly deviceSecret: string;
  readonly table: RouteTable;
  /** Whether a route is meant for the computer alone. */
  readonly computerOnly: (method: string, pattern: string) => boolean;
  /** app/static: the pairing page is in pair/. */
  readonly shellDir: string;
}

export interface ListenerRules {
  /** The device that holds the token of a cookie. */
  find(token: string | undefined): DeviceState | null;
  seen(id: string, token: string, address: string): void;
  /** A device without a token asks to be let in, with the code it opened or '' for none. */
  ask(code: string, look: ReturnType<typeof lookOf>, address: string): Asked;
  now(): number;
  /** The address a request comes from. */
  peer(request: IncomingMessage): string;
}

/** The token a device is to keep, and whether it is in already; `none`: it has no code and is not known. */
export type Asked = { readonly token: string; readonly state: DeviceState['state']; readonly name: string } | 'none' | 'wrong' | 'full';

interface Channel {
  session: string | undefined;
  opening: Promise<string> | undefined;
  readonly open: Set<ServerResponse>;
}

export class PhoneListener {
  private readonly server: Server;
  private readonly agent = new Agent({ keepAlive: true, keepAliveMsecs: 10_000 });
  /** What is kept for each device while it is connected: its upstream session and its open answers. */
  private readonly channels = new Map<string, Channel>();
  private host = '';
  private wrong: number[] = [];

  constructor(
    private readonly target: ListenerTarget,
    private readonly rules: ListenerRules,
  ) {
    this.server = createServer({ requestTimeout: 60_000, headersTimeout: 15_000, keepAliveTimeout: 30_000, maxHeaderSize: 16 * 1024 }, (request, response) => {
      this.handle(request, response).catch(() => {
        if (response.headersSent) response.destroy();
        else this.refuse(request, response, 502, 'UNAVAILABLE', 'unavailable');
      });
    });
    this.server.maxConnections = 256;
  }

  /** http://<address>:<port>, once listening. */
  get origin(): string {
    return 'http://' + this.host;
  }

  /** Listens on `address`, on the first port of `ports` that is free. Resolves with that port. */
  async listen(address: string, ports: readonly number[]): Promise<number> {
    for (const port of ports) {
      try {
        await new Promise<void>((resolve, reject) => {
          const failed = (error: Error) => reject(error);
          this.server.once('error', failed);
          this.server.listen({ host: address, port, exclusive: true }, () => {
            this.server.off('error', failed);
            resolve();
          });
        });
      } catch (error) {
        if (['EADDRINUSE', 'EACCES'].includes((error as NodeJS.ErrnoException).code ?? '')) continue;
        throw error;
      }
      const bound = this.server.address();
      const used = bound && typeof bound === 'object' ? bound.port : port;
      this.host = address + ':' + used;
      return used;
    }
    throw Object.assign(new Error('no free port on ' + address), { code: 'EADDRINUSE' });
  }

  async close(): Promise<void> {
    const closed = new Promise<void>((resolve) => this.server.close(() => resolve()));
    this.server.closeAllConnections();
    await Promise.all([...this.channels.keys()].map((id) => this.drop(id)));
    this.agent.destroy();
    await closed;
  }

  /** Ends what a device has open, and its upstream session with every media address given to it. */
  async drop(id: string): Promise<void> {
    const channel = this.channels.get(id);
    if (!channel) return;
    this.channels.delete(id);
    for (const response of channel.open) response.destroy();
    const session = channel.session ?? (await channel.opening?.catch(() => undefined));
    if (!session) return;
    await new Promise<void>((resolve) => {
      const outgoing = this.outgoing('POST', '/api/v1/session/logout', id, session, { 'content-type': 'application/json', 'content-length': 2 }, (answer) => {
        answer.resume();
        answer.once('close', resolve);
      });
      outgoing.once('error', () => resolve());
      outgoing.end('{}');
    });
  }

  private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    // L1
    if (!isHomePeer(request.socket.remoteAddress)) {
      request.socket.destroy();
      return;
    }
    const method = request.method ?? 'GET';
    const url = request.url ?? '/';
    const path = url.split('?')[0] ?? '/';
    // L2. An absolute-form or `//host` target names another host in the request line.
    if (request.headers.host !== this.host || !url.startsWith('/') || url.startsWith('//')) return this.refuse(request, response, 403, 'FORBIDDEN', 'host');
    // L3
    const reading = method === 'GET' || method === 'HEAD';
    if (!reading && request.headers.origin !== this.origin) return this.refuse(request, response, 403, 'FORBIDDEN', 'origin');

    // The pairing page's own files and requests: for anyone on the network.
    if (path.startsWith('/__jfox/pair/')) return this.pairing(request, response, method, path);

    // L4
    const token = cookieValues(request.headers.cookie, DEVICE_COOKIE)[0];
    const device = this.rules.find(token);
    const api = path.startsWith('/api/') || path === '/api';
    if (!token || device?.state !== 'paired') {
      const page = reading && !api && !path.startsWith('/__jfox/') && !path.startsWith('/assets/');
      if (page) return this.page(request, response, 'index.html', 'text/html; charset=utf-8');
      response.setHeader(UNPAIRED_HEADER, '1');
      return this.refuse(request, response, 401, 'AUTH', 'auth');
    }
    this.rules.seen(device.id, token, this.rules.peer(request));
    // A paired phone that scans the code again is where it wanted to be.
    if (reading && CODE_PATH.test(path)) {
      response.writeHead(302, { location: '/', 'cache-control': 'no-store' }).end();
      return undefined;
    }
    // L5
    if (api) {
      const found = this.target.table.resolvePath(method === 'HEAD' ? 'GET' : method, path);
      const open = found.kind === 'outside' && found.pattern !== undefined && found.pattern !== '/api/v1/session/logout' && !this.target.computerOnly(method === 'HEAD' ? 'GET' : method, found.pattern);
      if (!open) return this.refuse(request, response, 404, 'NOT_FOUND', 'not_found');
    } else if (!reading || path.startsWith('/__jfox/debug')) {
      return this.refuse(request, response, 404, 'NOT_FOUND', 'not_found');
    }
    // The cookie lasts as long as the phone is used now and then.
    if (path === '/') response.setHeader('set-cookie', this.cookie(token));
    return this.forward(request, response, device.id, method, url, path);
  }

  private async pairing(request: IncomingMessage, response: ServerResponse, method: string, path: string): Promise<void> {
    const name = path.slice('/__jfox/pair/'.length);
    const type = PAIR_FILES[name];
    if (type && (method === 'GET' || method === 'HEAD')) return this.page(request, response, name, type);
    if (name === 'state' && method === 'GET') {
      const device = this.rules.find(cookieValues(request.headers.cookie, DEVICE_COOKIE)[0]);
      return this.json(response, 200, { state: device?.state ?? 'none', name: device?.name ?? null });
    }
    if (name === 'ask' && method === 'POST') return this.ask(request, response);
    return this.refuse(request, response, 404, 'NOT_FOUND', 'not_found');
  }

  private async ask(request: IncomingMessage, response: ServerResponse): Promise<void> {
    // The same phone, still waiting or paired since: one request is enough.
    const known = this.rules.find(cookieValues(request.headers.cookie, DEVICE_COOKIE)[0]);
    if (known) return this.json(response, 200, { state: known.state, name: known.name });
    let given: { code?: unknown; touch?: unknown };
    try {
      given = JSON.parse(await readBody(request, MAX_PAIR_BODY)) as typeof given;
    } catch {
      return this.refuse(request, response, 400, 'BAD_REQUEST', 'validation');
    }
    const code = typeof given?.code === 'string' ? given.code.toUpperCase() : '';
    const now = this.rules.now();
    this.wrong = this.wrong.filter((at) => now - at < 60_000);
    if (code && this.wrong.length >= WRONG_CODES) return this.json(response, 429, { state: 'later', name: null });
    const asked = this.rules.ask(code, lookOf(request.headers['user-agent'], given?.touch === true), this.rules.peer(request));
    if (asked === 'none') return this.json(response, 200, { state: 'none', name: null });
    if (asked === 'wrong') {
      this.wrong.push(now);
      return this.json(response, 403, { state: 'expired', name: null });
    }
    if (asked === 'full') return this.json(response, 429, { state: 'later', name: null });
    response.setHeader('set-cookie', this.cookie(asked.token));
    return this.json(response, 200, { state: asked.state, name: asked.name });
  }

  private cookie(token: string): string {
    return DEVICE_COOKIE + '=' + token + '; Path=/; Max-Age=' + COOKIE_SECONDS + '; HttpOnly; SameSite=Strict';
  }

  private json(response: ServerResponse, status: number, body: unknown): void {
    this.safe(response);
    response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }).end(JSON.stringify(body));
  }

  /** The shape of every error answer of the backend. */
  private refuse(request: IncomingMessage, response: ServerResponse, status: number, code: string, cause: string): void {
    request.resume();
    this.json(response, status, { error: { code, messageKey: 'error.' + code.toLowerCase(), retryable: status === 502, requestId: '-', operation: (request.url ?? '').split('?')[0], causeCategory: cause } });
  }

  private async page(request: IncomingMessage, response: ServerResponse, file: string, type: string): Promise<void> {
    const content = await readFile(join(this.target.shellDir, 'pair', file));
    this.safe(response);
    response.writeHead(200, { 'content-type': type, 'cache-control': 'no-store', 'content-length': content.length }).end(request.method === 'HEAD' ? undefined : content);
  }

  /** The headers of an answer this server gives itself; a forwarded one carries the application's. */
  private safe(response: ServerResponse): void {
    response.setHeader('content-security-policy', JFOX_CSP);
    response.setHeader('x-content-type-options', 'nosniff');
    response.setHeader('referrer-policy', 'no-referrer');
    response.setHeader('x-frame-options', 'DENY');
  }

  private channel(id: string): Channel {
    let channel = this.channels.get(id);
    if (!channel) this.channels.set(id, (channel = { session: undefined, opening: undefined, open: new Set() }));
    return channel;
  }

  private outgoing(method: string, url: string, device: string, session: string | undefined, headers: OutgoingHttpHeaders, answered: (answer: IncomingMessage) => void) {
    const own = 'http://127.0.0.1:' + this.target.port;
    return httpRequest(
      {
        host: '127.0.0.1',
        port: this.target.port,
        method,
        path: url,
        agent: this.agent,
        headers: {
          ...headers,
          host: '127.0.0.1:' + this.target.port,
          cookie: this.target.gateCookie + (session ? '; ' + SESSION_COOKIE + '=' + session : ''),
          [DEVICE_HEADER]: this.target.deviceSecret + ':' + device,
          ...(method === 'GET' || method === 'HEAD' ? {} : { origin: own }),
        },
      },
      answered,
    );
  }

  /**
   * The device's upstream session, opened with a request of its own the first time: several
   * requests of a page that just loaded would otherwise each be given one, and the media
   * addresses of all but the last would belong to nobody.
   */
  private session(id: string, channel: Channel): Promise<string> {
    if (channel.session) return Promise.resolve(channel.session);
    channel.opening ??= new Promise<string>((resolve, reject) => {
      const outgoing = this.outgoing('GET', '/api/v1/session', id, undefined, { accept: 'application/json' }, (answer) => {
        answer.resume();
        const session = sessionIn(answer.headers);
        if (session) resolve(session);
        else reject(new Error('no session'));
      });
      outgoing.once('error', reject);
      outgoing.end();
    })
      .then((session) => (channel.session = session))
      .finally(() => (channel.opening = undefined));
    return channel.opening;
  }

  private async forward(request: IncomingMessage, response: ServerResponse, id: string, method: string, url: string, path: string): Promise<void> {
    const channel = this.channel(id);
    channel.open.add(response);
    response.once('close', () => channel.open.delete(response));
    const session = await this.session(id, channel);
    // Removed while its session was being opened.
    if (response.destroyed || this.channels.get(id) !== channel) return void response.destroy();

    const headers: Record<string, string | string[]> = {};
    for (const name of FORWARDED) {
      const value = request.headers[name];
      if (value !== undefined) headers[name] = value;
    }
    // A body without a length comes in chunks; Node sends it on the same way.
    await new Promise<void>((resolve, reject) => {
      const outgoing = this.outgoing(method, url, id, session, headers, (answer) => {
        const renewed = sessionIn(answer.headers);
        if (renewed) channel.session = renewed;
        for (const [name, value] of Object.entries(answer.headers)) if (value !== undefined && !WITHHELD.has(name)) response.setHeader(name, value);
        if (answer.statusCode === 200 && BUILT_FILE.test(path)) response.setHeader('cache-control', 'private, max-age=31536000, immutable');
        response.writeHead(answer.statusCode ?? 502);
        // The first bytes of an event stream say that it is open.
        response.flushHeaders();
        answer.once('error', () => response.destroy());
        answer.once('aborted', () => response.destroy());
        answer.pipe(response);
      });
      outgoing.once('error', reject);
      // The phone went away, or everything was sent: either way nothing is left to do here.
      response.once('close', () => {
        outgoing.destroy();
        resolve();
      });
      if (method === 'GET' || method === 'HEAD') {
        request.resume();
        outgoing.end();
      } else {
        request.once('aborted', () => outgoing.destroy());
        request.pipe(outgoing);
      }
    });
  }
}

/** The session cookie an answer of the loopback application sets, if it does. */
function sessionIn(headers: IncomingHttpHeaders): string | undefined {
  for (const line of headers['set-cookie'] ?? []) {
    const value = cookieValues(line.split(';')[0], SESSION_COOKIE)[0];
    if (value) return value;
  }
  return undefined;
}

async function readBody(request: IncomingMessage, limit: number): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > limit) throw new Error('too long');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

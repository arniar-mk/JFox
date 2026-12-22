// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// The shell's hooks on the loopback application, added through patch P7.
//
// `configure` runs right after the Fastify instance exists, so these hooks precede every
// hook of upstream's buildApp (session, cancellation, rate limit and headers) and the
// core's own (official plugin index). Fastify runs onRequest hooks in the order they were
// added; app/test/in-app/shell.test.mjs asserts it on the running app (the functions
// below sit first in Fastify's list, and a refused request carries none of upstream's
// headers and no session cookie).
//
//   J1 gate        every path, static files included: the Host header must be exactly
//                  127.0.0.1:<port> and the per-launch gate cookie must match, else 401.
//                  Only the UI's window holds the cookie (the main process writes it into
//                  the partition 'persist:jfox-ui' before the first load).
//   J2 allow-list  a route on neither list of routes.ts answers 404.
//   J3 CSP         an onSend hook replaces upstream's Content-Security-Policy: the same
//                  policy minus `https:` in img-src (the UI loads no remote image; covers
//                  come through the media proxy) plus worker-src 'self' (the hls.js worker
//                  is a same-origin file).
//   J4 lock        while the app is locked for the caller (each phone has a lock of its
//                  own, lock.ts), every outside request under /api/v1/ answers
//                  423 LOCKED, except the media addresses already issued, the session,
//                  the catalogue (R1), the lock routes (R19-R23) and the event stream (R24).
//                  In-process calls and static files pass.
//
// Phones never come here themselves: the listener on the home network (phone/listener.ts)
// sends their requests on, with the device's id under a per-launch secret (DEVICE_HEADER).
// For such a request J2 leaves the computer's own routes closed.
//
// J1, J2 and J4 answer directly. A refused request therefore never reaches upstream's
// session hook, which in local mode would give any caller a session.
//
// An onResponse hook watches the media addresses (GET and HEAD /api/v1/media/:token): an
// answer of 400 or more, other than 416 (a range past the end) and 499 (the reader went
// away), is reported to setMediaFailure's handler with the session of the failing request,
// so the play address can ask for a fresh origin address next time (spec M8 4.3) when the
// failure was the owner's own.
//
// This module does not import 'electron'.
import { createHash, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest, RouteHandlerMethod } from 'fastify';
import { jfoxError } from './jfox/errors.js';
import { JFOX_PREFIX, RouteTable, type RouteClass } from './routes.js';

/** The per-launch cookie that only the UI partition holds. */
export const GATE_COOKIE = 'jfox_gate';
/** The per-launch header of in-process calls. Its value never leaves the main process. */
export const INTERNAL_HEADER = 'x-jfox-internal';
/** Set by the phone listener on what it sends on: `<per-launch secret>:<device id>`. */
export const DEVICE_HEADER = 'x-jfox-device';
/** Upstream's session cookie (session.ts). Its value is the session id. */
export const SESSION_COOKIE = 'hp_session';
/** Fastify's body limit for every JFox route (upstream's own is 16 MiB). */
export const JFOX_BODY_LIMIT = 1024 * 1024;

/**
 * Outside routes that answer while the app is locked: the media already issued, the
 * caller's session, and of JFox's own the catalogue, the lock and the event stream.
 */
const LOCK_EXEMPT = new Set([
  '/api/v1/session',
  '/api/v1/session/logout',
  ...['catalog', 'lock', 'lock/verify', 'lock/passcode', 'lock/unlock', 'lock/lock', 'events'].map((path) => JFOX_PREFIX + path),
]);
const MEDIA_PREFIX = '/api/v1/media/';
/** The media address whose failures mark a stream stale. */
const MEDIA_ROUTE = '/api/v1/media/:token';

/**
 * Upstream's policy at the pinned commit (apps/api/src/index.ts, the header hook). Kept
 * here only so that a test can show that jfoxCsp() of it is JFOX_CSP; the hook itself
 * transforms whatever header upstream set.
 */
export const UPSTREAM_CSP =
  "default-src 'self'; img-src 'self' data: blob: https:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'";

/** Upstream's policy without `https:` in img-src and with worker-src 'self'. */
export function jfoxCsp(upstream: string): string {
  const directives = upstream
    .split(';')
    .map((directive) => directive.trim())
    .filter(Boolean)
    .map((directive) => {
      const [name, ...values] = directive.split(/\s+/);
      if (name === 'img-src') return [name, ...values.filter((value) => value !== 'https:' && value !== 'http:' && value !== '*')].join(' ');
      return directive;
    })
    .filter((directive) => !directive.startsWith('worker-src'));
  directives.push("worker-src 'self'");
  return directives.join('; ');
}

/** What every answer carries, also those the gate gives before upstream set anything. */
export const JFOX_CSP = jfoxCsp(UPSTREAM_CSP);

export interface ReportedRoute {
  method: string;
  url: string;
}

export interface ShellHookOptions {
  /** The loopback port the application listens on. The gate accepts no other Host. */
  port: number;
  /** Per-launch secret, the value of the gate cookie. */
  gateSecret: string;
  /** Per-launch secret, the value of the internal header. */
  internalSecret: string;
  /** Per-launch secret of the phone listener (DEVICE_HEADER). Absent: no request is a phone's. */
  deviceSecret?: string;
  /** The developer debug page is on (development builds): upstream's source routes are outside. */
  debug: boolean;
}

/** One in-process call of an upstream route. */
export interface InnerResponse {
  status: number;
  json: unknown;
  text: string;
}
export type InnerMethod = 'GET' | 'POST' | 'PATCH' | 'DELETE';
export type InnerCall = (method: InnerMethod, url: string, body?: unknown) => Promise<InnerResponse>;

/**
 * Who a JFox route is for. `computer`: it changes what the app is (sources, the passcode)
 * and no phone reaches it; `any`: also for a paired phone (M10).
 */
export type Audience = 'any' | 'computer';
export interface RouteOptions {
  readonly audience: Audience;
  /**
   * A GET route also answers HEAD (Fastify's default). False for a route that hijacks its
   * reply: Node never sends the head of a hijacked HEAD, so the request would hang.
   */
  readonly head?: boolean;
}
export interface InnerOptions {
  /** The most in-process calls this outer request may make; the next one is a JFox defect. */
  readonly budget: number;
}
export type RouteMethod = 'GET' | 'POST' | 'DELETE';

export interface ShellHooks {
  readonly host: string;
  readonly origin: string;
  readonly table: RouteTable;
  /** Every route Fastify has reported since configure() ran. */
  readonly reported: readonly ReportedRoute[];
  /** Patch P7, first stage. */
  configure(app: FastifyInstance): void;
  /**
   * Registers one of JFox's own routes and opens it on the allow-list, with a body limit
   * of 1 MiB. Call from the `extend` stage (patch P7), when every upstream hook and the
   * error handler exist.
   */
  route(app: FastifyInstance, method: RouteMethod, url: string, handler: RouteHandlerMethod, options: RouteOptions): void;
  /** The JFox routes registered for one audience, in registration order. */
  routesFor(audience: Audience): readonly ReportedRoute[];
  /** In-process calls on behalf of one outer request; see the comment at the function. */
  inner(app: FastifyInstance, request: FastifyRequest, reply: FastifyReply, options: InnerOptions): InnerCall;
  /** The caller's upstream session: its hp_session cookie, or the one upstream's hook set on this reply. */
  sessionOf(request: FastifyRequest, reply: FastifyReply): string;
  /** The id of the paired device a request comes from; null: from the computer itself. */
  deviceOf(request: FastifyRequest): string | null;
  /** Whether a route pattern is one of JFox's own for the computer alone. */
  computerOnly(method: string, pattern: string): boolean;
  /** Binds J4 to the lock store: locked for this device, or for the computer (null). Until it is called nothing is locked. */
  setLockCheck(locked: (device: string | null) => boolean): void;
  /**
   * Receives the token of every media address that answered a failure, with the session of
   * the request that failed (see the module comment).
   */
  setMediaFailure(handler: (token: string, session: string | undefined) => void): void;
  /** How many in-process calls were made since start (for tests and the debug page). */
  innerCalls(): number;
  /** The hook functions themselves, so that a test can find them in Fastify's lists. */
  readonly functions: { readonly gate: unknown; readonly allowList: unknown; readonly lock: unknown; readonly csp: unknown; readonly mediaWatch: unknown };
}

const digest = (value: string) => createHash('sha256').update(value).digest();
/** Compares two secrets without leaking where they differ or how long they are. */
const sameSecret = (given: string, expected: string) => timingSafeEqual(digest(given), digest(expected));

/** The values of one cookie in a Cookie header (a name may occur more than once). */
export function cookieValues(header: string | undefined, name: string): string[] {
  if (!header) return [];
  const values: string[] = [];
  for (const part of header.split(';')) {
    const at = part.indexOf('=');
    if (at > 0 && part.slice(0, at).trim() === name) values.push(part.slice(at + 1).trim());
  }
  return values;
}

/** Upstream's shape of an error answer (index.ts, error handler), for answers the shell gives itself. */
function refuse(request: FastifyRequest, reply: FastifyReply, status: number, code: string, messageKey: string, causeCategory: string): FastifyReply {
  return reply
    .code(status)
    .header('cache-control', 'no-store')
    .send({ error: { code, messageKey, retryable: false, requestId: request.id, operation: request.url.split('?')[0], causeCategory } });
}

export function createShellHooks(options: ShellHookOptions): ShellHooks {
  if (!Number.isInteger(options.port) || options.port < 1 || options.port > 65535) throw new Error('the shell needs the real loopback port');
  if (options.gateSecret.length < 32 || options.internalSecret.length < 32) throw new Error('gate and internal secrets must be at least 32 characters');
  const host = '127.0.0.1:' + options.port;
  const origin = 'http://' + host;
  const table = new RouteTable({ debug: options.debug });
  const reported: ReportedRoute[] = [];
  const audiences: Array<ReportedRoute & { audience: Audience }> = [];
  let innerCount = 0;
  let innerSequence = 0;
  let lockCheck: (device: string | null) => boolean = () => false;
  let mediaFailure: (token: string, session: string | undefined) => void = () => {};
  const internalCall = (request: FastifyRequest) => {
    const given = request.headers[INTERNAL_HEADER];
    return typeof given === 'string' && sameSecret(given, options.internalSecret);
  };

  const deviceOf: ShellHooks['deviceOf'] = (request) => {
    const given = request.headers[DEVICE_HEADER];
    if (typeof given !== 'string' || !options.deviceSecret) return null;
    const at = given.indexOf(':');
    return at > 0 && sameSecret(given.slice(0, at), options.deviceSecret) ? given.slice(at + 1) : null;
  };

  const computerRoutes = new Set<string>();
  const computerOnly: ShellHooks['computerOnly'] = (method, pattern) => computerRoutes.has(method.toUpperCase() + ' ' + pattern);

  const classOf = (request: FastifyRequest): RouteClass | 'unmatched' => {
    const pattern = request.routeOptions.url;
    if (request.is404 || pattern === undefined) return 'unmatched';
    return table.classify(request.method, pattern);
  };

  // J3. Upstream sets its policy in an onRequest hook and never touches it at send time.
  const csp = async (_request: FastifyRequest, reply: FastifyReply, payload: unknown) => {
    const upstream = reply.getHeader('content-security-policy');
    reply.header('content-security-policy', typeof upstream === 'string' && upstream ? jfoxCsp(upstream) : JFOX_CSP);
    return payload;
  };

  // J1: the gate.
  const gate = async (request: FastifyRequest, reply: FastifyReply) => {
    const hostOk = request.headers.host === host;
    const cookieOk = cookieValues(request.headers.cookie, GATE_COOKIE).some((value) => sameSecret(value, options.gateSecret));
    if (!hostOk || !cookieOk) return refuse(request, reply, 401, 'AUTH', 'error.auth', 'auth');
    return undefined;
  };

  // J2: the route allow-list.
  const allowList = async (request: FastifyRequest, reply: FastifyReply) => {
    const kind = classOf(request);
    if (kind === 'outside') {
      if (deviceOf(request) === null || !computerOnly(request.method === 'HEAD' ? 'GET' : request.method, request.routeOptions.url ?? '')) return undefined;
      return refuse(request, reply, 404, 'NOT_FOUND', 'error.not_found', 'not_found');
    }
    if (kind === 'internal') {
      if (internalCall(request)) return undefined;
      return refuse(request, reply, 404, 'NOT_FOUND', 'error.not_found', 'not_found');
    }
    if (kind === 'unmatched') {
      // No route: the UI's files (GET and HEAD outside /api/) are answered by the
      // not-found handler. Under /api/ upstream's session hook would still open a
      // session for an address that does not exist, so those end here.
      const path = request.url.split('?')[0] ?? '';
      const file = ['GET', 'HEAD'].includes(request.method) && !path.startsWith('/api/') && path !== '/api';
      if (file) return undefined;
    }
    return refuse(request, reply, 404, 'NOT_FOUND', 'error.not_found', 'not_found');
  };

  // J4: the app lock. Runs after J2, so only routes that exist and are allowed get here.
  const lock = async (request: FastifyRequest, reply: FastifyReply) => {
    if (internalCall(request) || !lockCheck(deviceOf(request))) return undefined;
    const pattern = request.routeOptions.url;
    if (request.is404 || pattern === undefined || table.classify(request.method, pattern) !== 'outside') return undefined;
    if (!pattern.startsWith('/api/v1/') || pattern.startsWith(MEDIA_PREFIX) || LOCK_EXEMPT.has(pattern)) return undefined;
    return refuse(request, reply, 423, 'LOCKED', 'error.locked', 'locked');
  };

  /** The caller's cookies, with what upstream's hooks set on this very reply taking precedence. */
  const cookiesOf = (request: FastifyRequest, reply: FastifyReply) => {
    const cookies = new Map<string, string>();
    for (const part of (request.headers.cookie ?? '').split(';')) {
      const at = part.indexOf('=');
      if (at > 0) cookies.set(part.slice(0, at).trim(), part.slice(at + 1).trim());
    }
    for (const line of [reply.getHeader('set-cookie')].flat()) {
      if (typeof line !== 'string') continue;
      const pair = line.split(';')[0] ?? '';
      const at = pair.indexOf('=');
      if (at > 0) cookies.set(pair.slice(0, at).trim(), pair.slice(at + 1).trim());
    }
    return cookies;
  };

  // The media answers (module comment). Fastify gives onResponse the final status. The
  // session is the one upstream used for this read: whether the failure is the owner's own.
  const mediaWatch = async (request: FastifyRequest, reply: FastifyReply) => {
    if (request.routeOptions.url !== MEDIA_ROUTE || !['GET', 'HEAD'].includes(request.method)) return;
    const status = reply.statusCode;
    if (status < 400 || status === 416 || status === 499) return;
    const token = (request.params as Record<string, unknown> | undefined)?.token;
    if (typeof token === 'string') mediaFailure(token, cookiesOf(request, reply).get(SESSION_COOKIE));
  };

  const configure = (app: FastifyInstance) => {
    app.addHook('onRoute', (route) => {
      for (const method of [route.method].flat()) reported.push({ method: String(method).toUpperCase(), url: route.url });
    });
    // Added first, so each is the first hook of its kind.
    app.addHook('onSend', csp);
    app.addHook('onRequest', gate);
    app.addHook('onRequest', allowList);
    app.addHook('onRequest', lock);
    app.addHook('onResponse', mediaWatch);
  };

  const route: ShellHooks['route'] = (app, method, url, handler, routeOptions) => {
    if (!url.startsWith(JFOX_PREFIX)) throw new Error('a JFox route must live under ' + JFOX_PREFIX + ': ' + url);
    const head = routeOptions.head !== false;
    table.addOwn(method, url, { head });
    audiences.push({ method, url, audience: routeOptions.audience });
    if (routeOptions.audience === 'computer') computerRoutes.add(method + ' ' + url);
    app.route({ method, url, handler, bodyLimit: JFOX_BODY_LIMIT, exposeHeadRoute: head });
  };

  const sessionOf: ShellHooks['sessionOf'] = (request, reply) => {
    const session = cookiesOf(request, reply).get(SESSION_COOKIE);
    if (!session) throw new Error('a JFox route needs the session of its request');
    return session;
  };

  /**
   * JFox routes reuse upstream's route handlers through app.inject: those handlers are
   * thick and bound to their routes (validation, block rules, presentation, and the
   * verificationId that upstream's error handler issues only for its own search and
   * works routes). An inner call passes every hook again and carries:
   *
   *   - the caller's cookies, so the gate and upstream's session hook see the same
   *     session. A caller without a session cookie was given one by upstream's hook on
   *     this very request; that new cookie is taken from the reply, otherwise the inner
   *     call would open a second session and its media grants would belong to nobody;
   *   - the loopback Host and, on writes, the application's own Origin;
   *   - the per-launch internal header, which opens the internal list;
   *   - a loopback remote address of its own.
   *
   * The plan gave every inner call the address 127.0.0.2. Upstream's rate limiter is
   * keyed by address and bucket, so all inner calls of all requests would then share one
   * bucket of 2,400 reads a minute, and a JFox route with three inner calls would be
   * refused after 800 requests, not 2,400. Each outer request therefore gets its own
   * address from 127.1.0.0 upwards for its inner calls: a JFox call costs the caller one
   * unit of the caller's own bucket, and the fan-out is bounded by the route itself.
   *
   * A route declares its budget, the most calls it can make on its worst path (spec M8
   * 2.5); the call beyond it throws 500 INTERNAL (`inner-call-budget`) instead of being
   * made. Calls of one outer request may run in parallel. A DELETE carries a JSON body,
   * as upstream's uninstall wants its requestKey there.
   */
  const inner: ShellHooks['inner'] = (app, request, reply, innerOptions) => {
    innerSequence = (innerSequence + 1) % (254 * 256 * 256);
    const remoteAddress = '127.' + (1 + Math.floor(innerSequence / 65536)) + '.' + (Math.floor(innerSequence / 256) % 256) + '.' + (innerSequence % 256);
    const cookies = cookiesOf(request, reply);
    if (!cookies.has(SESSION_COOKIE)) throw new Error('an inner call needs the session of its outer request');
    const cookie = [...cookies].map(([name, value]) => name + '=' + value).join('; ');
    let made = 0;
    return async (method, url, body) => {
      if (made >= innerOptions.budget) throw jfoxError(500, 'INTERNAL', 'inner-call budget exceeded', { details: { reason: 'inner-call-budget', budget: innerOptions.budget } });
      made++;
      innerCount++;
      const write = method !== 'GET';
      const response = await app.inject({
        method,
        url,
        remoteAddress,
        headers: {
          host,
          cookie,
          accept: 'application/json',
          [INTERNAL_HEADER]: options.internalSecret,
          ...(write ? { origin, 'content-type': 'application/json' } : {}),
        },
        ...(write ? { payload: JSON.stringify(body ?? {}) } : {}),
      });
      let json: unknown;
      try {
        json = response.payload ? JSON.parse(response.payload) : undefined;
      } catch {
        json = undefined;
      }
      return { status: response.statusCode, json, text: response.payload };
    };
  };

  return {
    host,
    origin,
    table,
    reported,
    configure,
    route,
    routesFor: (audience) => audiences.filter((item) => item.audience === audience).map(({ method, url }) => ({ method, url })),
    inner,
    sessionOf,
    deviceOf,
    computerOnly,
    setLockCheck(locked) {
      lockCheck = locked;
    },
    setMediaFailure(handler) {
      mediaFailure = handler;
    },
    innerCalls: () => innerCount,
    functions: Object.freeze({ gate, allowList, lock, csp, mediaWatch }),
  };
}

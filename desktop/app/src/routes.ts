// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// The route allow-list (hook J2 of the plan).
//
// The vendored upstream application registers about 170 routes; JFox uses about 30 of
// them. Everything else (downloads, subscriptions, backup, library, history, events,
// albums, articles, channels, posts, comments, reverse search, maintenance, diagnostics,
// settings, app lock, credential login, the automated "verify" operation, ...) stays in
// the binary as code that no request can reach: a route that is on neither list below
// answers 404 before upstream's session hook runs, so a refused request never creates a
// session.
//
// Routes are matched by the pattern Fastify resolved for the request (routeOptions.url),
// never by the raw address, so no spelling of a path gets past the list.
//
// Two lists:
//   OUTSIDE   what the UI's window may call directly.
//   INTERNAL  upstream routes that only JFox's own routes may call, in-process, with a
//             per-launch header (see inner-call in shell-hooks.ts). A caller outside the
//             main process cannot reach them, whatever cookie it holds.
// Upstream's source routes (SOURCE_ROUTES) are on the outside list only in a development
// build with the debug page on, because that page calls them directly; in every other
// build they are internal, and the window manages sources through JFox's own routes
// (R12-R18), which apply the browser rule, the index clean-up and the `sources` event.
// JFox's own routes (under /api/v1/jfox/) are added to the outside list as they are
// registered; see ShellHooks.route().

export type RouteClass = 'outside' | 'internal' | 'closed';

type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
type Entry = readonly [Method, string];

/** What the UI's window may call in every build. GET includes HEAD. */
export const OUTSIDE_ROUTES: readonly Entry[] = Object.freeze([
  // The caller's own session (upstream's local mode; the UI reads the mode and CSRF token here).
  ['GET', '/api/v1/session'],
  ['POST', '/api/v1/session/logout'],
  // Playback and covers: capability addresses bound to the caller's session.
  ['GET', '/api/v1/media/:token'],
  ['POST', '/api/v1/media/:token/renew'],
  ['GET', '/api/v1/media/direct/:authorizationId'],
]);

/**
 * Upstream's source routes. Outside with the debug page on (development builds), whose
 * buttons call them; internal otherwise.
 */
export const SOURCE_ROUTES: readonly Entry[] = Object.freeze([
  // Sources: list, one, enable or disable, uninstall, per-source update check, update and rollback.
  ['GET', '/api/v1/sources'],
  ['GET', '/api/v1/sources/:key'],
  ['DELETE', '/api/v1/sources/:key'],
  ['POST', '/api/v1/sources/:key/enable'],
  ['POST', '/api/v1/sources/:key/check-update'],
  ['POST', '/api/v1/sources/:key/update'],
  // Adding a source: repository listing, preview of the exact bytes, confirmed install.
  // (official: true and POST /source-packages/check are closed inside the core.)
  ['POST', '/api/v1/source-packages/repository'],
  ['POST', '/api/v1/source-packages/repository-preview'],
  ['POST', '/api/v1/source-packages/preview'],
  ['POST', '/api/v1/source-packages/install'],
  // Verification and login by the user, by hand, in a visible window. Until the browser
  // transport exists (milestones M6 and M7) the first two answer UNSUPPORTED.
  ['POST', '/api/v1/sources/:key/verify-browser'],
  ['POST', '/api/v1/sources/:key/login-browser'],
  ['GET', '/api/v1/source-logins/:id/status'],
  ['POST', '/api/v1/source-logins/:id/complete'],
  ['DELETE', '/api/v1/source-logins/:id'],
]);

/** Upstream routes that only in-process calls with the per-launch internal header reach. */
export const INTERNAL_ROUTES: readonly Entry[] = Object.freeze([
  ['POST', '/api/v1/sources/:key/filter-options'],
  ['GET', '/api/v1/rankings'],
  ['POST', '/api/v1/search'],
  ['GET', '/api/v1/discovery'],
  ['GET', '/api/v1/works'],
  ['GET', '/api/v1/works/:source/:workId'],
  ['GET', '/api/v1/works/:source/:workId/chapters'],
  ['GET', '/api/v1/works/:source/:workId/content'],
  ['GET', '/api/v1/reader/:source/:workId/:chapterId'],
  ['GET', '/api/v1/works/:source/:workId/media-choices/:chapterId'],
  ['POST', '/api/v1/media/tokens'],
  ['PATCH', '/api/v1/settings'],
]);

/** Where JFox's own routes live. Upstream's session, Origin and rate-limit hooks cover them once. */
export const JFOX_PREFIX = '/api/v1/jfox/';

const keyOf = (method: string, pattern: string) => method.toUpperCase() + ' ' + pattern;

function expand(entries: readonly Entry[]): Set<string> {
  const keys = new Set<string>();
  for (const [method, pattern] of entries) {
    keys.add(keyOf(method, pattern));
    // Fastify answers HEAD wherever GET is registered.
    if (method === 'GET') keys.add(keyOf('HEAD', pattern));
  }
  return keys;
}

export interface RouteTableOptions {
  /** The developer debug page is on: upstream's source routes are open to the window. */
  readonly debug: boolean;
}

export class RouteTable {
  private readonly outside: Set<string>;
  private readonly internal: Set<string>;

  constructor(options: RouteTableOptions) {
    this.outside = expand(options.debug ? [...OUTSIDE_ROUTES, ...SOURCE_ROUTES] : OUTSIDE_ROUTES);
    this.internal = expand(options.debug ? INTERNAL_ROUTES : [...INTERNAL_ROUTES, ...SOURCE_ROUTES]);
  }

  /** Opens one of JFox's own routes to the UI's window; a GET with its HEAD unless `head` is false. */
  addOwn(method: string, pattern: string, { head = true }: { readonly head?: boolean } = {}): void {
    if (!pattern.startsWith(JFOX_PREFIX)) throw new Error('a JFox route must live under ' + JFOX_PREFIX + ': ' + pattern);
    this.outside.add(keyOf(method, pattern));
    if (head && method.toUpperCase() === 'GET') this.outside.add(keyOf('HEAD', pattern));
  }

  /** `pattern` is the route pattern Fastify resolved, for example '/api/v1/sources/:key'. */
  classify(method: string, pattern: string): RouteClass {
    const key = keyOf(method, pattern);
    if (this.outside.has(key)) return 'outside';
    if (this.internal.has(key)) return 'internal';
    return 'closed';
  }

  /**
   * Classifies a concrete request path (no query), for callers that have no resolved
   * pattern (the test harness). Literal segments win over parameters, as in Fastify's router.
   */
  resolvePath(method: string, path: string): { kind: RouteClass; pattern?: string } {
    let best: { kind: RouteClass; pattern: string; literals: number } | undefined;
    for (const [list, kind] of [[this.outside, 'outside'], [this.internal, 'internal']] as const) {
      for (const key of list) {
        const at = key.indexOf(' ');
        const pattern = key.slice(at + 1);
        if (key.slice(0, at) !== method.toUpperCase() || !matchesPattern(pattern, path)) continue;
        const literals = pattern.split('/').filter((segment) => !segment.startsWith(':')).length;
        if (!best || literals > best.literals) best = { kind, pattern, literals };
      }
    }
    return best ? { kind: best.kind, pattern: best.pattern } : { kind: 'closed' };
  }
}

/** True when `path` has the shape of `pattern` (':name' matches one non-empty segment). */
export function matchesPattern(pattern: string, path: string): boolean {
  const wanted = pattern.split('/');
  const given = path.split('/');
  if (wanted.length !== given.length) return false;
  return wanted.every((segment, index) => {
    const value = given[index] ?? '';
    return segment.startsWith(':') ? value.length > 0 : segment === value;
  });
}

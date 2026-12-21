// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// JFox ships no plugins and never contacts upstream's official plugin index: a source is
// added only from an address the user enters. The vendored source-management.ts still
// contains the official-index paths, so they are closed here, in the core, where no
// embedding application can forget them:
//
//   POST /api/v1/source-packages/check                      (reads the official index)       -> 404
//   POST /api/v1/source-packages/repository        {official: true}                          -> 403
//   POST /api/v1/source-packages/repository-preview {official: true}                          -> 403
//
// With these closed, no registry record can carry origin.official === true, so the
// per-source update check never takes the official branch either. The periodic official
// check lived in upstream's maintenance.ts, which JFox replaces with a stub.
//
// This is not the route allow-list of the desktop shell (milestone M5), which closes
// everything JFox does not use; it is the part of it that must hold even without a shell.
import type { FastifyInstance } from 'fastify';

const OFFICIAL_CHECK = '/api/v1/source-packages/check';
const OFFICIAL_FLAG = new Set(['/api/v1/source-packages/repository', '/api/v1/source-packages/repository-preview']);

/** An error upstream's own error handler turns into its usual {error: {code, ...}} answer. */
const refusal = (statusCode: number, code: string, causeCategory: string) =>
  Object.assign(new Error('Not part of JFox: the official plugin index'), { statusCode, code, publicError: true, retryable: false, causeCategory });

/**
 * Must be called from the `configure` stage (patch P7), so the first hook runs before
 * upstream's session hook and a refused request never creates a session.
 *
 * Routes are matched by the pattern Fastify resolved (routeOptions.url), not by the raw
 * address, so no spelling of the same path gets past.
 */
export function closeOfficialPaths(app: FastifyInstance): void {
  app.addHook('onRequest', async (request) => {
    if (request.routeOptions.url === OFFICIAL_CHECK) throw refusal(404, 'NOT_FOUND', 'not_found');
  });
  // The flag is in the JSON body, which exists from the preValidation stage on.
  app.addHook('preValidation', async (request) => {
    const route = request.routeOptions.url;
    if (!route || !OFFICIAL_FLAG.has(route)) return;
    const body = request.body;
    if (body && typeof body === 'object' && 'official' in body && body.official !== false && body.official !== undefined) {
      throw refusal(403, 'BLOCKED', 'validation');
    }
  });
}

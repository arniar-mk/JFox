// JFox stub. SPDX-License-Identifier: AGPL-3.0-only
//
// Stands in for upstream's clients/web/apps/api/src/special-content.ts, which JFox does not carry over
// (tavern, games, worldbook terms and model connections). It exists only because the vendored index.ts imports
// these names; it keeps exactly the export names and call shapes index.ts uses.
// Registration and lifecycle calls do nothing; anything that would do real work throws
// UNSUPPORTED, so a route that slipped through the allow-list fails instead of answering.
import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';
import type { PreparedTavernConnectionSecret, TavernConnectionSecretSnapshot } from './backup.js';
import type { SourceCatalog } from './catalog.js';
import type { ContentRouteOptions } from './content-routes.js';
import type { WebDaemon } from './daemon.js';

const outOfScope = () =>
  Object.assign(new Error('Not part of JFox'), { code: 'UNSUPPORTED', statusCode: 422, publicError: true, retryable: false });

/**
 * Registers no route. Returns the members index.ts touches: the two revoke calls it makes
 * on session end and source change (nothing to revoke), and the connection-secret helpers
 * of the backup routes.
 */
export function registerSpecialRoutes(
  _app: FastifyInstance,
  _catalog: SourceCatalog,
  _db: DatabaseSync,
  _options: ContentRouteOptions & { dataDirectory?: string; daemon: WebDaemon },
) {
  return {
    connections: {
      async exportSecrets(): Promise<TavernConnectionSecretSnapshot[]> {
        throw outOfScope();
      },
      async prepareEncryptedSecrets(_input: unknown): Promise<PreparedTavernConnectionSecret[]> {
        throw outOfScope();
      },
    },
    async revokeSession(_owner: string): Promise<void> {},
    async revokeSource(_source: string): Promise<void> {},
  };
}

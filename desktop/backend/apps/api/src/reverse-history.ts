// JFox stub. SPDX-License-Identifier: AGPL-3.0-only
//
// Stands in for upstream's clients/web/apps/api/src/reverse-history.ts, which JFox does not carry over
// (reverse image search history). It exists only because the vendored index.ts imports
// these names; it keeps exactly the export names and call shapes index.ts uses.
// Registration and lifecycle calls do nothing; anything that would do real work throws
// UNSUPPORTED, so a route that slipped through the allow-list fails instead of answering.
import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance, FastifyRequest } from 'fastify';

/** Registers no route. */
export function registerReverseHistoryRoutes(
  _router: FastifyInstance,
  _options: { db: DatabaseSync; incognito: () => boolean; signal?: (request: FastifyRequest) => AbortSignal | undefined },
): void {}

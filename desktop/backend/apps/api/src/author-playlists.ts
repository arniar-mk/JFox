// JFox stub. SPDX-License-Identifier: AGPL-3.0-only
//
// Stands in for upstream's clients/web/apps/api/src/author-playlists.ts, which JFox does not carry over
// (author playlists). It exists only because the vendored index.ts imports
// these names; it keeps exactly the export names and call shapes index.ts uses.
// Registration and lifecycle calls do nothing; anything that would do real work throws
// UNSUPPORTED, so a route that slipped through the allow-list fails instead of answering.
import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { SourceCatalog } from './catalog.js';

type Row = Record<string, unknown>;

/** Registers no route. */
export function registerAuthorPlaylists(
  _router: FastifyInstance,
  _db: DatabaseSync,
  _catalog: SourceCatalog,
  _signal: (request: FastifyRequest) => AbortSignal | undefined,
  _read: (key: string) => unknown,
  _matcher: () => (row: Row) => boolean,
): void {}

// JFox stub. SPDX-License-Identifier: AGPL-3.0-only
//
// Stands in for upstream's clients/web/apps/api/src/data-service.ts, which JFox does not carry over
// (downloads, offline library, subscriptions and history storage). It exists only because the vendored index.ts imports
// these names; it keeps exactly the export names and call shapes index.ts uses.
// Registration and lifecycle calls do nothing; anything that would do real work throws
// UNSUPPORTED, so a route that slipped through the allow-list fails instead of answering.
import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';
import type { WebDaemon } from './daemon.js';

const outOfScope = () =>
  Object.assign(new Error('Not part of JFox'), { code: 'UNSUPPORTED', statusCode: 422, publicError: true, retryable: false });

export function markContentRead(_db: DatabaseSync, _ids: string[]): { eventIds: string[]; readAt: string } {
  throw outOfScope();
}

export function subscriptionUnread(_db: DatabaseSync): { unreadCount: number; unreadEventIds: string[] } {
  throw outOfScope();
}

/** Registers no route. */
export function registerDataRoutes(_router: FastifyInstance, _options: { db: DatabaseSync; downloadDir: string; daemon: WebDaemon }): void {}

// JFox stub. SPDX-License-Identifier: AGPL-3.0-only
//
// Stands in for upstream's clients/web/apps/api/src/daemon.ts, which JFox does not carry over
// (the Rust park-daemon: history writes, offline files, tavern revisions). It exists only because the vendored index.ts imports
// these names; it keeps exactly the export names and call shapes index.ts uses.
// Registration and lifecycle calls do nothing; anything that would do real work throws
// UNSUPPORTED, so a route that slipped through the allow-list fails instead of answering.
import type { FastifyReply, FastifyRequest } from 'fastify';

const outOfScope = () =>
  Object.assign(new Error('Not part of JFox'), { code: 'UNSUPPORTED', statusCode: 422, publicError: true, retryable: false });

/** No process is started and nothing listens. */
export class WebDaemon {
  async start(_root: string, _database: string, _downloads: string): Promise<void> {}

  async close(): Promise<void> {}

  async forward(_request: FastifyRequest, _reply: FastifyReply, _path: string, _body?: object): Promise<never> {
    throw outOfScope();
  }
}

// JFox stub. SPDX-License-Identifier: AGPL-3.0-only
//
// Stands in for upstream's clients/web/apps/api/src/live-chat.ts, which JFox does not carry over
// (live-stream chat sessions). It exists only because the vendored index.ts imports
// these names; it keeps exactly the export names and call shapes index.ts uses.
// Registration and lifecycle calls do nothing; anything that would do real work throws
// UNSUPPORTED, so a route that slipped through the allow-list fails instead of answering.
import type { PluginManifest } from '@hentai-park/source-contract';
import type { FastifyInstance, FastifyRequest } from 'fastify';

interface LiveCatalog {
  manifest(source: string): PluginManifest;
  invoke(source: string, method: string, params?: unknown, signal?: AbortSignal): Promise<unknown>;
}

/** Holds no session. The revoke calls index.ts makes on session end and source change do nothing. */
export class LiveChats {
  constructor(_catalog: LiveCatalog) {}

  revoke(_owner: string): void {}

  revokeSource(_source: string): void {}

  closeAll(): void {}
}

/** Registers no route. */
export function registerLiveChatRoutes(
  _app: FastifyInstance,
  _chats: LiveChats,
  _options: { sessionId: (request: FastifyRequest) => string; valid: (request: FastifyRequest) => boolean },
): void {}

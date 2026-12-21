// JFox stub. SPDX-License-Identifier: AGPL-3.0-only
//
// Stands in for upstream's clients/web/apps/api/src/maintenance.ts, which JFox does not carry over
// (scheduled automatic backups, library update checks and the periodic official plugin index check). It exists only because the vendored index.ts imports
// these names; it keeps exactly the export names and call shapes index.ts uses.
// Registration and lifecycle calls do nothing; anything that would do real work throws
// UNSUPPORTED, so a route that slipped through the allow-list fails instead of answering.
import type { DatabaseSync } from 'node:sqlite';

/** Accepts upstream's constructor arguments and never calls any of them: no timer, no backup, no update check. */
export class Maintenance {
  constructor(
    _db: DatabaseSync,
    _directory: string,
    _library: (signal: AbortSignal) => Promise<unknown>,
    _sources: (signal: AbortSignal) => Promise<unknown>,
    _notify: (id: string) => void = () => {},
    _snapshot: () => Promise<unknown> = async () => undefined,
  ) {}

  start(): void {}

  async stop(): Promise<void> {}
}

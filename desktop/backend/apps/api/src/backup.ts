// JFox stub. SPDX-License-Identifier: AGPL-3.0-only
//
// Stands in for upstream's clients/web/apps/api/src/backup.ts, which JFox does not carry over
// (backup export, import and preview). It exists only because the vendored index.ts imports
// these names; it keeps exactly the export names and call shapes index.ts uses.
// Registration and lifecycle calls do nothing; anything that would do real work throws
// UNSUPPORTED, so a route that slipped through the allow-list fails instead of answering.
import type { DatabaseSync } from 'node:sqlite';
import type { PluginManifest } from '@hentai-park/source-contract';

type Row = Record<string, unknown>;

const outOfScope = () =>
  Object.assign(new Error('Not part of JFox'), { code: 'UNSUPPORTED', statusCode: 422, publicError: true, retryable: false });

export interface TavernConnectionSecretSnapshot {
  connection_id: string;
  api_key: string;
  key_endpoint: string;
  updated_at: string;
  version: number;
}

export interface PreparedTavernConnectionSecret {
  connection_id: string;
  secret_cipher: string;
  key_endpoint: string;
  updated_at: string;
  version: number;
}

export function exportBackup(
  _db: DatabaseSync,
  _include?: string[],
  _privateSnapshots?: Record<string, Row>,
  _sourceSettingsSnapshots?: Record<string, { settings: Row; updatedAt: string }>,
  _connectionSecretSnapshots?: TavernConnectionSecretSnapshot[],
): Row {
  throw outOfScope();
}

export function importBackup(_db: DatabaseSync, _value: unknown, _connectionSecrets?: PreparedTavernConnectionSecret[]): Row {
  throw outOfScope();
}

export async function preparePrivateBackup(
  _db: DatabaseSync,
  _value: unknown,
  _validatePrivate: (manifest: PluginManifest, payload: unknown, options: { includeAccounts?: boolean; includeCookies?: boolean }) => unknown,
): Promise<void> {
  throw outOfScope();
}

export function previewBackupImport(_db: DatabaseSync, _value: unknown, _connectionSecrets?: PreparedTavernConnectionSecret[]): Row {
  throw outOfScope();
}

export function encodeParkbak(_webBackup: Row): Buffer {
  throw outOfScope();
}

export function normalizeIncomingBackup(_input: unknown, _db?: DatabaseSync): Row {
  throw outOfScope();
}

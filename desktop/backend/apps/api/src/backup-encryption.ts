// JFox stub. SPDX-License-Identifier: AGPL-3.0-only
//
// Stands in for upstream's clients/web/apps/api/src/backup-encryption.ts, which JFox does not carry over
// (encrypted backup archives). It exists only because the vendored index.ts imports
// these names; it keeps exactly the export names and call shapes index.ts uses.
// Registration and lifecycle calls do nothing; anything that would do real work throws
// UNSUPPORTED, so a route that slipped through the allow-list fails instead of answering.

const outOfScope = () =>
  Object.assign(new Error('Not part of JFox'), { code: 'UNSUPPORTED', statusCode: 422, publicError: true, retryable: false });

export function encryptedBackup(_bytes: Buffer): boolean {
  throw outOfScope();
}

export async function sealBackup(_bytes: Buffer, _format: 'parkbak' | 'json', _secret: string | Buffer): Promise<Buffer> {
  throw outOfScope();
}

export async function openBackup(_bytes: Buffer, _password: unknown, _localKey: Buffer): Promise<Buffer> {
  throw outOfScope();
}
